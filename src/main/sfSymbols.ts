// macOS only: draws an SF Symbol with AppKit (through koffi, as macWindows.ts does) and returns it as a
// PNG data URL. Nothing is written to disk and no symbol art is bundled: the system draws it at run time.
// The symbol is drawn black on transparent, so the page can colour it (CSS mask) without asking again.

/* eslint-disable @typescript-eslint/no-explicit-any */

export const SYMBOL_WEIGHTS = ['ultraLight', 'thin', 'light', 'regular', 'medium', 'semibold', 'bold', 'heavy', 'black'] as const;
export const SYMBOL_SCALES = ['small', 'medium', 'large'] as const;
export type SymbolWeight = (typeof SYMBOL_WEIGHTS)[number];
export type SymbolScale = (typeof SYMBOL_SCALES)[number];

export interface SymbolRequest {
  name: string;
  size: number;
  weight: SymbolWeight;
  scale: SymbolScale;
}

export interface SymbolImage {
  /** `data:image/png;base64,…`, drawn at 2x. */
  url: string;
  /** The symbol's size in points. */
  width: number;
  height: number;
}

// NSFontWeight values.
const WEIGHT: Record<SymbolWeight, number> = { ultraLight: -0.8, thin: -0.6, light: -0.4, regular: 0, medium: 0.23, semibold: 0.3, bold: 0.4, heavy: 0.56, black: 0.62 };
const SCALE: Record<SymbolScale, number> = { small: 1, medium: 2, large: 3 };
const PIXELS_PER_POINT = 2;

type Fn = (...args: any[]) => any;
type Renderer = (r: SymbolRequest) => SymbolImage | null;
let renderer: Renderer | null | undefined;
const cache = new Map<string, SymbolImage | null>();

function load(): Renderer | null {
  if (renderer !== undefined) return renderer;
  renderer = null;
  if (process.platform !== 'darwin') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const objc = koffi.load('/usr/lib/libobjc.A.dylib');
    koffi.load('/System/Library/Frameworks/AppKit.framework/AppKit');
    const P = 'uintptr_t';
    // objc_msgSend is declared once per argument/return shape (it is not variadic on Apple Silicon).
    const msg = (ret: any, args: any[]): Fn => objc.func('objc_msgSend', ret, args);
    const Size = koffi.struct('KiteSymSize', { width: 'double', height: 'double' });
    const Rect = koffi.struct('KiteSymRect', { x: 'double', y: 'double', width: 'double', height: 'double' });
    const selOf = objc.func('sel_registerName', P, ['str']) as Fn;
    const sels = new Map<string, number>();
    const sel = (n: string) => {
      let s = sels.get(n);
      if (s === undefined) sels.set(n, (s = Number(selOf(n))));
      return s;
    };
    const clsOf = objc.func('objc_getClass', P, ['str']) as Fn;
    const cls = (n: string) => Number(clsOf(n));
    const send = msg(P, [P, P]);
    const sendP = msg(P, [P, P, P]);
    const sendPP = msg(P, [P, P, P, P]);
    const sendStr = msg(P, [P, P, 'str']);
    const getSize = msg(Size, [P, P]);
    const setSize = msg('void', [P, P, Size]);
    const configure = msg(P, [P, P, 'double', 'double', 'intptr_t']);
    const initRep = msg(P, [P, P, P, 'intptr_t', 'intptr_t', 'intptr_t', 'intptr_t', 'bool', 'bool', P, 'intptr_t', 'intptr_t']);
    const draw = msg('void', [P, P, Rect, Rect, 'intptr_t', 'double']);
    const encode = msg(P, [P, P, 'intptr_t', P]);
    const bytesOf = msg('void *', [P, P]);
    const lengthOf = msg('uintptr_t', [P, P]);
    // Object pointers stay as koffi returns them (a BigInt when they do not fit a double): a short NSString like
    // "xmark" is a tagged pointer with its top bit set, and Number() would corrupt it.
    const string = (s: string) => sendStr(cls('NSString'), sel('stringWithUTF8String:'), s);
    const NS_PNG = 4;
    const NS_SOURCE_OVER = 2;

    renderer = ({ name, size, weight, scale }) => {
      const pool = send(send(cls('NSAutoreleasePool'), sel('alloc')), sel('init'));
      try {
        const base = sendPP(cls('NSImage'), sel('imageWithSystemSymbolName:accessibilityDescription:'), string(name), 0);
        if (!base) return null;
        const config = (configure(cls('NSImageSymbolConfiguration'), sel('configurationWithPointSize:weight:scale:'), size, WEIGHT[weight], SCALE[scale]));
        const image = sendP(base, sel('imageWithSymbolConfiguration:'), config) || base;
        const pt = getSize(image, sel('size')) as { width: number; height: number };
        const w = Math.max(1, Math.ceil(pt.width));
        const h = Math.max(1, Math.ceil(pt.height));
        const rep = (initRep(send(cls('NSBitmapImageRep'), sel('alloc')), sel('initWithBitmapDataPlanes:pixelsWide:pixelsHigh:bitsPerSample:samplesPerPixel:hasAlpha:isPlanar:colorSpaceName:bytesPerRow:bitsPerPixel:'), 0, w * PIXELS_PER_POINT, h * PIXELS_PER_POINT, 8, 4, true, false, string('NSDeviceRGBColorSpace'), 0, 0));
        if (!rep) return null;
        // Points, not pixels: the PNG carries 144 dpi and the page draws it at w × h.
        setSize(rep, sel('setSize:'), { width: w, height: h });
        const gc = cls('NSGraphicsContext');
        send(gc, sel('saveGraphicsState'));
        sendP(gc, sel('setCurrentContext:'), sendP(gc, sel('graphicsContextWithBitmapImageRep:'), rep));
        // Centred in its box (the box is the symbol's size rounded up).
        draw(image, sel('drawInRect:fromRect:operation:fraction:'), { x: (w - pt.width) / 2, y: (h - pt.height) / 2, width: pt.width, height: pt.height }, { x: 0, y: 0, width: 0, height: 0 }, NS_SOURCE_OVER, 1);
        send(gc, sel('restoreGraphicsState'));
        const data = encode(rep, sel('representationUsingType:properties:'), NS_PNG, send(cls('NSDictionary'), sel('dictionary')));
        if (!data) return null;
        // A copy (Electron does not allow koffi.view's external memory).
        const png = Buffer.from(koffi.decode(bytesOf(data, sel('bytes')), koffi.array('uint8_t', Number(lengthOf(data, sel('length'))), 'Typed')));
        return { url: `data:image/png;base64,${png.toString('base64')}`, width: w, height: h };
      } catch {
        return null;
      } finally {
        send(pool, sel('drain'));
      }
    };
  } catch {
    renderer = null;
  }
  return renderer;
}

/** The symbol drawn by the system, or null (not macOS, or this macOS has no such symbol). Cached. */
export function sfSymbol(r: SymbolRequest): SymbolImage | null {
  const key = `${r.name}|${r.size}|${r.weight}|${r.scale}`;
  if (cache.has(key)) return cache.get(key)!;
  const out = load()?.(r) ?? null;
  cache.set(key, out);
  return out;
}

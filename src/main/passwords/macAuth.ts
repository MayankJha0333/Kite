// macOS's own "confirm it's you" prompt (LocalAuthentication, device-owner policy):
// Touch ID where there is a sensor, otherwise the Mac's login password. Electron's
// promptTouchID only does fingerprints, so a Mac without Touch ID (or a closed MacBook
// on an external keyboard) could never unlock saved passwords.
//
// LAContext answers through an Objective-C block. koffi has no blocks, so this builds a
// global block by hand: { isa, flags, reserved, invoke, descriptor }. macOS calls it
// from a background queue; koffi hands that call to the JS thread.

/* eslint-disable @typescript-eslint/no-explicit-any */

export type MacAuth = 'ok' | 'auth_cancelled' | 'auth_unavailable';

/** LAPolicyDeviceOwnerAuthentication: biometrics, or the login password. */
const DEVICE_OWNER = 2;
const BLOCK_IS_GLOBAL = 1 << 28;
/** LAErrorPasscodeNotSet, LAErrorNotInteractive: nothing to ask with. */
const UNAVAILABLE_ERRORS = new Set([-5, -1004]);

interface Native {
  canEvaluate(): boolean;
  /** Shows the prompt; the answer arrives through `onReply`. Returns the LAContext. */
  evaluate(reason: string): number;
  release(ctx: number): void;
  invalidate(ctx: number): void;
}

let native: Native | null | false = null;
let onReply: ((ok: boolean, code: number) => void) | null = null;

function load(): Native | null {
  if (native !== null) return native || null;
  native = false;
  if (process.platform !== 'darwin') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const objc = koffi.load('/usr/lib/libobjc.A.dylib');
    koffi.load('/System/Library/Frameworks/LocalAuthentication.framework/LocalAuthentication');
    const blocks = koffi.load('/usr/lib/libSystem.B.dylib');
    const P = 'uintptr_t';
    // objc_msgSend is declared once per argument/return shape (it's not variadic on Apple Silicon).
    const f = (ret: string, args: string[]) => objc.func('objc_msgSend', ret, args);
    const selFn = objc.func('sel_registerName', P, ['str']);
    const sel = (name: string) => Number(selFn(name));
    const cls = objc.func('objc_getClass', P, ['str']);
    const send = f(P, [P, P]);
    const sendStr = f(P, [P, P, 'str']);
    const sendInt = f('intptr_t', [P, P]);
    const canEvaluate = f('bool', [P, P, 'int64_t', P]);
    const evaluate = f('void', [P, P, 'int64_t', P, P]);

    // One block and one callback for the life of the app, never freed: macOS can still
    // touch the block after it has answered, so freeing it per prompt crashes Kite.
    const reply = koffi.register(
      (_block: number, ok: boolean, err: number) => {
        const code = ok || !err ? 0 : Number(sendInt(err, sel('code')));
        // Answer on the next turn, outside koffi's callback.
        setImmediate(() => onReply?.(ok, code));
      },
      koffi.pointer(koffi.proto('void KiteAuthReply(uintptr_t block, bool ok, uintptr_t err)')),
    );
    const Desc = koffi.struct('KiteAuthBlockDesc', { reserved: 'uint64', size: 'uint64' });
    const Block = koffi.struct('KiteAuthBlock', { isa: P, flags: 'int32', reserved: 'int32', invoke: P, descriptor: P });
    const descriptor = koffi.alloc(Desc, 1);
    koffi.encode(descriptor, Desc, { reserved: 0, size: koffi.sizeof(Block) });
    const block = koffi.alloc(Block, 1);
    koffi.encode(block, Block, {
      isa: Number(koffi.address(blocks.symbol('_NSConcreteGlobalBlock', 'void *'))),
      flags: BLOCK_IS_GLOBAL,
      reserved: 0,
      invoke: Number(koffi.address(reply)),
      descriptor: Number(koffi.address(descriptor)),
    });
    const blockAddress = Number(koffi.address(block));
    const newContext = () => Number(send(Number(send(Number(cls('LAContext')), sel('alloc'))), sel('init')));

    native = {
      canEvaluate: () => {
        const ctx = newContext();
        try {
          return Boolean(canEvaluate(ctx, sel('canEvaluatePolicy:error:'), DEVICE_OWNER, 0));
        } finally {
          send(ctx, sel('release'));
        }
      },
      evaluate: (reason) => {
        const text = Number(sendStr(Number(cls('NSString')), sel('stringWithUTF8String:'), reason));
        // An empty reason is an uncaught Objective-C exception, which would end Kite.
        if (!text || !reason) throw new Error('no reason');
        const ctx = newContext();
        evaluate(ctx, sel('evaluatePolicy:localizedReason:reply:'), DEVICE_OWNER, text, blockAddress);
        return ctx;
      },
      release: (ctx) => void send(ctx, sel('release')),
      invalidate: (ctx) => void send(ctx, sel('invalidate')),
    };
    return native;
  } catch {
    return null;
  }
}

/** The prompt on screen, if any. */
let showing: { ctx: number } | null = null;
/** The last prompt's context, released when the next one starts (macOS may still hold it until then). */
let finishedCtx = 0;

/**
 * Asks the user to confirm it's them. One prompt at a time: a second request while one
 * is showing is refused rather than stacking dialogs.
 */
export function askMacOwner(reason: string): Promise<MacAuth> {
  if (showing) return Promise.resolve('auth_cancelled');
  const n = load();
  if (!n) return Promise.resolve('auth_unavailable');
  try {
    if (!n.canEvaluate()) return Promise.resolve('auth_unavailable');
    if (finishedCtx) n.release(finishedCtx);
    finishedCtx = 0;
    return new Promise<MacAuth>((resolve) => {
      onReply = (ok, code) => {
        if (!showing) return;
        finishedCtx = showing.ctx;
        showing = null;
        resolve(ok ? 'ok' : UNAVAILABLE_ERRORS.has(code) ? 'auth_unavailable' : 'auth_cancelled');
      };
      showing = { ctx: n.evaluate(reason) };
    });
  } catch {
    showing = null;
    return Promise.resolve('auth_unavailable');
  }
}

/** Closes a prompt that is still showing (it then answers as cancelled). Call before quitting. */
export function cancelMacOwnerPrompt(): void {
  if (showing && native) native.invalidate(showing.ctx);
}

// An SF Symbol, drawn by macOS at run time (main/sfSymbols.ts), or the closest Lucide icon when Kite is not
// on macOS or the system has no such symbol. The symbol arrives as a black-on-transparent PNG and is
// coloured by CSS (a mask), so `color` can be any CSS colour, Display P3 included, and hover or theme
// changes recolour it without asking macOS again.
//
//   <SFSymbol name="arrow.clockwise" size={16} weight="medium" color="var(--ink-icon)" />
//
// Sizes and weights for every icon Arc draws are in the spec's assets/manifest.json.

import { useEffect, useState } from 'react';
import { Archive, ArrowLeft, ArrowRight, Clock, Columns2, Folder, Globe, Info, Link, Maximize2, PanelLeft, Plus, RotateCw, Search, X, type LucideIcon } from 'lucide-react';
import { bridge, isMac } from '../platform';

export type SymbolWeight = 'ultraLight' | 'thin' | 'light' | 'regular' | 'medium' | 'semibold' | 'bold' | 'heavy' | 'black';
export type SymbolScale = 'small' | 'medium' | 'large';

/** The Lucide stand-ins, by SF Symbol name. Arc's own glyphs (not SF Symbols) are the last three. */
const FALLBACK: Record<string, LucideIcon> = {
  'sidebar.left': PanelLeft,
  'arrow.left': ArrowLeft,
  'arrow.right': ArrowRight,
  'arrow.clockwise': RotateCw,
  link: Link,
  xmark: X,
  plus: Plus,
  magnifyingglass: Search,
  clock: Clock,
  'info.circle': Info,
  globe: Globe,
  'arrow.up.left.and.arrow.down.right': Maximize2,
  'square.split.2x1': Columns2,
  // Arc-only glyphs: the Space icon "planet", the folder, the Archive box.
  planet: Globe,
  folder: Folder,
  archive: Archive,
};

interface Drawn {
  url: string;
  width: number;
  height: number;
}
const drawn = new Map<string, Promise<Drawn | null>>();

function draw(name: string, size: number, weight: SymbolWeight, scale: SymbolScale): Promise<Drawn | null> {
  if (!isMac || !window.kite) return Promise.resolve(null);
  const key = `${name}|${size}|${weight}|${scale}`;
  let p = drawn.get(key);
  if (!p) drawn.set(key, (p = bridge.sfSymbol({ name, size, weight, scale }).catch(() => null)));
  return p;
}

export function SFSymbol({ name, size = 16, weight = 'regular', scale = 'medium', color = 'currentColor', className }: { name: string; size?: number; weight?: SymbolWeight; scale?: SymbolScale; color?: string; className?: string }) {
  const [img, setImg] = useState<Drawn | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setImg(undefined);
    void draw(name, size, weight, scale).then((d) => live && setImg(d));
    return () => {
      live = false;
    };
  }, [name, size, weight, scale]);

  if (img) {
    const mask = `url("${img.url}") center / contain no-repeat`;
    return <span className={className} data-sf-symbol={name} aria-hidden style={{ display: 'inline-block', flex: 'none', width: img.width, height: img.height, background: color, WebkitMask: mask, mask }} />;
  }
  // Still being drawn: keep the room, show nothing, so the icon does not change shape under the pointer.
  if (img === undefined && isMac && window.kite) return <span className={className} aria-hidden style={{ display: 'inline-block', flex: 'none', width: size, height: size }} />;
  const Icon = FALLBACK[name];
  return Icon ? <Icon className={className} data-sf-symbol={name} aria-hidden size={size} strokeWidth={weight === 'regular' || weight === 'light' ? 1.5 : weight === 'medium' ? 1.75 : 2.25} color={color} /> : null;
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ID } from '@shared/types';
import { surface } from '../surfaces';

/** Chrome's popup limits; the panel never leaves them. */
const MIN = { w: 320, h: 200 };
const MAX = { w: 800, h: 600 };
/** Before the page has said how big it wants to be. */
const START = { w: 400, h: 600 };
/** Space kept clear around the panel inside the card. */
const PAD = 24;
/** Popups draw asynchronously: look again a few times after each load. */
const REMEASURE_MS = [250, 700, 1400, 2400, 3500];

/**
 * How much room the page's content takes, whatever the room it was given: the far edge of its
 * text, pictures and controls, or the width of a body that sets its own (Bitwarden's 380px),
 * or what overflows. Blocks that merely stretch to fill the window don't count.
 */
const MEASURE = `(() => {
  const b = document.body, d = document.documentElement;
  if (!b) return null;
  let right = 0, bottom = 0;
  const see = (r) => { if (r.width || r.height) { right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom); } };
  const range = document.createRange();
  const walker = document.createTreeWalker(b, NodeFilter.SHOW_ELEMENT);
  const own = /^(IMG|SVG|CANVAS|VIDEO|INPUT|BUTTON|SELECT|TEXTAREA|IFRAME)$/i;
  let n = 0;
  for (let e = walker.nextNode(); e && n < 3000; e = walker.nextNode(), n++) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
    if (own.test(e.tagName)) { see(e.getBoundingClientRect()); continue; }
    for (const t of e.childNodes) {
      if (t.nodeType === 3 && t.textContent.trim()) { range.selectNodeContents(t); see(range.getBoundingClientRect()); }
    }
  }
  const br = b.getBoundingClientRect();
  if (br.width < innerWidth - 1) right = Math.max(right, br.right);
  if (d.scrollWidth > innerWidth) right = Math.max(right, d.scrollWidth);
  if (d.scrollHeight >= innerHeight) bottom = Math.max(bottom, d.scrollHeight);
  return [Math.ceil(right), Math.ceil(bottom)];
})()`;

/**
 * The page inside a webview can be left painted at the panel's old place after the panel moved
 * and grew (Bitwarden showed its header shifted and cut off until something resized it again).
 * A one-pixel resize for a frame, after each look at the page and when the size has settled, makes it draw itself afresh.
 */
function repaint(panel: HTMLElement | null) {
  const page = panel?.querySelector<HTMLElement>('.surface');
  if (!page) return;
  page.style.height = 'calc(100% - 1px)';
  requestAnimationFrame(() => requestAnimationFrame(() => (page.style.height = '')));
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * A popup page shown as a tab: inside a panel the size a Chrome popup would be, near the top of
 * the card, instead of stretched across it. The panel follows the page's own size within
 * Chrome's limits (320×200 to 800×600) and never outgrows the card. Size changes animate on the
 * motion tokens (instant with Reduce Motion, see motion.css).
 */
export function ExtensionPopup({ id, loading, children }: { id: ID; loading: boolean; children: React.ReactNode }) {
  const room = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [want, setWant] = useState(START);
  const [avail, setAvail] = useState({ w: MAX.w, h: MAX.h });

  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const read = () => setAvail({ w: Math.max(0, el.clientWidth - PAD * 2), h: Math.max(0, el.clientHeight - PAD * 2) });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure after the page has loaded, and a few times more while it draws itself.
  useEffect(() => {
    if (loading) return;
    let gone = false;
    const look = async () => {
      const handle = surface(id);
      if (!handle) return;
      const found = await handle.execHidden(MEASURE).catch(() => handle.exec(MEASURE).catch(() => null));
      if (gone || !Array.isArray(found)) return;
      const [w, h] = found as number[];
      if (!(w > 0 && h > 0)) return;
      repaint(panel.current);
      setWant((was) => (was.w === w && was.h === h ? was : { w, h }));
    };
    const timers = REMEASURE_MS.map((ms) => setTimeout(() => void look(), ms));
    return () => {
      gone = true;
      timers.forEach(clearTimeout);
    };
  }, [id, loading]);

  const width = clamp(want.w, MIN.w, Math.max(MIN.w, Math.min(MAX.w, avail.w)));
  const height = clamp(want.h, MIN.h, Math.max(MIN.h, Math.min(MAX.h, avail.h)));
  return (
    <div className="ext-popup-room" ref={room} data-testid="ext-popup-room">
      <div className="ext-popup-panel" data-testid="ext-popup-panel" style={{ width, height }} ref={panel} onTransitionEnd={(e) => e.target === e.currentTarget && repaint(panel.current)}>
        {children}
      </div>
    </div>
  );
}

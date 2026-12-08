// The puzzle button in the sidebar's top toolbar: a menu of the extensions that are on, with a pin for each,
// and the pinned ones as buttons of their own beside it.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PanelRight, Pin, PinOff, Puzzle } from 'lucide-react';
import { VERDICT_LABEL, type ExtensionInfo } from '@shared/extensions';
import { updateSettings } from '@shared/settings';
import { act, setUi, useKite } from '../store';
import { clickExtension, openSidePanel, useExtensionActions, useExtensions } from '../extensions';
import { ExtIcon } from './ExtensionParts';

/** What its button does (see clickExtension): its popup as a bubble under `from`, its side panel, or chrome.action.onClicked; failing that its options as a tab; failing that the Extensions page. */
export function activate(x: ExtensionInfo, from: Element | null) {
  void clickExtension(x, from);
}

let swatch: CanvasRenderingContext2D | null | undefined;

/** Black or white, whichever reads better on the badge colour (Chrome does the same when an extension sets no text colour). */
export function badgeInk(color: string): string {
  swatch ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!swatch || !color) return '#fff';
  swatch.clearRect(0, 0, 1, 1);
  swatch.fillStyle = '#fff';
  swatch.fillStyle = color;
  swatch.fillRect(0, 0, 1, 1);
  const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data;
  const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return (l + 0.05) / 0.05 > 1.05 / (l + 0.05) ? '#000' : '#fff';
}

/** The badge an extension puts on its button (chrome.action.setBadgeText), with the colour it chose. */
function Badge({ text, color, id }: { text: string; color: string; id: string }) {
  if (!text) return null;
  return (
    <span className="ext-badge" data-testid={`ext-badge-${id}`} style={{ background: color, color: badgeInk(color) }} aria-hidden="true">
      {text}
    </span>
  );
}

const setPinned = (ids: string[]) => act((d) => updateSettings(d, { pinnedExtensions: ids }));

export function ExtensionsButtons() {
  const list = useExtensions();
  const actions = useExtensionActions();
  const pinned = useKite((st) => st.s.settings.pinnedExtensions);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  // A pin for an extension that is gone is forgotten.
  useEffect(() => {
    if (list && pinned.some((id) => !list.some((x) => x.id === id))) setPinned(pinned.filter((id) => list.some((x) => x.id === id)));
  }, [list, pinned]);

  if (!list?.length) return null;
  const buttons = pinned.map((id) => list.find((x) => x.id === id && x.enabled)).filter((x): x is ExtensionInfo => !!x);
  return (
    <>
      {/* Reversed and wrapped, so the puzzle (first in the markup) stays at the right, beside Back,
          and pinned icons that do not fit wrap out of sight; they stay in the menu. */}
      <div className="ext-tray">
        <button ref={trigger} className="icon-btn" aria-label="Extensions" title="Extensions" aria-haspopup="menu" aria-expanded={open} data-testid="btn-extensions" data-active={open || undefined} onClick={() => setOpen((v) => !v)}>
          <Puzzle size={16} />
        </button>
        {/* Out of the Tab order: one that wrapped out of sight must not take focus. The puzzle
            menu is the keyboard's way to every extension. */}
        {buttons.map((x) => {
          const a = actions.get(x.id);
          const title = a?.title && a.title !== x.name ? `${x.name}: ${a.title}` : x.name;
          return (
            <button key={x.id} tabIndex={-1} className="icon-btn ext-pinned" aria-label={x.name} title={title} data-testid={`ext-pinned-${x.id}`} onClick={(e) => activate(x, e.currentTarget)}>
              <ExtIcon name={x.name} icon={a?.icon ?? x.icon} size="sm" />
              <Badge id={x.id} text={a?.badgeText ?? ''} color={a?.badgeColor ?? ''} />
            </button>
          );
        })}
      </div>
      {open && <ExtensionsMenu list={list.filter((x) => x.enabled)} pinned={pinned} anchor={trigger.current} close={() => setOpen(false)} />}
    </>
  );
}

function ExtensionsMenu({ list, pinned, anchor, close: gone }: { list: ExtensionInfo[]; pinned: string[]; anchor: HTMLElement | null; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Like every menu: there in one frame, and it fades (--t-fast) as it goes.
  const [leaving, setLeaving] = useState(false);
  const leave = useRef(false);
  const close = useCallback(() => {
    if (leave.current) return;
    leave.current = true;
    const ms = box.current ? parseFloat(getComputedStyle(box.current).transitionDuration) * 1000 : 0;
    if (!(ms > 0)) return gone();
    setLeaving(true);
    setTimeout(gone, ms);
  }, [gone]);
  // It opens downward from the button, inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    const r = anchor?.getBoundingClientRect();
    if (!el || !r) return;
    el.style.left = `${Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.left))}px`;
    el.style.top = `${r.bottom + 6}px`;
    el.style.maxHeight = `${window.innerHeight - r.bottom - 14}px`;
    el.style.transformOrigin = `${r.left + r.width / 2 - el.getBoundingClientRect().left}px 0`;
    el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [anchor]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || leave.current) return;
      e.stopPropagation();
      close();
      anchor?.focus();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [close, anchor]);

  // A menu steers with the arrows, like the app's other menus; Tab leaves it, and closes it.
  const steer = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      // Focus goes back to the puzzle first, so Tab carries on from there.
      anchor?.focus();
      return close();
    }
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  };

  const actions = useExtensionActions();
  const togglePin = (id: string) => setPinned(pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id]);
  return (
    <>
      <div className="site-info-catcher" onMouseDown={close} />
      <div ref={box} className="ext-menu" role="menu" aria-label="Extensions" data-leaving={leaving || undefined} data-testid="ext-menu" onKeyDown={steer}>
        {list.length === 0 && <p className="muted ext-menu-empty">No extensions are turned on.</p>}
        {list.map((x) => {
          const on = pinned.includes(x.id);
          const a = actions.get(x.id);
          return (
            <div className="ext-menu-row" role="none" key={x.id} data-testid={`ext-menu-${x.id}`}>
              <button className="ext-menu-main" role="menuitem" data-testid="ext-menu-open" onClick={() => { close(); activate(x, anchor); }}>
                <ExtIcon name={x.name} icon={a?.icon ?? x.icon} size="sm" />
                <span className="ext-menu-name">{x.name}</span>
                <Badge id={`menu-${x.id}`} text={a?.badgeText ?? ''} color={a?.badgeColor ?? ''} />
                {x.verdict && x.verdict.level !== 'works' && <span className="ext-dot" data-level={x.verdict.level} data-testid="ext-menu-verdict" title={`${VERDICT_LABEL[x.verdict.level]}: ${x.verdict.reason}`} />}
              </button>
              {a?.sidePanel && (
                <button className="icon-btn small" role="menuitem" aria-label={`Open side panel of ${x.name}`} title="Open side panel" data-testid="ext-menu-side-panel" onClick={() => { close(); openSidePanel(x.id, a.sidePanel!); }}>
                  <PanelRight size={14} />
                </button>
              )}
              <button className="icon-btn small" role="menuitemcheckbox" aria-checked={on} aria-label={on ? `Unpin ${x.name}` : `Pin ${x.name}`} title={on ? 'Unpin' : 'Pin to the sidebar'} data-testid="ext-menu-pin" data-active={on || undefined} onClick={() => togglePin(x.id)}>
                {on ? <PinOff size={14} /> : <Pin size={14} />}
              </button>
            </div>
          );
        })}
        <div className="ext-menu-foot">
          <button className="menu-item" role="menuitem" data-testid="ext-menu-manage" onClick={() => { close(); anchor?.focus(); setUi({ panel: 'extensions' }); }}>Manage extensions</button>
        </div>
      </div>
    </>
  );
}

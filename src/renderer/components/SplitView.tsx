import { X, ArrowLeftRight, Rows2, Columns2, SquareArrowOutUpRight } from 'lucide-react';
import { SFSymbol } from './SFSymbol';
import { hostOf } from '@shared/url';
import type { ID, Item, SplitItem } from '@shared/types';
import { displayTitle } from '@shared/ops';
import { moveDivider, movePane, resetSizes, separatePane, setOrientation } from '@shared/split';
import { act, useKite } from '../store';
import { closeItemCmd, selectItem } from '../commands';
import { now } from '../platform';
import { surface } from '../surfaces';

type Rect = { left: number; top: number; width: number; height: number };

/** Where each pane of a split view sits, in percent of the page card. */
export function splitRects(split: SplitItem): Record<ID, Rect> {
  const out: Record<ID, Rect> = {};
  let pos = 0;
  split.panes.forEach((id, i) => {
    const size = (split.sizes[i] ?? 1 / split.panes.length) * 100;
    out[id] = split.orientation === 'row' ? { left: pos, top: 0, width: size, height: 100 } : { left: 0, top: pos, width: 100, height: size };
    pos += size;
  });
  return out;
}

/** The space between two panes, in px (Arc: 10 pt). Each pane gives up half of it at every edge it shares. */
const GAP = 10;
/** The height of a pane's own header, in px. The page sits below it. */
const HEAD = 32;

function frame(r: Rect) {
  const x = (r.left > 0 ? GAP / 2 : 0) + (r.left + r.width < 99.9 ? GAP / 2 : 0);
  const y = (r.top > 0 ? GAP / 2 : 0) + (r.top + r.height < 99.9 ? GAP / 2 : 0);
  return {
    left: `calc(${r.left}% + ${r.left > 0 ? GAP / 2 : 0}px)`,
    top: `calc(${r.top}% + ${r.top > 0 ? GAP / 2 : 0}px)`,
    width: `calc(${r.width}% - ${x}px)`,
    height: `calc(${r.height}% - ${y}px)`,
  };
}

/** CSS position for a whole pane: its header and its page. */
export const paneFrameStyle = (r: Rect): React.CSSProperties => frame(r);

/** CSS position for a pane's page: the pane under its header. */
export function paneStyle(r: Rect): React.CSSProperties {
  const f = frame(r);
  return { left: f.left, width: f.width, top: `calc(${f.top} + ${HEAD}px)`, height: `calc(${f.height} - ${HEAD}px)` };
}

/** Half of the divider's grab area, in px: the gap between the panes. */
const DIVIDER_REACH = GAP / 2;
/** How far an arrow key moves a divider, as a share of the whole split. */
const DIVIDER_STEP = 0.02;

export function SplitChrome({ split, enter }: { split: SplitItem; enter: Partial<Record<ID, string>> }) {
  const rects = splitRects(split);
  const items = useKite((st) => st.s.items);
  const nav = useKite((st) => st.ui.nav);
  const vertical = split.orientation === 'column';
  return (
    <div className="split-chrome" data-testid="split-chrome" data-orientation={split.orientation}>
      {split.panes.map((id, i) => {
        const r = rects[id];
        const tab = items[id];
        if (!tab || tab.kind !== 'tab') return null;
        const name = displayTitle(tab);
        const focused = split.focused === i;
        return (
          <div key={id} className="pane-frame" data-enter={enter[id]} data-focused={focused || undefined} data-testid={`pane-${i}`} style={paneFrameStyle(r)}>
            <div className="pane-head" onMouseDown={() => selectItem(id)}>
              <div className="pane-nav">
                <button className="pane-btn" aria-label="Back" disabled={!nav[id]?.back} onClick={() => surface(id)?.back()}>
                  <SFSymbol name="arrow.left" size={14} weight="medium" />
                </button>
                <button className="pane-btn" aria-label="Forward" disabled={!nav[id]?.forward} onClick={() => surface(id)?.forward()}>
                  <SFSymbol name="arrow.right" size={14} weight="medium" />
                </button>
                {focused && (
                  <button className="pane-btn" aria-label="Reload" onClick={() => surface(id)?.reload()}>
                    <SFSymbol name="arrow.clockwise" size={14} weight="medium" />
                  </button>
                )}
              </div>
              {/* The address in the middle; its actions come out while the pointer or the keyboard is on it. */}
              <div className="pane-handle" data-testid={`pane-handle-${i}`} title={name} tabIndex={0} onDoubleClick={() => act((d) => resetSizes(d, split.id))}>
                <SFSymbol name="link" size={14} weight="medium" />
                <span className="pane-host">{hostOf(tab.url) || name}</span>
                <div className="pane-actions" role="toolbar" aria-label={`Pane ${i + 1}: ${name}`}>
                  <button className="icon-btn" title="Swap with the next pane" aria-label="Swap with the next pane" data-testid={`pane-swap-${i}`} onClick={() => act((d) => movePane(d, split.id, i, (i + 1) % split.panes.length))}>
                    <ArrowLeftRight size={16} />
                  </button>
                  <button
                    className="icon-btn"
                    title={vertical ? 'Place side by side' : 'Stack top and bottom'}
                    aria-label={vertical ? 'Place side by side' : 'Stack top and bottom'}
                    data-testid={`pane-flip-${i}`}
                    onClick={() => act((d) => setOrientation(d, split.id, vertical ? 'row' : 'column'))}
                  >
                    {vertical ? <Columns2 size={16} /> : <Rows2 size={16} />}
                  </button>
                  <button className="icon-btn" title="Separate into its own tab" aria-label="Separate into its own tab" data-testid={`pane-separate-${i}`} onClick={() => act((d) => separatePane(d, split.id, id, now()))}>
                    <SquareArrowOutUpRight size={16} />
                  </button>
                  <button className="icon-btn" title="Close pane" aria-label="Close pane" data-testid={`pane-close-${i}`} onClick={() => closeItemCmd(id)}>
                    <X size={16} />
                  </button>
                </div>
              </div>
              {/* Balances the buttons on the left so the address stays centered. */}
              <div className="pane-nav pane-end" aria-hidden="true" />
            </div>
          </div>
        );
      })}
      {split.panes.slice(0, -1).map((id, i) => {
        const r = rects[id];
        const at = vertical ? r.top + r.height : r.left + r.width;
        const edge = `calc(${at}% - ${DIVIDER_REACH}px)`;
        return (
          <div
            key={`div-${i}`}
            className="split-divider"
            data-testid={`divider-${i}`}
            role="separator"
            aria-orientation={vertical ? 'horizontal' : 'vertical'}
            aria-label="Resize panes"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(split.sizes.slice(0, i + 1).reduce((a, b) => a + b, 0) * 100)}
            tabIndex={0}
            onKeyDown={(e) => {
              // The arrows along the split move the divider 2%; Enter evens the panes out, as a double-click does.
              const [less, more] = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
              const at = split.sizes.slice(0, i + 1).reduce((a, b) => a + b, 0);
              if (e.key === less) act((d) => moveDivider(d, split.id, i, at - DIVIDER_STEP));
              else if (e.key === more) act((d) => moveDivider(d, split.id, i, at + DIVIDER_STEP));
              else if (e.key === 'Enter') act((d) => resetSizes(d, split.id));
              else return;
              e.preventDefault();
            }}
            style={vertical ? { top: edge } : { left: edge }}
            onDoubleClick={() => act((d) => resetSizes(d, split.id))}
            onPointerDown={(e) => {
              e.preventDefault();
              const card = (e.currentTarget.closest('.card') as HTMLElement).getBoundingClientRect();
              document.body.classList.add('resizing');
              if (vertical) document.body.classList.add('resizing-v');
              // The panes follow the pointer directly: a resize is never animated.
              const move = (ev: PointerEvent) => {
                const frac = vertical ? (ev.clientY - card.top) / card.height : (ev.clientX - card.left) / card.width;
                act((d) => moveDivider(d, split.id, i, frac));
              };
              const up = () => {
                document.body.classList.remove('resizing', 'resizing-v');
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          />
        );
      })}
    </div>
  );
}

export function splitTitle(split: SplitItem, items: Record<ID, Item>): string {
  return split.panes
    .map((p) => items[p])
    .filter(Boolean)
    .map((t) => displayTitle(t))
    .join(' | ');
}

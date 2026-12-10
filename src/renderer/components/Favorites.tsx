import { useState } from 'react';
import { useKite } from '../store';
import { SFSymbol } from './SFSymbol';
import { selectItem, warmTab } from '../commands';
import { SiteIcon } from './SiteIcon';
import { openRowMenu } from '../itemMenus';
import { displayTitle } from '@shared/ops';
import { DropZone, useDragRow } from '../dnd';
import { activeSpace } from '@shared/tree';
import type { ID } from '@shared/types';

const HINT_KEY = 'kite.favoritesHintClosed';

/** With no Favorites yet, a card says what they are (Arc's), and a tab dropped on it becomes one; closing it is remembered. */
function FavoritesHint({ onClose }: { onClose: () => void }) {
  return (
    <div className="fav-hint" data-testid="favorites-hint">
      <svg className="fav-hint-badge" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="7" fill="currentColor" />
        <path d="M7 3.1l1.15 2.35 2.6.38-1.88 1.83.44 2.58L7 8.98l-2.31 1.26.44-2.58L3.25 5.83l2.6-.38z" fill="var(--arc-hint-fill)" />
      </svg>
      <button
        className="fav-hint-close"
        aria-label="Close"
        title="Close"
        data-testid="favorites-hint-close"
        onClick={onClose}
      >
        <SFSymbol name="xmark" size={11} weight="bold" />
      </button>
      <p className="fav-hint-title">Drag to add Favorites</p>
      <p className="fav-hint-body">Favorites keep your most used sites and apps close</p>
    </div>
  );
}

/** The icon grid at the top of the sidebar: the open Space's own Favorites. */
export function Favorites() {
  const favs = useKite((st) => activeSpace(st.s).favorites);
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const cols = useKite((st) => st.s.settings.favoritesColumns);
  const [hintClosed, setHintClosed] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const closeHint = () => {
    setHintClosed(true);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      /* no storage: it comes back next launch */
    }
  };
  return <FavoritesGrid favs={favs} cols={cols} spaceId={spaceId} hint={favs.length === 0 && !hintClosed && <FavoritesHint onClose={closeHint} />} />;
}

function FavoritesGrid({ favs, cols, spaceId, hint }: { favs: ID[]; cols: number; spaceId: ID; hint: React.ReactNode }) {
  return (
    // The hint card sits inside the zone: it says "Drag to add Favorites", so it takes the drop.
    <DropZone zone={{ type: 'end', list: 'favorites', spaceId }} className="favorites-zone" testId="favorites" data-empty={(favs.length === 0 && !hint) || undefined} data-hint={hint ? true : undefined}>
      {hint ? (
        hint
      ) : favs.length > 0 ? (
        // Keyed, so a Space with no Favorites mounts its own empty card instead of re-classing the grid's node (which would play the card's exit).
        // Every tile is one column wide, so a single Favorite is a tile, not a slab; more wrap onto the next row.
        <div key="grid" className="favorites" style={{ ['--fav-cols' as string]: Math.max(1, cols) }} role="list">
          {favs.map((id) => (
            <FavTile key={id} id={id} />
          ))}
        </div>
      ) : (
        // Takes no room until you drag a tab, then opens up as a drop target.
        <div key="empty" className="favorites-empty">Drop here to add to Favorites</div>
      )}
    </DropZone>
  );
}

function FavTile({ id }: { id: ID }) {
  const it = useKite((st) => st.s.items[id]);
  const active = useKite((st) => st.s.activeBySpace[st.s.activeSpaceId] === id);
  const loaded = useKite((st) => st.ui.loaded.includes(id));
  const drag = useDragRow(id, false, 'x');
  if (!it || it.kind !== 'tab') return null;
  return (
    <button
      ref={drag.setRef as never}
      {...drag.handlers}
      className="fav"
      role="listitem"
      data-flip={id}
      data-active={active || undefined}
      data-loaded={loaded || undefined}
      data-drop={drag.dropHint ?? undefined}
      data-testid={`fav-${id}`}
      title={displayTitle(it)}
      aria-label={displayTitle(it)}
      onClick={() => selectItem(id)}
      onPointerEnter={() => warmTab(id)}
      onContextMenu={(e) => void openRowMenu(e, id, false)}
    >
      <SiteIcon url={it.url} favicon={it.favicon} title={it.title} size={20} />
    </button>
  );
}

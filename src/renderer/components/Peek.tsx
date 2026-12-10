import { useEffect, useRef, useState } from 'react';
import { hostOf } from '@shared/url';
import { getUi, setUi, toast, useKite } from '../store';
import { openUrl, openInSplit, setClosePeek } from '../commands';
import { PageThread, WebSurface } from './WebSurface';
import { setupPage } from '../pageSetup';
import { SFSymbol } from './SFSymbol';
import { partitionForSpace } from '@shared/profiles';
import { activeSpace } from '@shared/tree';
import type { Space } from '@shared/types';

let peekSeq = 0;
const PEEK_CLOSED = 'Closed Peek';
setClosePeek(() => closePeek());
let lastClosed: { url: string; sourceTabId: string | null } | null = null;
/** The next close was made with the pointer, so the Peek goes with its short exit. Esc just removes it. */
let leaveSoftly = false;

export function closePeek(withUndo = true, byPointer = false) {
  const p = getUi().peek;
  if (!p) return;
  leaveSoftly = byPointer;
  setUi({ peek: null });
  if (withUndo) {
    lastClosed = { url: p.url, sourceTabId: p.sourceTabId };
    toast(PEEK_CLOSED, 'Reopen', () => lastClosed && setUi({ peek: { ...lastClosed } }));
  }
}

/** A floating preview of a link over the current page. */
export function Peek() {
  const peek = useKite((st) => st.ui.peek);
  const [key, setKey] = useState('');
  const [, redraw] = useState(0);
  const opened = useRef<string | null>(null);
  const last = useRef({ key: '', url: '' });
  // A Peek closed with the pointer stays drawn, as the same page, while its exit plays.
  const going = useRef<{ key: string; url: string } | null>(null);
  if (peek && key) {
    last.current = { key, url: peek.url };
    going.current = null;
  } else if (!peek && leaveSoftly && last.current.key) {
    going.current = last.current;
    last.current = { key: '', url: '' };
  }
  if (!peek) leaveSoftly = false;
  // Each new Peek gets a fresh page; navigating inside it keeps the same one.
  useEffect(() => {
    // A Peek is open again: the offer to bring back the last one has no place over it.
    if (peek) setUi((u) => (u.toasts.some((t) => t.text === PEEK_CLOSED) ? { toasts: u.toasts.filter((t) => t.text !== PEEK_CLOSED) } : {}));
    if (peek && opened.current === null) {
      opened.current = peek.url;
      setKey(`peek:${++peekSeq}`);
    }
    if (peek) return;
    opened.current = null;
    setKey('');
    if (!going.current) return;
    // The exit normally ends itself (transitionend); this is for a window in the background.
    const t = setTimeout(() => {
      going.current = null;
      redraw((n) => n + 1);
    }, 600);
    return () => clearTimeout(t);
  }, [peek]);
  if (peek && key) return <PeekWindow key={key} id={key} url={peek.url} />;
  const gone = going.current;
  if (!gone) return null;
  return (
    <PeekWindow
      key={gone.key}
      id={gone.key}
      url={gone.url}
      onGone={() => {
        going.current = null;
        redraw((n) => n + 1);
      }}
    />
  );
}

/** "https://elsewhere.test/article?x" → the site, then the rest of the address after it. */
function addressParts(url: string): { host: string; rest: string } {
  const host = hostOf(url);
  const at = host ? url.indexOf(host) : -1;
  if (at < 0) return { host: url, rest: '' };
  const rest = url.slice(at + host.length).replace(/\/$/, '');
  return { host, rest };
}

/** A Space that is always dark (or light) shows its pages that way; null leaves them following the system. */
const schemeOf = (sp: Space | undefined) => (sp?.theme.mode === 'dark' || sp?.theme.mode === 'light' ? sp.theme.mode : null);

/** One Peek. `onGone` is set while it plays its exit: it is still drawn, but no longer the Peek. */
function PeekWindow({ id, url, onGone }: { id: string; url: string; onGone?: () => void }) {
  const [initial] = useState(url);
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(false);
  // A Peek uses the same logins as the Space it was opened in.
  const [partition] = useState(() => partitionForSpace(activeSpace(useKite.getState().s)));
  // The page follows the Space's light or dark, like the pages behind it.
  const [scheme] = useState(() => schemeOf(activeSpace(useKite.getState().s)));
  const live = !onGone;

  const expand = () => {
    const to = getUi().peek?.url ?? initial;
    setUi({ peek: null });
    openUrl(to, 'new');
  };
  const toSplit = () => {
    const to = getUi().peek?.url ?? initial;
    setUi({ peek: null });
    openInSplit(to);
  };
  const { host, rest } = addressParts(url);

  return (
    <div
      className="peek-scrim"
      data-testid={live ? 'peek' : undefined}
      data-leaving={live ? undefined : true}
      onMouseDown={(e) => live && e.target === e.currentTarget && closePeek(true, true)}
      onTransitionEnd={(e) => !live && e.target === e.currentTarget && e.propertyName === 'opacity' && onGone()}
    >
      <div className="peek" role="dialog" aria-label={title ? `Peek: ${title}` : 'Peek'}>
        {/* Arc draws no bar: the page fills the card, and its three buttons sit outside it, to the right. */}
        <span className="peek-url" data-testid={live ? 'peek-url' : undefined}>
          {host}
          {rest}
        </span>
        <div className="peek-body">
          <PageThread loading={live && loading} />
          <WebSurface
            partition={partition}
            scheme={scheme}
            id={id}
            initialUrl={initial}
            visible
            onNavigate={(to) => setUi((u) => (u.peek ? { peek: { ...u.peek, url: to } } : {}))}
            onTitle={setTitle}
            onFavicon={() => undefined}
            onLoading={setLoading}
            onNav={() => undefined}
            onLink={(decision, to) => openUrl(to, decision === 'little' ? 'little' : 'new')}
            onOpen={(to, bg) => openUrl(to, bg ? 'background' : 'new')}
            onReady={(handle, to) => {
              setupPage(id, handle, to, true);
              handle.focus(); // so Esc and typing go to the Peek, not the page behind it
            }}
            onEscape={() => closePeek()}
          />
        </div>
        <span className="peek-actions">
          <button className="peek-btn" data-testid="peek-close" aria-label="Close Peek" title="Close (esc)" onClick={() => closePeek(true, true)}>
            <SFSymbol name="xmark" size={15} weight="semibold" />
          </button>
          <button className="peek-btn" data-testid="peek-expand" aria-label="Open in a new tab" title="Open in a new tab" onClick={expand}>
            <SFSymbol name="arrow.up.left.and.arrow.down.right" size={15} weight="semibold" />
          </button>
          <button className="peek-btn" data-testid="peek-split" aria-label="Open in Split View" title="Open in Split View" onClick={toSplit}>
            <SFSymbol name="square.split.2x1" size={15} weight="semibold" />
          </button>
        </span>
      </div>
    </div>
  );
}

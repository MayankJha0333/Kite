// The little window: one page, minimal chrome, quick to open and dismiss.
// It reads saved state (Spaces, theme, search engine) but never writes it —
// the main window owns the saved state.

import { useEffect, useMemo, useRef, useState } from 'react';
import { findAction } from '@shared/shortcuts';
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Ellipsis, Search, X } from 'lucide-react';
import { loadState } from '@shared/persistence';
import { completeAddress } from '@shared/autocomplete';
import { suggest, type Suggestion } from '@shared/commandbar';
import { normalizeInput, displayUrl, hostOf } from '@shared/url';
import { activeSpace } from '@shared/tree';
import type { AppState } from '@shared/types';
import { LITTLE_ACTIONS, type AuthRequest } from '@shared/ipc';
import { bridge, isElectron, isMac } from './platform';
import { themeVars, resolveDark, motionScale } from './theme';
import { useSystemDark } from './App';
import { PageThread, WebSurface } from './components/WebSurface';
import { surface } from './surfaces';
import { linkCatcherScript } from '@shared/links';
import { NONCE } from './nonce';
import { SiteIcon } from './components/SiteIcon';
import { applyBoostsWith } from './boostRuntime';
import { useInlineCompletion } from './inlineCompletion';
import { SFSymbol } from './components/SFSymbol';
import { LoadError, type Failure } from './components/LoadError';
import { AuthPrompt } from './components/AuthPrompt';
import { Toasts } from './components/Toasts';
import { toast } from './store';

const ID = 'little';

export function LittleApp() {
  const [state, setState] = useState<AppState | null>(null);
  const params = new URLSearchParams(location.search);
  const start = params.get('url') || 'kite://new';
  const [url, setUrl] = useState(start === 'kite://new' ? '' : start);
  const [title, setTitle] = useState('');
  const [nav, setNav] = useState({ back: false, forward: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [menu, setMenu] = useState(false);
  /** True from opening until the menu's exit has played. */
  const [menuShown, setMenuShown] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [find, setFind] = useState<{ q: string; result: { active: number; total: number } | null } | null>(null);
  const findField = useRef<HTMLInputElement>(null);
  // Sites that ask for a name and password: one sheet at a time, the oldest request first.
  const [signIns, setSignIns] = useState<AuthRequest[]>([]);
  const [editing, setEditing] = useState(start === 'kite://new');
  const field = useRef<HTMLInputElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const ic = useInlineCompletion(field, url, (text) => (stateRef.current ? completeAddress(stateRef.current, text) : null));
  const { setTyped, dismiss } = ic;
  // Editing starts from the page's address, whichever way it was opened.
  useEffect(() => {
    if (editing) setTyped(url);
  }, [editing, setTyped]);
  const systemDark = useSystemDark();
  const [selKey, setSelKey] = useState<string | null>(null);

  useEffect(() => {
    void bridge.loadState().then((raw) => setState(loadState(raw)));
  }, []);

  useEffect(() => {
    const offAsk = bridge.onAuthRequest((r) => setSignIns((q) => [...q, r]));
    const offGone = bridge.onAuthClosed((id) => setSignIns((q) => q.filter((r) => r.id !== id)));
    return () => {
      offAsk();
      offGone();
    };
  }, []);

  // Opening the menu moves focus into it, so the arrow keys work at once (Esc gives it back to the button).
  useEffect(() => {
    if (menu && menuShown) menuRef.current?.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus();
  }, [menu, menuShown]);
  // The menu stays in the page for its short exit (the same 120ms fade as every other menu), then goes.
  useEffect(() => {
    if (menu) return setMenuShown(true);
    if (!menuShown) return;
    const settings = state?.settings;
    const ms = settings?.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.round(120 * (settings ? motionScale(settings) : 1));
    const t = setTimeout(() => setMenuShown(false), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu]);

  const copyLink = () => {
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    toast('Copied link');
  };
  function closeFind() {
    surface(ID)?.stopFind();
    setFind(null);
    surface(ID)?.focus();
  }

  // A few shortcuts make sense here too (they arrive from the page via the main process, or from this window).
  useEffect(() => {
    const run = (a: string) => {
      if (a === 'closeTab') window.close();
      else if (a === 'commandBar' || a === 'editUrl') setEditing(true);
      else if (a === 'reload') surface(ID)?.reload();
      else if (a === 'hardReload') surface(ID)?.hardReload();
      else if (a === 'stopLoading') surface(ID)?.stop();
      else if (a === 'back') surface(ID)?.back();
      else if (a === 'forward') surface(ID)?.forward();
      else if (!url) return; // the rest need a page
      else if (a === 'findInPage') {
        setFind((f) => f ?? { q: '', result: null });
        requestAnimationFrame(() => {
          findField.current?.focus();
          findField.current?.select();
        });
      } else if (a === 'zoomIn') surface(ID)?.zoom(1);
      else if (a === 'zoomOut') surface(ID)?.zoom(-1);
      else if (a === 'zoomReset') surface(ID)?.zoom('reset');
      else if (a === 'print') surface(ID)?.print();
      else if (a === 'copyUrl') copyLink();
      else if (a === 'savePage') void bridge.savePage(surface(ID)?.webContentsId() ?? -1).then((problem) => problem && toast(problem));
    };
    const off = bridge.onShortcut(run);
    const key = (e: KeyboardEvent) => {
      // Esc backs out one step at a time: the menu, then the address being edited, then the window.
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (signIns.length) return; // the sign-in sheet closes itself
        e.preventDefault();
        if (dismiss()) return;
        if (find) closeFind();
        else if (menu) {
          setMenu(false);
          moreRef.current?.focus();
        } else if (editing && url) setEditing(false);
        else window.close();
        return;
      }
      if (!state) return;
      const a = findAction(e, state.settings.shortcuts, isMac);
      if (a && LITTLE_ACTIONS.has(a)) {
        e.preventDefault();
        run(a);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      off();
      window.removeEventListener('keydown', key, true);
    };
  }, [state, menu, editing, url, dismiss, find, signIns.length]);

  // Little windows archive themselves after sitting unused (Settings → Little window).
  useEffect(() => {
    if (!state) return;
    const after = state.settings.littleArchiveAfterMs;
    if (after === null) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const blur = () => {
      timer = setTimeout(() => {
        if (url) bridge.archiveFromLittle(url, title || url);
        window.close();
      }, after);
    };
    const focus = () => timer && clearTimeout(timer);
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    return () => {
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
      if (timer) clearTimeout(timer);
    };
  }, [state, url, title]);

  const vars = useMemo(() => (state ? themeVars(activeSpace(state).theme, state.settings, systemDark) : {}), [state, systemDark]);
  // The blank window is Arc's: a search box over a list of places to go (only the ones with an address).
  const rows = useMemo<Suggestion[]>(() => {
    if (!state || url) return [];
    const q = ic.typed;
    const found = suggest(state, q, { limit: 6 }).filter((r) => 'url' in r && r.url);
    // A completion is showing in the field (gi|thub.com): its row comes first, so the highlighted row is what Return opens.
    if (ic.suffix) return [{ kind: 'open' as const, key: `completion:${ic.shown}`, title: ic.shown, url: ic.shown }, ...found.filter((r) => r.kind !== 'open')].slice(0, 5);
    return found.slice(0, 5);
  }, [state, url, ic.typed, ic.suffix, ic.shown]);
  if (!state) return <div className="boot" />;
  const dark = resolveDark(activeSpace(state).theme, systemDark);
  const mode = activeSpace(state).theme.mode;
  const scheme = mode === 'dark' || mode === 'light' ? mode : null;

  const go = (text: string) => {
    const u = normalizeInput(text, state.settings.searchEngine);
    if (!u) return;
    setEditing(false);
    if (url && surface(ID)) surface(ID)!.load(u);
    setUrl(u);
  };
  const openIn = (spaceId: string | null) => {
    setMenu(false);
    if (url) bridge.moveLittleToMain(url, spaceId);
  };

  // The address as the bar shows it: the site in full ink, the rest of it quieter.
  const shownUrl = displayUrl(url);
  const host = hostOf(url);
  const rest = host && shownUrl.startsWith(host) ? shownUrl.slice(host.length) : '';
  const pick = (run: () => void) => () => {
    setMenu(false);
    run();
  };

  if (!url) {
    const sel = Math.max(0, selKey ? rows.findIndex((r) => r.key === selKey) : 0);
    const move = (by: 1 | -1) => rows.length && setSelKey(rows[(sel + by + rows.length) % rows.length].key);
    const open = (r: Suggestion | undefined) => (r && 'url' in r ? go(r.url) : go(ic.shown));
    return (
      <div className="app little-app little-blank" style={vars as React.CSSProperties} data-theme={dark ? 'dark' : 'light'} data-motion={state.settings.reduceMotion ? 'reduced' : 'full'} data-testid="little" data-electron={isElectron || undefined} data-mac={isMac || undefined}>
        <header className="little-search drag">
          <SFSymbol name="magnifyingglass" size={17} scale="small" color="var(--ink)" className="little-search-icon" />
          <form
            className="little-search-form no-drag"
            onSubmit={(e) => {
              e.preventDefault();
              // Return does what the highlighted row says.
              if (rows[sel]) open(rows[sel]);
              else go(ic.shown);
            }}
          >
            <input
              ref={field}
              name="q"
              autoFocus
              {...ic.props}
              role="combobox"
              aria-expanded={rows.length > 0}
              aria-controls="little-results"
              aria-autocomplete="list"
              aria-activedescendant={rows[sel] ? `little-opt-${sel}` : undefined}
              onChange={(e) => {
                setSelKey(null);
                ic.props.onChange(e);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'ArrowDown') (e.preventDefault(), move(1));
                else if (e.key === 'ArrowUp') (e.preventDefault(), move(-1));
                else void ic.onKeyDown(e);
              }}
              placeholder="Search or enter address"
              aria-label="Search or enter address"
              data-testid="little-input"
              spellCheck={false}
              autoComplete="off"
            />
          </form>
          <button className="little-close no-drag" aria-label="Close" title="Close" onClick={() => window.close()}>
            <SFSymbol name="xmark" size={12} weight="semibold" color="var(--ink-2)" />
          </button>
        </header>
        <div id="little-results" className="little-results" role="listbox" aria-label="Results" data-testid="little-results">
          {rows.map((r, i) => {
            if (!('url' in r)) return null;
            const host = hostOf(r.url);
            const title = r.kind === 'search' ? `Search ${r.engine} for “${r.title}”` : r.kind === 'open' ? `Open ${displayUrl(r.url)}` : r.title;
            return (
              <div
                key={r.key}
                id={`little-opt-${i}`}
                role="option"
                aria-selected={i === sel}
                className="little-row"
                data-on={i === sel || undefined}
                data-testid="little-result"
                onMouseMove={() => i !== sel && setSelKey(r.key)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  open(r);
                }}
              >
                <span className="little-row-icon" aria-hidden="true">
                  {r.kind === 'tab' || r.kind === 'history' ? <SiteIcon url={r.url} title={r.title} size={24} /> : <SFSymbol name={r.kind === 'open' ? 'globe' : 'magnifyingglass'} size={16} color="var(--ink-2)" />}
                </span>
                <span className="little-row-title">{title}</span>
                {(r.kind === 'tab' || r.kind === 'history') && host && <span className="little-row-sub">— {displayUrl(r.url)}</span>}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="app little-app" style={vars as React.CSSProperties} data-theme={dark ? 'dark' : 'light'} data-motion={state.settings.reduceMotion ? 'reduced' : 'full'} data-testid="little" data-electron={isElectron || undefined} data-mac={isMac || undefined}>
      <div className="grain" aria-hidden="true" />
      <header className="little-bar drag">
        <div className="little-bar-inner no-drag">
          <button className="icon-btn" aria-label="Back" title="Back" disabled={!nav.back} onClick={() => surface(ID)?.back()}>
            <ArrowLeft size={16} />
          </button>
          <button className="icon-btn" aria-label="Forward" title="Forward" disabled={!nav.forward} onClick={() => surface(ID)?.forward()}>
            <ArrowRight size={16} />
          </button>
          {editing ? (
            <form
              className="search-field little-field"
              onSubmit={(e) => {
                e.preventDefault();
                go(new FormData(e.currentTarget).get('q') as string);
              }}
            >
              <Search size={14} aria-hidden="true" />
              <input ref={field} name="q" autoFocus {...ic.props} onKeyDown={(e) => void (e.nativeEvent.isComposing || e.keyCode === 229 || ic.onKeyDown(e))} placeholder="Search or enter address" aria-label="Search or enter address" data-testid="little-input" spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
            </form>
          ) : (
            <button className="little-url" data-testid="little-url" onClick={() => setEditing(true)} title={title ? `${title}\n${url}` : url}>
              <SiteIcon url={url} title={title} size={16} />
              <span className="little-url-text">
                <b>{host || shownUrl}</b>{rest}
              </span>
            </button>
          )}
          <button className="btn small primary" disabled={!url} data-testid="little-open-main" onClick={() => openIn(null)} title="Move this page into Kite’s main window">
            Open in Kite
          </button>
          <div className="little-more">
            <button ref={moreRef} className="icon-btn" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={menu} data-active={menu || undefined} data-testid="little-open-menu" onClick={() => setMenu((m) => !m)}>
              <Ellipsis size={16} />
            </button>
            {menuShown && (
              <>
                {menu && <div className="little-menu-catcher" onMouseDown={() => setMenu(false)} />}
                <div
                  ref={menuRef}
                  className="menu little-menu"
                  data-leaving={!menu || undefined}
                  role="menu"
                  tabIndex={-1}
                  // The pointer moves the one highlight (the focused row's fill), as the keyboard does.
                  onMouseOver={(e) => {
                    const item = (e.target as HTMLElement).closest<HTMLElement>('[role=menuitem]:not(:disabled)');
                    if (item && item !== document.activeElement) item.focus();
                  }}
                  onMouseLeave={() => menuRef.current?.focus()}
                  onKeyDown={(e) => {
                    // Arrow keys move between the items; Home and End jump to the ends.
                    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')];
                    const at = items.indexOf(document.activeElement as HTMLElement);
                    const to = e.key === 'ArrowDown' ? (at + 1) % items.length : e.key === 'ArrowUp' ? (at - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
                    if (to < 0 || !items.length) return;
                    e.preventDefault();
                    items[to].focus();
                  }}
                >
                  {state.spaces.map((sp) => (
                    <button key={sp.id} role="menuitem" className="menu-item" disabled={!url} data-testid={`little-space-${sp.name}`} onClick={() => openIn(sp.id)}>
                      <span>Open in {sp.icon} {sp.name}</span>
                    </button>
                  ))}
                  <div className="menu-sep" role="separator" />
                  <button role="menuitem" className="menu-item" disabled={!url} onClick={pick(() => surface(ID)?.reload())}>
                    <span>Reload</span>
                  </button>
                  <button role="menuitem" className="menu-item" disabled={!url} data-testid="little-copy" onClick={pick(copyLink)}>
                    <span>Copy Link</span>
                  </button>
                  <div className="menu-sep" role="separator" />
                  <button role="menuitem" className="menu-item" onClick={pick(() => window.close())}>
                    <span>Close Window</span>
                    <span className="menu-hint">Esc</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="little-stage">
        <div className="card">
          {url ? (
            <div className="surface-slot" data-visible="true">
              <PageThread loading={loading} />
              <WebSurface
                id={ID}
                scheme={scheme}
                initialUrl={url}
                visible
                onNavigate={setUrl}
                onTitle={setTitle}
                onFavicon={() => undefined}
                onLoading={setLoading}
                onFail={setError}
                onNav={(back, forward) => setNav({ back, forward })}
                onFound={(active, total) => setFind((f) => (f ? { ...f, result: { active, total } } : f))}
                onLink={(_d, u) => go(u)}
                onOpen={(u) => bridge.moveLittleToMain(u, null)}
                onReady={(handle, u) => {
                  handle.execHidden(linkCatcherScript({ pinnedHost: null, peekOnExternal: false, peekOnShift: false, isPeek: true, isMac }, NONCE)).catch(() => undefined);
                  void applyBoostsWith(state, handle, u);
                }}
              />
              {find && (
                <div className="find-bar" data-testid="find-bar" role="search" data-none={!!find.q && find.result?.total === 0 || undefined}>
                  <label className="search-field">
                    <Search size={14} aria-hidden="true" />
                    <input
                      ref={findField}
                      value={find.q}
                      placeholder="Find in page"
                      aria-label="Find in page"
                      data-testid="find-input"
                      spellCheck={false}
                      onChange={(e) => {
                        const q = e.target.value;
                        setFind({ q, result: null });
                        if (q) surface(ID)?.find(q);
                        else surface(ID)?.stopFind();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          surface(ID)?.find(find.q, !e.shiftKey);
                        }
                      }}
                    />
                    <span className="find-count" data-testid="find-count" aria-live="polite">
                      {find.q && find.result ? (find.result.total > 0 ? `${find.result.active} of ${find.result.total}` : 'No matches') : ''}
                    </span>
                  </label>
                  <button className="icon-btn" aria-label="Previous match" title="Previous match (⇧↩)" disabled={!find.q} onClick={() => surface(ID)?.find(find.q, false)}><ChevronUp size={16} /></button>
                  <button className="icon-btn" aria-label="Next match" title="Next match (↩)" disabled={!find.q} onClick={() => surface(ID)?.find(find.q, true)}><ChevronDown size={16} /></button>
                  <button className="icon-btn" aria-label="Close find" title="Close (esc)" onClick={closeFind}><X size={16} /></button>
                </div>
              )}
              {error && <LoadError id={ID} error={error} own={{ httpsOnly: state.settings.httpsOnly, searchEngine: state.settings.searchEngine, canGoBack: nav.back }} />}
            </div>
          ) : (
            <div className="little-empty">
              <div className="contour-field" aria-hidden="true" />
              <p>A quick look-up. Type an address or a search above and press Return.</p>
            </div>
          )}
        </div>
      </main>
      {signIns[0] && (
        <AuthPrompt
          key={signIns[0].id}
          request={signIns[0]}
          onAnswer={(a) => {
            bridge.answerAuth(signIns[0].id, a);
            setSignIns((q) => q.slice(1));
          }}
        />
      )}
      <Toasts full />
    </div>
  );
}

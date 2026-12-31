// The home page: what a new tab shows (and what Kite shows with nothing open).
//
// One centered column, top to bottom: a quiet greeting, the search field (with the engine
// you search with, switchable in place), your Favorites, the sites you visit most if you
// ask for them, and the widgets you've placed. "Customize" in the corner (or a right-click
// on the page) opens the Customize panel beside it, where all of that is set.
//
// The same parts can be arranged three ways (Classic, Focus, Gallery: shared/home.ts),
// and each part switched off or restyled. All of it is set in Customize and drawn from the
// data-* attributes on the page (styles/home-layouts.css), so a layout is never a second page.
//
// A new home page arrives in turn, once, over in half a second, and takes typing from its
// first frame (home/useEntrance.ts, and the motion section of home.css).

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Palette, Plus, Search, X } from 'lucide-react';
import { formatShortcut } from '@shared/shortcuts';
import type { HistoryEntry, ID, Item } from '@shared/types';
import * as ops from '@shared/ops';
import { displayAddress, displayUrl, hostOf, isNewTabUrl, looksLikeUrl, normalizeInput, searchUrl, tidyTitle } from '@shared/url';
import { completeAddress } from '@shared/autocomplete';
import { matchHistory, wordSuggestions } from '@shared/commandbar';
import { agoText } from '@shared/extensions';
import { SEARCH_ENGINES } from '@shared/defaults';
import { updateSettings } from '@shared/settings';
import { BAR_HINT_USES, frequentSites, hideSite, pageOptions, setPageOption } from '@shared/home';
import { spaceHistory } from '@shared/history';
import { backdropById } from '@shared/backdrops';
import { activeSpace } from '@shared/tree';
import { backdropUrl } from '../backdrops';
import { useImageUrl } from '../images';
import { gradientNeedsPlate, gradientTone } from '@shared/spaceTheme';
import { act, getS, setUi, toast, useKite } from '../store';
import { actions, navigateTab, openUrl, preconnectSoon, selectItem, undoable } from '../commands';
import { isMac, now } from '../platform';
import { useInlineCompletion } from '../inlineCompletion';
import { useSearchSuggestions } from '../searchSuggestions';
import { SiteIcon } from './SiteIcon';
import { openMenu } from './ContextMenu';
import { WidgetLayer } from './home/WidgetLayer';
import { ShortcutPopover, type ShortcutDraft } from './home/ShortcutPopover';
import { DropZone } from '../dnd';
import { reduceMotion } from '../flip';
import { motionScale } from '../theme';
import { Highlight } from './CommandBar';
import { useCustomizeGlide } from './home/useCustomizeGlide';
import { useEntrance } from './home/useEntrance';
import { useListMotion } from './home/useListMotion';
import { Ambient } from './home/Ambient';
import { Rolling } from './home/Rolling';
import { stagger } from '../motion';
import { siteName, tileName } from './home/siteName';
import { SpaceIcon } from './Spaces';

const MAX_TILES = 8;
const MAX_SUGGESTIONS = 6;

type TabItem = Extract<Item, { kind: 'tab' }>;

/**
 * What a page from history says in the suggestions: its own title, then in dimmer type its site
 * and when you were last there. A page with no title of its own (none, its address, or just the
 * site's name) is named by the site instead, and says where it goes.
 */
function HistoryRow({ h, tidy, query }: { h: HistoryEntry; tidy: boolean; query: string }) {
  const site = siteName(h.url);
  const raw = h.title.trim();
  const own = tidy ? tidyTitle(raw, h.url) : raw;
  const bare = (t: string) => t.toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  const named = !!own && own.toLowerCase() !== site.toLowerCase() && (/\s/.test(own) || !bare(h.url).startsWith(bare(own)));
  return (
    <>
      <span className="start-sug-title">
        <Highlight text={named ? own : site} query={query} />
      </span>
      <span className="start-sug-meta">
        <span className="start-sug-where">{named ? site : displayAddress(h.url)}</span>
        {h.lastVisitAt > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="start-sug-when">{agoText(h.lastVisitAt, now())}</span>
          </>
        )}
      </span>
    </>
  );
}

function greeting(hour: number): string {
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/** The greeting. While the page arrives its words rise in turn; the heading reads as one line throughout. */
function Greeting({ text, words }: { text: string; words: boolean }) {
  if (!words) return <h1 className="start-greet">{text}</h1>;
  return (
    <h1 className="start-greet" aria-label={text}>
      {text.split(' ').map((word, i) => (
        <Fragment key={i}>
          {i > 0 && ' '}
          <span className="start-word" aria-hidden="true" style={stagger(i)}>
            {word}
          </span>
        </Fragment>
      ))}
    </h1>
  );
}

/** Reduce Motion, from Kite's switch or the system's, as it stands now. */
function useStill(): boolean {
  const kite = useKite((st) => st.s.settings.reduceMotion);
  const [system, setSystem] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setSystem(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return kite || system;
}

/** The time, large, at the head of the page. It ticks often enough that the minute never reads late. */
function HeadClock({ h24 }: { h24: boolean }) {
  const [t, setT] = useState(() => new Date());
  useEffect(() => {
    const i = window.setInterval(() => setT(new Date()), 5000);
    return () => window.clearInterval(i);
  }, []);
  const parts = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: !h24 }).formatToParts(t);
  const period = parts.find((x) => x.type === 'dayPeriod')?.value;
  const time = parts.filter((x) => x.type !== 'dayPeriod').map((x) => x.value).join('').trim();
  return (
    <p className="start-clock" data-testid="start-clock" role="time" aria-label={period ? `${time} ${period}` : time}>
      <span aria-hidden="true">
        <Rolling text={time} />
      </span>
      {period && <span className="start-clock-period">{period}</span>}
    </p>
  );
}

const ICON_SIZE = { small: 22, medium: 28, large: 36 } as const;

const engineName = (template: string) => SEARCH_ENGINES.find((e) => e.template === template)?.label ?? (hostOf(template.replace('%s', 'x')).split('.')[0] || 'Custom');

export function StartPage({ tabId }: { tabId?: ID }) {
  const sc = useKite((st) => st.s.settings.shortcuts);
  const engine = useKite((st) => st.s.settings.searchEngine);
  const allHistory = useKite((st) => st.s.history);
  const tidy = useKite((st) => st.s.settings.tidyTitles);
  const favIds = useKite((st) => activeSpace(st.s).favorites);
  const activeSpaceId = useKite((st) => st.s.activeSpaceId);
  // Frequently visited and the suggestions come from this Space's own history.
  const history = useMemo(() => spaceHistory(allHistory, activeSpaceId), [allHistory, activeSpaceId]);
  const items = useKite((st) => st.s.items);
  const home = useKite((st) => st.s.home);
  const opt = useMemo(() => pageOptions(home), [home]);
  // In Focus the Favorites are a dock at the foot of the page: icons in a row, no heading.
  const dock = home.layout === 'focus';
  const theme = useKite((st) => activeSpace(st.s).theme);
  const spaceName = useKite((st) => activeSpace(st.s).name);
  const spaceIcon = useKite((st) => activeSpace(st.s).icon);
  const backdrop = theme.backdrop;
  const [sel, setSel] = useState(-1);
  // The suggestions belong to the field: they close when it loses focus and come back with it.
  const [open, setOpen] = useState(false);
  const [editing, setEditingDraft] = useState<ShortcutDraft | null>(null);
  const [addressError, setAddressError] = useState(false);
  // Opening, closing or editing the popover clears a stale "not an address" message.
  // Each opening is its own popover, so one still fading out is replaced, not reused.
  const [session, setSession] = useState(0);
  const setEditing = (d: ShortcutDraft | null) => {
    setAddressError(false);
    setEditingDraft(d);
    if (d) setSession((n) => n + 1);
  };
  // Customize's "Add to Favorites…" asks for the popover through the UI state; it is taken once.
  const addRequested = useKite((st) => st.ui.addingFavorite);
  useEffect(() => {
    if (!addRequested) return;
    // The popover belongs to the Favorites section, so asking to add one brings the section back.
    if (!opt.favorites) act((d) => setPageOption(d.home, 'favorites', true));
    setEditing({ name: '', url: '' });
    setUi({ addingFavorite: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addRequested]);
  const favs = useRef<HTMLElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useCustomizeGlide(page, useKite((st) => st.ui.panel === 'customize'));
  // Under the first run nobody can see the page: it neither arrives nor drifts until that is over.
  const covered = useKite((st) => st.ui.panel === 'welcome');
  const { entrance, live } = useEntrance(page, tabId ?? `space:${activeSpaceId}`, covered);
  const ambient = useKite((st) => st.s.settings.ambientMotion);
  const still = useStill();
  useListMotion(favs, '.start-tile[data-key]', activeSpaceId, true);
  const sites = useRef<HTMLElement>(null);
  useListMotion(sites, '.start-card-wrap', activeSpaceId, true);
  // Another layout puts the same parts elsewhere: the page cross-fades to it rather than jumping.
  const layout = useRef(home.layout);
  useEffect(() => {
    if (layout.current === home.layout) return;
    layout.current = home.layout;
    if (!reduceMotion()) page.current?.querySelector('.start-inner')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240 * motionScale(getS().settings), easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  }, [home.layout]);
  const input = useRef<HTMLInputElement>(null);
  const ic = useInlineCompletion(input, '', (text) => completeAddress(getS(), text));
  const suggestWords = useKite((st) => st.s.settings.searchSuggestions);
  const words = useSearchSuggestions(ic.typed, suggestWords);
  const [today] = useState(() => new Date());
  // The field is focused the moment the page appears, so the caret is all it shows then.
  // The focus ring is for someone who came to it with the Tab key.
  const [ring, setRing] = useState(false);
  const tabbed = useRef(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => void (tabbed.current = e.key === 'Tab');
    const pointer = () => void (tabbed.current = false);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', pointer, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', pointer, true);
    };
  }, []);

  // Ready to type the moment it appears, and when New Tab or the address bar is clicked again.
  useEffect(() => {
    // (Not from under the first run: while it is open the keyboard belongs to it.)
    // Nor from behind a sheet: the field the person is typing into there (a new Space's name) keeps the keys.
    const focus = () => useKite.getState().ui.panel !== 'welcome' && !document.querySelector('.sheet-scrim:not([data-leaving])') && input.current?.focus();
    const t = window.setTimeout(focus, 0);
    window.addEventListener('kite:focus-start', focus);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('kite:focus-start', focus);
    };
  }, []);

  const favorites = useMemo(() => favIds.map((id) => items[id]).filter((it): it is TabItem => it?.kind === 'tab'), [favIds, items]);
  // Tiles are the sites visited in this Space only: history from before Spaces kept their own
  // (shared by every Space) still shows in the suggestions, but would make every Space's tiles the same.
  const frequent = useMemo(
    () => (opt.frequent ? frequentSites(allHistory.filter((h) => h.spaceId === activeSpaceId), new Set([...favorites.map((f) => hostOf(f.url)), ...home.hiddenSites]), Math.min(MAX_TILES, opt.frequentCount)) : []),
    [allHistory, activeSpaceId, favorites, opt.frequent, opt.frequentCount, home.hiddenSites],
  );
  const matches = useMemo(() => matchHistory(history, ic.typed, MAX_SUGGESTIONS), [ic.typed, history]);
  // Your own matches first, then what the search engine suggests (when that is switched on).
  const rows = useMemo(
    () => [
      ...matches.map((h) => ({ url: h.url, history: h, word: null as string | null })),
      ...wordSuggestions(ic.typed, words).map((w) => ({ url: searchUrl(engine, w), history: null, word: w })),
    ],
    [matches, ic.typed, words, engine],
  );

  /** Is this page a new tab that's still empty (vs. the window with nothing open)? */
  const emptyTab = () => {
    const tab = tabId ? useKite.getState().s.items[tabId] : null;
    return tab?.kind === 'tab' && isNewTabUrl(tab.url);
  };

  const go = (target: string) => {
    const t = target.trim();
    if (!t) return;
    if (tabId && emptyTab()) {
      const url = /^kite:/i.test(t) ? t : normalizeInput(t, useKite.getState().s.settings.searchEngine);
      if (url) navigateTab(tabId, url);
    } else openUrl(t, 'new');
    ic.setTyped('');
    setSel(-1);
  };

  /** A Favorite is a tab you keep: go to it, and drop the unused new tab. */
  const openFavorite = (id: ID) => {
    if (tabId && emptyTab()) act((d) => ops.closeItem(d, tabId, now()));
    selectItem(id);
  };

  const favoriteMenu = (e: MenuAnchor, f: TabItem) => {
    openMenu(e, [
      { label: 'Open', onSelect: () => openFavorite(f.id) },
      { label: 'Open in New Tab', onSelect: () => openUrl(f.homeUrl ?? f.url, 'new') },
      { separator: true, label: '' },
      { label: 'Edit Favorite…', testId: 'shortcut-edit', onSelect: () => setEditing({ id: f.id, name: tileName(f.url, f.title, f.customTitle), url: f.homeUrl ?? f.url }) },
      { label: 'Remove from Favorites', danger: true, testId: 'shortcut-remove', onSelect: () => undoable(`Removed “${tileName(f.url, f.title, f.customTitle)}” from Favorites`, (d) => void ops.removeFavorite(d, f.id)) },
    ]);
  };

  const tileFor = (id?: ID) => favs.current?.querySelector<HTMLElement>(id ? `[data-fav-id="${id}"]` : '[data-testid="start-add-shortcut"]') ?? null;

  const closeEditor = () => {
    const id = editing?.id;
    setEditing(null);
    requestAnimationFrame(() => tileFor(id)?.focus());
  };

  const dismissEditor = () => setEditing(null);

  const removeShortcut = (f: TabItem) => {
    setEditing(null);
    undoable(`Removed “${tileName(f.url, f.title, f.customTitle)}” from Favorites`, (d) => void ops.removeFavorite(d, f.id));
    requestAnimationFrame(() => tileFor()?.focus());
  };

  const saveShortcut = () => {
    if (!editing) return;
    const typed = editing.url.trim();
    if (!looksLikeUrl(typed)) return setAddressError(true);
    const url = normalizeInput(typed, engine);
    if (!/^https?:\/\//i.test(url)) return setAddressError(true);
    const name = editing.name.trim();
    const saved = act((d) => {
      if (editing.id) {
        const t = d.items[editing.id];
        if (t?.kind === 'tab') {
          t.customTitle = name || undefined;
          if (url !== t.url) {
            t.url = url;
            t.homeUrl = url;
          }
        }
      } else {
        const id = ops.newTab(d, { url, title: name || hostOf(url), now: now(), list: 'favorites', activate: false, index: activeSpace(d).favorites.length });
        const t = d.items[id];
        if (name && t?.kind === 'tab') t.customTitle = name;
        return id;
      }
      return editing.id;
    });
    setEditing(null);
    toast(editing.id ? 'Favorite updated' : 'Added to Favorites');
    requestAnimationFrame(() => tileFor(saved)?.focus());
  };

  /** A right-click on the page itself (not on a tile, a widget or a field) opens Customize. */
  const pageMenu = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, textarea, a, .widget, .start-suggest, .shortcut-pop')) return;
    e.preventDefault();
    actions.customize();
  };

  const pickEngine = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // Like a pop-up button's menu it opens ending at the button's right edge, and marks the engine in use with a check.
    openMenu({ clientX: r.right, clientY: r.bottom + 4 }, [
      ...SEARCH_ENGINES.map((en) => ({
        label: en.label,
        checked: en.template === engine,
        testId: `home-engine-${en.label}`,
        onSelect: () => {
          act((d) => updateSettings(d, { searchEngine: en.template, searchEngineChosen: true }));
          toast(`Searching with ${en.label}`);
          input.current?.focus();
        },
      })),
      { separator: true, label: '' },
      { label: 'Other search engine…', onSelect: () => setUi({ panel: 'settings', panelArg: 'links' }) },
    ], { align: 'end' });
  };


  // The Space's background behind the whole page: a built-in picture, your own, or your gradient at full strength.
  const builtIn = backdropById(backdrop);
  const photoUrl = useImageUrl(theme.photo?.id);
  const bg = theme.photo
    ? photoUrl && { id: 'photo', tone: theme.photo.tone, plate: true, image: `url("${photoUrl}")` }
    : builtIn
      ? { id: builtIn.id, tone: builtIn.tone, plate: !!builtIn.plate, image: `url("${backdropUrl(builtIn.id)}")` }
      : theme.gradient
        ? { id: 'gradient', tone: gradientTone(theme.gradient), plate: gradientNeedsPlate(theme.gradient), image: `linear-gradient(${theme.gradient.angle}deg, ${theme.gradient.colors.join(', ')})` }
        : null;
  const tone = bg ? bg.tone : undefined;
  // A picture stands alone; the plain page and a gradient carry the lights and the contour lines.
  const plain = !theme.photo && (!bg || bg.id === 'gradient');
  const alive = plain && ambient && !still && !covered;

  const barKeys = formatShortcut(sc.commandBar, isMac);

  return (
    <div
      className="start"
      ref={page}
      data-layout={home.layout}
      data-align={opt.align}
      data-width={opt.width}
      data-place={opt.place}
      data-head={opt.headSize}
      data-clock={opt.clock !== 'off' || undefined}
      data-search-shape={opt.searchShape}
      data-fav-style={opt.favStyle}
      data-tile={opt.tileSize}
      data-tile-shape={opt.tileShape}
      data-names={opt.tileNames || undefined}
      data-testid={tabId ? 'start-page' : 'empty-state'}
      data-entrance={entrance || undefined}
      data-live={live || undefined}
      data-backdrop={bg ? bg.id : undefined} data-tone={tone} data-plate={(bg && bg.plate) || undefined}
      onContextMenu={pageMenu}
    >
      {/* A Space's picture or gradient behind the page. The chart's contour lines and a soft light of the
          accent from above are drawn on the plain page and over a gradient; a picture stands alone. With
          ambient motion on, the light is three lights that drift (Ambient), and the lines drift with them. */}
      {bg && <div className="start-bg" key={bg.id} aria-hidden="true" data-testid="start-bg" style={{ backgroundImage: bg.image }} />}
      {plain && <div className="contour-field" aria-hidden="true" data-ambient={alive || undefined} />}
      {plain && (alive ? <Ambient /> : <div className="start-glow" aria-hidden="true" />)}
      <div className="start-scroll">
        <div className="start-top">
          <button className="start-pill start-space" title="Edit this Space" data-testid="home-space" onClick={actions.editSpace}>
            <span className="start-space-icon" aria-hidden="true">
              <SpaceIcon icon={spaceIcon} />
            </span>
            <span className="start-space-name">{spaceName}</span>
          </button>
          <button className="start-pill start-customize" title="Change the look, the page and the window" data-testid="home-customize" onClick={actions.customize}>
            <Palette size={13} aria-hidden="true" />
            Customize
          </button>
        </div>
        <div className="start-inner">
          {(opt.greeting || opt.clock !== 'off' || opt.date) && (
            <header className="start-hello">
              {opt.clock !== 'off' && <HeadClock h24={opt.clock === '24'} />}
              {opt.greeting && <Greeting text={`${greeting(today.getHours())}${home.name ? `, ${home.name}` : ''}`} words={entrance} />}
              {opt.date && <p className="start-date">{today.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>}
            </header>
          )}

          {opt.search && (
          <div className="start-box">
            <label className="start-search" data-ring={ring || undefined} data-testid={tabId ? undefined : 'empty-search'}>
              <Search size={16} className="start-search-icon" aria-hidden="true" />
              <input
                ref={input}
                className="start-input"
                data-testid="start-input"
                placeholder="Search or enter address"
                aria-label="Search or enter address"
                autoComplete="off"
                spellCheck={false}
                {...ic.props}
                role="combobox"
                aria-expanded={open && rows.length > 0}
                aria-controls="start-suggest"
                aria-activedescendant={sel >= 0 ? `start-sug-${sel}` : undefined}
                onFocus={() => {
                  setRing(tabbed.current);
                  setOpen(true);
                }}
                onBlur={() => {
                  setRing(false);
                  setOpen(false);
                  setSel(-1);
                }}
                onChange={(e) => {
                  ic.props.onChange(e);
                  setSel(-1);
                  setOpen(true);
                  preconnectSoon(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229 || ic.onKeyDown(e)) return;
                  if (e.key === 'ArrowDown' && rows.length) {
                    e.preventDefault();
                    ic.dismiss();
                    setSel((i) => (i + 1) % rows.length);
                  } else if (e.key === 'ArrowUp' && rows.length) {
                    e.preventDefault();
                    ic.dismiss();
                    setSel((i) => (i <= 0 ? rows.length - 1 : i - 1));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    go(sel >= 0 ? rows[sel].url : ic.shown);
                  } else if (e.key === 'Escape' && ic.typed) {
                    e.stopPropagation();
                    ic.setTyped('');
                    setSel(-1);
                  }
                }}
              />
              {ic.shown && sel < 0 && (
                <kbd className="kbd" aria-hidden="true">
                  <CornerDownLeft size={11} />
                </kbd>
              )}
              <button className="select start-engine" type="button" aria-haspopup="menu" title="Search engine" aria-label={`Search engine: ${engineName(engine)}`} data-testid="home-engine" onClick={pickEngine}>
                <span className="start-engine-name" key={engine}>
                  <SiteIcon url={engine.replace('%s', '')} title={engineName(engine)} size={14} />
                  <span>{engineName(engine)}</span>
                </span>
              </button>
            </label>
            {open && rows.length > 0 && (
              <ul className="start-suggest" id="start-suggest" role="listbox" data-testid="start-suggest">
                {rows.map((r, i) => (
                  <Fragment key={r.url}>
                    {r.word !== null && !rows[i - 1]?.word && <li className="section-label start-sug-label" role="presentation">Search</li>}
                    <li id={`start-sug-${i}`} role="option" aria-selected={i === sel} data-on={i === sel || undefined} data-kind={r.word === null ? 'history' : 'word'} onMouseDown={(e) => { e.preventDefault(); go(r.url); }} onMouseEnter={() => setSel(i)}>
                      <span className="start-sug-icon" aria-hidden="true">
                        {r.history ? <SiteIcon url={r.history.url} title={r.history.title} size={18} /> : <Search size={16} />}
                      </span>
                      {r.history ? (
                        <HistoryRow h={r.history} tidy={tidy} query={ic.typed} />
                      ) : (
                        <span className="start-sug-title">
                          <Highlight text={r.word ?? ''} query={ic.typed} />
                        </span>
                      )}
                      {i === sel && (
                        <kbd className="kbd start-sug-enter" aria-hidden="true">
                          <CornerDownLeft size={11} />
                        </kbd>
                      )}
                    </li>
                  </Fragment>
                ))}
              </ul>
            )}
          </div>
          )}

          {opt.favorites && (
          <section className="start-sec start-favs" aria-label="Favorites" ref={favs}>
            {!dock && (
              <div className="start-sec-head">
                <h2 className="section-label">Favorites</h2>
                {favorites.length > 0 && (
                  <button className="btn small ghost" data-testid="start-add-shortcut" title="Add a site to Favorites" aria-haspopup="dialog" onClick={() => setEditing({ name: '', url: '' })}>
                    <Plus size={14} aria-hidden="true" /> Add
                  </button>
                )}
              </div>
            )}
            <DropZone zone={{ type: 'end', list: 'favorites', spaceId: activeSpaceId, home: true }} className="start-drop" testId="start-favorites">
              <div className="start-grid">
                {favorites.map((f, i) => (
                  <Tile key={f.id} at={i} id={f.id} url={f.url} title={f.title} customTitle={f.customTitle} favicon={f.favicon} testId="start-favorite" iconSize={opt.favStyle === 'list' ? 20 : ICON_SIZE[opt.tileSize]} meta={opt.favStyle === 'list'} onOpen={() => openFavorite(f.id)} onMenu={(e) => favoriteMenu(e, f)} />
                ))}
                {(!favorites.length || dock) && (
                  <button className="start-tile start-tile-add" style={stagger(favorites.length)} data-testid="start-add-shortcut" title="Add a site to Favorites" aria-haspopup="dialog" onClick={() => setEditing({ name: '', url: '' })}>
                    <span className="start-tile-plate"><Plus size={opt.tileSize === 'small' || opt.favStyle === 'list' ? 16 : 18} /></span>
                    <span className="start-tile-name">Add</span>
                  </button>
                )}
              </div>
              {/* Inside the drop zone: it says "drag a tab here", so a tab dropped on it is taken. */}
              {!favorites.length && !editing && <p className="start-hint" data-testid="start-empty-hint">Add the sites you open every day, or drag a tab here.</p>}
            </DropZone>
            {editing && (
              <ShortcutPopover
                key={session}
                draft={editing}
                anchor={tileFor(editing.id)}
                onChange={(d) => {
                  setAddressError(false);
                  setEditingDraft(d);
                }}
                addressError={addressError}
                onSave={saveShortcut}
                onClose={closeEditor}
                onDismiss={dismissEditor}
                onRemove={editing.id ? () => removeShortcut(items[editing.id!] as TabItem) : undefined}
              />
            )}
            {/* A new person is reminded of the one habit until they have used it a few times. */}
            {home.barUses < BAR_HINT_USES && barKeys && (
              <p className="start-hint" data-testid="start-hint">Press {barKeys} anywhere to open a page or find a tab.</p>
            )}
          </section>
          )}
          {frequent.length > 0 && (
            <section className="start-sec start-freq" aria-label="Frequently visited" ref={sites}>
              <h2 className="section-label">Frequently visited</h2>
              <div className="start-cards" data-count={opt.frequentCount} data-testid="start-sites">
                {frequent.map((h, i) => (
                  <SiteCard key={h.url} at={i} h={h} onOpen={() => go(h.url)} onOpenNew={() => openUrl(h.url, 'new')} onRemove={() => undoable(`Removed “${tileName(h.url, h.title)}” from Frequently visited`, (d) => hideSite(d.home, hostOf(h.url)))} />
                ))}
              </div>
            </section>
          )}

          {opt.widgets && <WidgetLayer editable />}
        </div>

        {home.showHints && (
          <footer className="start-foot">
            {barKeys && <span><kbd className="kbd">{barKeys}</kbd> Find a tab or page</span>}
            <span><kbd className="kbd">{formatShortcut(sc.newNote, isMac)}</kbd> New note</span>
            <span><kbd className="kbd">{formatShortcut(sc.toggleSidebar, isMac)}</kbd> Hide sidebar</span>
            <span><kbd className="kbd">{formatShortcut(sc.settings, isMac)}</kbd> Settings</span>
          </footer>
        )}
      </div>
    </div>
  );
}

/** Where a menu opens: a right-click's point, or (from the keyboard) the tile's lower edge. */
type MenuAnchor = { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void };

/** A site you often visit, as a card: its icon, its name, then its address and when you were last there. */
function SiteCard({ h, at, onOpen, onOpenNew, onRemove }: { h: HistoryEntry; at: number; onOpen: () => void; onOpenNew: () => void; onRemove: () => void }) {
  const name = tileName(h.url, h.title);
  const menu = (e: MenuAnchor) =>
    openMenu(e, [
      { label: 'Open', onSelect: onOpen },
      { label: 'Open in New Tab', onSelect: onOpenNew },
      { separator: true, label: '' },
      { label: 'Remove from Frequently Visited', danger: true, testId: 'start-site-remove-item', onSelect: onRemove },
    ]);
  return (
    <div className="start-card-wrap" data-key={h.url} style={stagger(at)}>
    <button className="start-card" data-testid="start-site" title={`${name}\n${displayUrl(h.url)}`} onClick={onOpen} onPointerEnter={() => preconnectSoon(h.url)} onContextMenu={menu} aria-haspopup="menu" onKeyDown={(e) => {
      if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu' || (e.key === 'Enter' && e.ctrlKey)) {
        const r = e.currentTarget.getBoundingClientRect();
        menu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() });
      }
    }}>
      <SiteIcon url={h.url} favicon={h.favicon} title={h.title} size={20} />
      <span className="start-card-text">
        <span className="start-tile-name">{name}</span>
        <span className="start-card-meta">
          {displayAddress(h.url)}
          {h.lastVisitAt > 0 && <> · {agoText(h.lastVisitAt, now())}</>}
        </span>
      </span>
    </button>
    {/* Shown with the pointer or the keyboard on the card. The site stays in History. */}
    <button className="icon-btn small start-card-remove" title="Remove from Frequently visited" aria-label={`Remove ${name} from Frequently visited`} data-testid="start-site-remove" onClick={onRemove}>
      <X size={12} />
    </button>
    </div>
  );
}

/** A site as a tile: its icon on a small plate, its name underneath. */
function Tile({ at, id, url, title, customTitle, favicon, testId, iconSize = 28, meta, onOpen, onMenu }: { /** Its place in the row, for the entrance. */ at: number; id?: ID; url: string; title?: string; customTitle?: string; favicon?: string; testId: string; iconSize?: number; /** Say where it goes after its name (a Favorite in a list). */ meta?: boolean; onOpen: () => void; onMenu?: (e: MenuAnchor) => void }) {
  // A name the person chose is shown as typed (the ellipsis handles length); only a site's own title is shortened.
  const name = tileName(url, title, customTitle);
  return (
    <button className="start-tile" data-testid={testId} data-fav-id={id} data-key={id} style={stagger(at)} aria-label={name} title={`${name}\n${displayUrl(url)}`} onClick={onOpen} onPointerEnter={() => preconnectSoon(url)} onContextMenu={onMenu} aria-haspopup={onMenu ? 'menu' : undefined} onKeyDown={onMenu && ((e) => {
      // Edit and Remove are in the tile's menu, so the keyboard needs a way to open it: Shift+F10, the Menu key or Ctrl+Enter.
      if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu' || (e.key === 'Enter' && e.ctrlKey)) {
        const r = e.currentTarget.getBoundingClientRect();
        onMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() });
      }
    })}>
      <span className="start-tile-plate">
        <SiteIcon url={url} favicon={favicon} title={title} size={iconSize} />
      </span>
      <span className="start-tile-name">{name}</span>
      {meta && <span className="start-tile-meta">{displayAddress(url)}</span>}
    </button>
  );
}

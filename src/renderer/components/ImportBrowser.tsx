import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { BROWSERS, browserById, importBrowser, type BrowserData, type FoundProfile, type ImportKind } from '@shared/browserImport';
import { partitionForSpace } from '@shared/profiles';
import type { AppState } from '@shared/types';
import { act, getS, setUi, toast } from '../store';
import { bridge, now } from '../platform';
import { undoable } from '../commands';
import { Sheet } from './Sheet';

const KIND_LABEL: Record<ImportKind, string> = {
  bookmarks: 'Bookmarks',
  tabs: 'Open tabs',
  history: 'History',
  passwords: 'Saved passwords',
  cookies: 'Website logins (cookies)',
  extensions: 'Extensions',
  search: 'Search engine',
};
const KIND_ORDER = Object.keys(KIND_LABEL) as ImportKind[];
const PLAIN: ImportKind[] = ['bookmarks', 'tabs', 'history', 'search'];

const offered = (p: FoundProfile): ImportKind[] => KIND_ORDER.filter((k) => (p.counts[k] ?? 0) > 0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function ImportBrowser() {
  const [found, setFound] = useState<FoundProfile[] | null>(null);
  const [hasArc, setHasArc] = useState(false);
  const [picked, setPicked] = useState(0);
  const [kinds, setKinds] = useState<Set<ImportKind>>(new Set());
  const [progress, setProgress] = useState('');
  const [note, setNote] = useState('');
  // Closing the sheet does not stop a run: its result is then told in a toast instead of the sheet.
  const open = useRef(true);
  useEffect(() => () => { open.current = false; }, []);

  const choose = (list: FoundProfile[], i: number) => {
    setPicked(i);
    setKinds(new Set(list[i] ? offered(list[i]) : []));
  };

  useEffect(() => {
    let live = true;
    void bridge.findBrowsers().then((list) => {
      if (!live) return;
      setFound(list);
      choose(list, 0);
    }).catch(() => live && setFound([]));
    void bridge.readDefaultArcFile().then((f) => live && setHasArc(!!f)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const profile = found?.[picked];
  const running = !!progress;

  const run = async () => {
    if (!profile) return;
    const b = browserById(profile.browser)!;
    const chosen = KIND_ORDER.filter((k) => kinds.has(k));
    const parts: string[] = [];
    const problems: string[] = [];
    const retry = new Set<ImportKind>();
    // What lives only in the app state can be undone. Passwords, logins and extensions are stored elsewhere, so a run that includes them is not offered Undo.
    const undoableRun = !kinds.has('passwords') && !kinds.has('cookies') && !kinds.has('extensions');
    let apply: ((d: AppState) => void) | null = null;
    try {
      setProgress('Reading…');
      const data: BrowserData = await bridge.readBrowser(profile.browser, profile.profileDir, chosen.filter((k) => PLAIN.includes(k)));
      const space = getS().spaces.find((s) => s.id === getS().activeSpaceId)!;
      const run1 = (d: AppState) => importBrowser(d, space.id, data, { now: now(), browserName: b.name, kinds: chosen });
      // An undoable run is counted on a copy first: the real change is made by `undoable`, with its Undo, once the toast is known.
      const sum = undoableRun ? run1(structuredClone(getS())) : act(run1);
      if (undoableRun) apply = (d) => void run1(d);
      if (sum.bookmarks) parts.push(plural(sum.bookmarks, 'bookmark'));
      if (sum.tabs) parts.push(plural(sum.tabs, 'tab'));
      if (sum.history) parts.push(`${sum.history} history entries`);
      if (sum.search) parts.push(`search engine ${sum.search}`);

      const want = { passwords: kinds.has('passwords'), cookies: kinds.has('cookies') };
      if (want.passwords || want.cookies) {
        setProgress('Passwords and logins: macOS may ask you to allow access…');
        const r = await bridge.importBrowserSecrets(profile.browser, profile.profileDir, want, partitionForSpace(space));
        if ('error' in r) {
          if (want.passwords) retry.add('passwords');
          if (want.cookies) retry.add('cookies');
          problems.push(r.error === 'keychain_denied' ? `Passwords and logins were skipped because ${b.name}’s key wasn’t allowed. Press Import to try just those again, and choose Allow when macOS asks.` : `Passwords and logins were skipped: ${b.name}’s key isn’t available on this Mac.`);
        } else {
          if (want.passwords) parts.push(plural(r.passwords, 'password'));
          if (want.cookies) parts.push(plural(r.cookies, 'login'));
        }
      }
      if (kinds.has('extensions')) {
        setProgress('Installing extensions…');
        const r = await bridge.importBrowserExtensions(profile.browser, profile.profileDir);
        if (r.installed) parts.push(plural(r.installed, 'extension'));
        if (r.failed) problems.push(`${plural(r.failed, 'extension')} couldn’t be installed.`);
      }
    } catch {
      problems.push('Something went wrong while importing. What was already added is kept.');
    }
    setProgress('');
    const message = problems.join(' ');
    const summary = parts.length ? `Imported from ${b.name}: ${parts.join(', ')}` : `Nothing new to import from ${b.name}`;
    // Only what did not arrive stays ticked, so pressing Import again cannot add the bookmarks and tabs twice.
    if (problems.length) setKinds(retry);
    if (message && open.current) {
      // The sheet stays open: tell the result in its note. A toast would sit on the Import button the note asks you to press.
      if (apply) act(apply);
      setNote(`${summary}. ${message}`);
      return;
    }
    if (message) toast(`${summary}. ${message}`, undefined, undefined, 10_000);
    else if (apply && parts.length) undoable(summary, apply);
    else toast(summary);
    if (!message) setUi({ panel: null });
  };

  return (
    <Sheet
      title="Import from Another Browser"
      subtitle="Brings your bookmarks, open tabs, history, saved passwords, logins, extensions and search engine into Kite. Nothing is removed from Kite or from the other browser."
      testId="import-browser"
      footer={
        <>
          {running && <span className="muted" data-testid="import-progress">{progress}</span>}
          <span className="spacer" />
          <button className="btn primary" disabled={!profile || kinds.size === 0 || running} data-testid="import-browser-run" onClick={() => void run()}>
            Import
          </button>
        </>
      }
    >
      {note && (
        <p className="notice" role="status" data-testid="import-browser-note">
          <AlertTriangle size={14} aria-hidden="true" /> {note}
        </p>
      )}
      {found && found.length === 0 && <p className="muted" data-testid="import-browser-none">Kite didn’t find another browser’s data on this computer.</p>}

      {found && found.length > 0 && (
        <section className="list-group" data-testid="import-browser-list">
          <h3 className="section-label import-found">Found on this computer</h3>
          {found.map((p, i) => (
            <label key={`${p.browser}/${p.profileDir}`} className="list-row" data-on={i === picked || undefined} data-testid="import-browser-profile">
              <span className="list-row-main">
                <input type="radio" className="checkbox" name="import-profile" checked={i === picked} disabled={running} onChange={() => choose(found, i)} />
                <span className="list-row-text">
                  <span className="list-row-title">{BROWSERS.find((b) => b.id === p.browser)!.name} · {p.profileName}</span>
                  <span className="list-row-meta">
                    {offered(p).filter((k) => k !== 'search').map((k) => `${p.counts[k]} ${KIND_LABEL[k].toLowerCase()}`).join(' · ')}
                  </span>
                </span>
              </span>
            </label>
          ))}
        </section>
      )}

      {profile && (
        <section className="list-group" data-testid="import-browser-kinds">
          <h3 className="section-label import-found">What to bring</h3>
          {offered(profile).map((k) => (
            <label key={k} className="list-row" data-testid={`import-kind-${k}`}>
              <span className="list-row-main">
                <input
                  type="checkbox"
                  className="checkbox"
                  checked={kinds.has(k)}
                  disabled={running}
                  onChange={() => setKinds((c) => { const n = new Set(c); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
                />
                <span className="list-row-text">
                  <span className="list-row-title">{KIND_LABEL[k]}{k === 'search' ? '' : ` (${profile.counts[k]})`}</span>
                </span>
              </span>
            </label>
          ))}
          {(kinds.has('passwords') || kinds.has('cookies')) && <p className="muted import-skipped">macOS will ask whether “security” can use the other browser’s Safe Storage key. Choose Allow: that is Kite opening its passwords and logins. They stay on this Mac.</p>}
        </section>
      )}

      {hasArc && (
        <section className="list-group">
          <h3 className="section-label import-found">From Arc</h3>
          <div className="list-row">
            <button className="list-row-main" data-testid="import-arc-sidebar" disabled={running} onClick={() => setUi({ panel: 'import' })}>
              <span className="list-row-text">
                <span className="list-row-title">Spaces, pinned tabs and folders</span>
                <span className="list-row-meta">Brings Arc’s sidebar in as Spaces</span>
              </span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        </section>
      )}
    </Sheet>
  );
}

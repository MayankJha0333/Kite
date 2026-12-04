// An extension's pop-up, shown the way Chrome and Brave do: a small borderless bubble under the
// icon that was clicked, sized to its content (at most 800 × 600), closed by clicking anywhere
// else, Esc, switching tabs, or clicking the same icon again.

import { BrowserWindow, screen, type Session } from 'electron';
import { BUBBLE_MAX, BUBBLE_MIN, placeBubble } from '../shared/bubble';

export interface PopupAnchor {
  /** The clicked icon, in the main window's content coordinates. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PopupDeps {
  parent(): BrowserWindow | null;
  session(): Session;
  quiet(): boolean;
  /** A web link clicked inside the pop-up opens as a tab. */
  openUrl(url: string): void;
}

/**
 * The page's natural size, the way Chrome sizes a pop-up: as wide as its content wants to be, and as
 * tall as it is at that width (laid out in a full-size pop-up, so pages sized to the window get room).
 * Content hidden inside the page's own scroll areas counts too, so a pop-up whose screen scrolls
 * inside a box (Bitwarden) gets the height it needs. The page's own style is put back straight after.
 */
const MEASURE = `(() => {
  const html = document.documentElement;
  if (!html || !document.body) return null;
  const before = html.getAttribute('style');
  html.style.width = 'max-content';
  html.style.height = 'max-content';
  const width = Math.ceil(html.getBoundingClientRect().width);
  let height = Math.ceil(Math.max(html.scrollHeight, document.body.scrollHeight, html.getBoundingClientRect().height));
  if (before === null) html.removeAttribute('style');
  else html.setAttribute('style', before);
  let hidden = 0;
  const all = document.body.getElementsByTagName('*');
  for (let i = 0; i < all.length && i < 3000; i++) {
    const el = all[i];
    if (el.scrollHeight - el.clientHeight < 2) continue;
    const y = getComputedStyle(el).overflowY;
    if (y === 'auto' || y === 'scroll') hidden = Math.max(hidden, el.scrollHeight - el.clientHeight);
  }
  return { width, height: height + hidden };
})()`;
/** A bubble closed by losing focus this recently, then toggled, was closed by that same click. */
const CLICK_AWAY_MS = 350;

export function createExtensionPopups(deps: PopupDeps) {
  let open: { id: string; win: BrowserWindow } | null = null;
  /** The last bubble closed by clicking away, and when. */
  let clickedAway: { id: string; at: number } | null = null;

  function close() {
    const current = open;
    open = null;
    if (current && !current.win.isDestroyed()) current.win.destroy();
  }

  /**
   * Opens extension `id`'s pop-up page `url` under the icon, or closes it when it is already open
   * (a second click on the same icon). Returns whether a pop-up is showing afterwards.
   */
  function toggle(id: string, url: string, engineId: string, anchor: PopupAnchor): boolean {
    // A second click on the icon first takes the focus from the bubble (which closes it), then
    // arrives here: that click meant "close", as in Chrome.
    const justClosed = !open && clickedAway?.id === id && Date.now() - clickedAway.at < CLICK_AWAY_MS;
    clickedAway = null;
    const same = open?.id === id || justClosed;
    close();
    const parent = deps.parent();
    if (same || !parent || parent.isDestroyed()) return false;

    const content = parent.getContentBounds();
    const icon = { x: Math.round(content.x + anchor.x), y: Math.round(content.y + anchor.y), width: Math.round(anchor.w), height: Math.round(anchor.h) };
    const area = screen.getDisplayMatching(icon).workArea;
    const align = icon.x + icon.width / 2 > content.x + content.width / 2 ? 'right' : 'left';
    const win = new BrowserWindow({
      parent,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      show: false,
      roundedCorners: true,
      hasShadow: true,
      backgroundColor: '#ffffff',
      // Laid out full-width but short while hidden: a page that fills the window then shows its real
      // height, and a page that scrolls inside a box shows how much is hidden there.
      ...placeBubble(icon, { width: BUBBLE_MAX.width, height: BUBBLE_MIN.height }, area, align),
      webPreferences: { session: deps.session(), sandbox: true, contextIsolation: true, nodeIntegration: false, enablePreferredSizeMode: true },
    });
    open = { id, win };

    let shown = false;
    const fit = (size: { width: number; height: number }) => {
      if (win.isDestroyed()) return;
      win.setBounds(placeBubble(icon, size, area, align));
      if (shown) return;
      shown = true;
      if (deps.quiet()) win.showInactive();
      else win.show();
    };
    // Electron reports the page's own size as it changes (as Chrome sizes a pop-up)...
    let reported = false;
    win.webContents.on('preferred-size-changed', (_e, size) => {
      reported = true;
      fit(size);
    });
    // ...but not always (some environments switch that off), so the page is also measured while it
    // settles. A page that can't be measured still shows, at a sensible size.
    win.webContents.once('did-finish-load', () => {
      for (const ms of [50, 250, 600, 1200, 2000, 3000, 4500, 6500, 9000]) {
        setTimeout(() => {
          if (reported || win.isDestroyed()) return;
          void win.webContents
            .executeJavaScript(MEASURE)
            .then((size: { width: number; height: number } | null) => !reported && fit(size && size.width > 0 && size.height > 0 ? size : { width: 320, height: 200 }))
            .catch(() => !shown && fit({ width: 320, height: 200 }));
        }, ms);
      }
    });

    // Closed by clicking anywhere else (the bubble loses focus) or by Esc.
    win.on('blur', () => {
      if (open?.win !== win) return;
      clickedAway = { id, at: Date.now() };
      close();
    });
    win.webContents.on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        e.preventDefault();
        close();
      }
    });
    win.on('closed', () => open?.win === win && (open = null));

    // It stays on the extension's own pages; web links open as tabs (and the bubble closes, like Chrome's).
    const own = (to: string) => to.startsWith(`chrome-extension://${engineId}/`);
    win.webContents.on('will-navigate', (e, to) => {
      if (own(to)) return;
      e.preventDefault();
      if (/^https?:/i.test(to)) {
        deps.openUrl(to);
        close();
      }
    });
    win.webContents.setWindowOpenHandler(({ url: to }) => {
      if (/^https?:/i.test(to)) {
        deps.openUrl(to);
        close();
      }
      return { action: 'deny' };
    });
    void win.loadURL(url);
    return true;
  }

  return {
    toggle,
    close,
    /** Which extension's pop-up is showing, if any. */
    showing: () => (open && !open.win.isDestroyed() ? open.id : null),
    /** Closes the bubble when its extension was turned off or removed. */
    closeUnless: (stillOn: (id: string) => boolean) => open && !stillOn(open.id) && close(),
  };
}

export type ExtensionPopups = ReturnType<typeof createExtensionPopups>;

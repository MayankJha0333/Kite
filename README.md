<p align="center">
  <img src="build/icon.png" width="112" alt="Kite icon" />
</p>

<h1 align="center">Kite</h1>

<p align="center">
  A calm, sidebar-first web browser for macOS.<br />
  No account, no tracking. Kite only contacts the sites you visit, plus the update check<br />
  (GitHub releases) and the ad-blocker filter lists. The weather widget, site logos, extensions<br />
  and search suggestions (off by default) connect only when you use them.
</p>

<p align="center">
  <a href="https://kite-browser.vercel.app"><b>Website</b></a> ·
  <a href="https://github.com/MayankJha0333/Kite/releases/latest"><b>Download</b></a> ·
  <a href="#whats-in-it">Features</a> ·
  <a href="#run-it">Build from source</a>
</p>

<p align="center">
  <a href="https://www.producthunt.com/posts/kite-20?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-kite-20" target="_blank"><img src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=kite-20&theme=light" alt="Kite on Product Hunt" width="250" height="54" /></a>
</p>

<p align="center">
  <img src="docs/images/hero.jpg" width="820" alt="Kite with sidebar tabs, Favorites and a Wikipedia page open" />
</p>

Kite is built with Electron, React and TypeScript from the behaviour notes in
[RESEARCH.md](RESEARCH.md). It is written from scratch: no code, name, logo or icons
from Arc.

## Download

| Mac | File |
|---|---|
| Apple Silicon (M1 and later) | [Kite-mac-arm64.dmg](https://github.com/MayankJha0333/Kite/releases/latest/download/Kite-mac-arm64.dmg) |
| Intel | [Kite-mac-x64.dmg](https://github.com/MayankJha0333/Kite/releases/latest/download/Kite-mac-x64.dmg) |

### Opening Kite for the first time

Kite is signed with its own certificate, not an Apple Developer ID, so Apple can't check it and macOS
holds it back until you say it's fine. That is expected, and it takes about a minute. These
steps are for macOS 15 (Sequoia) and later:

1. Open the `.dmg` and drag **Kite** into **Applications**. Then eject the disk image.
2. Open Kite from **Applications**, not from the disk image. macOS says **“Kite” Not Opened**.
   Click **Done**. Don't click **Move to Trash**.
3. Open **System Settings → Privacy & Security** and scroll down to **Security**. Next to
   “Kite” was blocked to protect your Mac, click **Open Anyway**. The button stays for about
   an hour after step 2. If it's gone, repeat step 2.
4. Enter your Mac password, or use Touch ID.
5. A last alert asks **Open “Kite”?** Click **Open Anyway** once more. Kite opens, and macOS
   won't ask again for this version.

You only do this for the first install. After that Kite updates itself (see below). A copy you install by hand from a new download is checked again.

Kite checks GitHub's list of releases once a day and tells you when a newer version is out
(Settings → General → Updates, or Kite → Check for Updates…); nothing about you or your
browsing is sent. Kite downloads the new version in the background (through
update.electronjs.org), and when it is ready a note at the bottom of the sidebar says so:
click it to restart into the new version, or ignore it and it installs the next time you
quit Kite. If that doesn't work, the note offers the installer instead and tells you what to do:
quit Kite, open the file, and drag Kite to Applications, choosing **Replace**. Builds from
before this one can't update themselves; install the next version by hand once.
All versions are on the [releases page](https://github.com/MayankJha0333/Kite/releases).

## Screenshots

| | |
|---|---|
| ![Sidebar tabs with a page open](docs/images/browsing.jpg) **Sidebar tabs.** Tabs, Favorites and folders in a list you can read. | ![The command bar filling in github.com as you type](docs/images/command-bar.jpg) **Command bar.** ⌘T searches tabs, notes, history and actions, and fills in addresses as you type. |
| ![Two pages side by side](docs/images/split-view.jpg) **Split View.** Two to four pages side by side or stacked. | ![The Customize panel with the Looks grid](docs/images/customize.jpg) **Customize.** One panel for a Space's Look, the home page, widgets and the window. |

<p align="center">
  <img src="docs/images/home-favorites.jpg" width="820" alt="Kite's home page with a search box and Favorites" /><br />
  <b>Home page.</b> Search, Favorites and widgets on every new tab.
</p>

---

## Run it

You need **Node.js 22.12 or newer** (`node -v`).

```bash
npm install        # once (Electron itself downloads the first time you run Kite)
npm run dev        # run with live reload while you change code
npm start          # build and run the real app
npm run dist       # make Kite.dmg + Kite.zip in release/ (Apple Silicon and Intel)
npm run dist:linux # AppImage + .deb (x64 and arm64)
npm run dist:win   # Windows installer (x64 and arm64); best built on Windows
```

**Make Kite your default browser:** Settings → Links & Boosts → Link Routing →
“Make Kite the default browser”.

**Bring your Arc setup across:** Settings → Your Data → Import from Arc (or ⌘T → “import”).
Kite finds `~/Library/Application Support/Arc/StorableSidebar.json` by itself and shows
a preview before adding anything. It only reads that one file — never passwords,
cookies or history.

---

## What's in it

| Feature | What you get |
|---|---|
| **First run** | A new profile opens on three short steps beside the real sidebar: what stays on your Mac, what Favorites, Pinned and Today are (tick a few starter Favorites), ⌘T, then light/dark and a look. Coming from Arc? One link brings your Spaces and pinned tabs across |
| **Sidebar tabs** | Vertical tabs, newest on top. Close + Undo, ⌘⇧T reopen, rename, duplicate, middle-click close, ⌘1…⌘9, ⌃Tab, resizable or hidden sidebar (slides out from the edge) |
| **Home page** | Every new tab: a greeting, a big search box with a search-engine chip, your Favorites as site tiles (add, edit, remove right there), frequently visited sites if you turn them on, and widgets on the page's column grid — Clock, Weather, Note, To-do, Calendar, Focus timer. Drag widgets by their title, resize them from their menu, and pick the Space's background from Customize. Everything is saved with your data; only the Weather widget uses the network (the place name you type goes to open-meteo.com, nothing else) |
| **Favorites** | Icon grid at the top, each Space has its own |
| **Pinned tabs** | Remember their home page; “back to pinned page”; closing keeps them and resets them; Reset All Tabs in This Space; Collapse / Expand Pinned Section keeps only the open one in view |
| **Folders** | Nested, drag and drop, collapse/expand all, ungroup; deleting moves contents to the Archive (with Undo) |
| **Auto-archive** | Unused Today tabs move to the Archive after 1h…30 days (default 12h) or never; per-Space override; pinned and Favorites never touched |
| **Archive** | Grouped by day, search, restore (notes keep their text), delete, clear |
| **Site icons** | Every place that names a site shows its real icon: pages report theirs, history remembers it, and a site you have not opened yet is asked once for the icon it declares on its home page before falling back to a letter |
| **History** | ⌘⇧H: every page you visited, grouped by day; search, reopen (⌘-click for the background), forget one, clear the last hour / today / week / all (with Undo) |
| **Pages** | Find in page with match counts (⌘F), zoom with a level badge in the address bar (⌘+ / ⌘− / ⌘0), print (⌘P), Save Page As… (⌘⇧S), View Page Source, Capture (⌘⇧2) and Capture Full Page (⌘⇧1) to Downloads and the clipboard, Clear Cookies / Cache and Refresh, developer tools for a page; a page whose process dies says so and offers Try again |
| **Spaces** | Name, emoji and a Look. A Look is a colour field with up to 3 dots you drag, Vivid, light/dark/auto, Intensity and Grain, or one of 28 ready-made Looks in one grid, or a picture: one of 11 built-in ones, or one of your own (uploaded, kept on this computer). Edit it in Customize (Look section) or via Edit Space › Look…. The background paints the window frame, frosts the sidebar and fills the home page; all live on the window. Kite starts on "Calm Air": a quiet sea-glass shell by day and night-chart slate after dark, following the system's light or dark, with one magenta accent; ⌃1…⌃9, ⌘⌥←/→, two-finger swipe; drop tabs on a Space icon to move them |
| **Command bar** | ⌘T: fuzzy search over open tabs (switch instead of duplicating), notes, history, 40 actions and Spaces; Address autocomplete fills in the rest of a site from your history, open tabs and Favorites as you type (Tab or → accepts it); Google search by default (DuckDuckGo, Bing, Brave, Kagi or your own in Settings); the connection to the address you're typing opens before you press Enter. **Search suggestions** (Settings → General → Search) are off by default: when on, what you type is sent to your search engine, without your sign-in |
| **Split View** | 2–4 pages side by side or stacked, resizable; ⌘⇧=, drag a tab onto the page, or from a link's menu |
| **Peek** | Links from pinned tabs to other sites (and shift-click) open in a floating preview; Open / Split / Esc |
| **Little window** | Small quick window (⌘⌥N, works even when Kite is in the background); “Open in Kite” moves the page into a Space |
| **Boosts** | Per-site CSS, font, zap (click to hide anything), optional script; live while you type; import/export |
| **Link routing** | Rules for links from other apps: site → Space or little window; try-a-link preview |
| **Video pop-out** | Switch tabs or apps while a video plays and it floats in a window you can drag and resize anywhere — on top of every app, even full-screen ones; come back and it returns to the page. Its controls: Back to Tab top-left, the site in the middle, Minimize and Close top-right, play/pause, ±15 s and a seek slider you can drag back; drag the video to move it, drag an edge or corner to resize. Minimize turns it into a mini player (sound keeps playing) with its own slider. Speaker icon on playing tabs (click to mute); ⌘⇧P by hand; switches in Settings |
| **Notes** | Rich text in the sidebar: headings, lists, to-dos, quotes, code, links; Markdown export |
| **Customize** | The sliders button at the bottom of the sidebar (or the home page's Customize button) opens one docked panel: **Look** (This Space), **Home page** (greeting, frequent sites, hints, Favorites), **Widgets** and **Window** (All Spaces: sidebar side, density, corners, page margin, motion feel). The page sits edge to edge by default; Margin: Edge / Floating / Airy. Settings has the rest (text size, sidebar width, favorites per row, reduce motion, every shortcut re-recordable) |
| **Shields** | Ad and tracker blocking (EasyList, EasyPrivacy and more, downloaded and built off the main thread), cookie notices hidden by default, annoyance lists, your own rules and lists, per-site exceptions, tracking-parameter removal, referrer and search-query hiding, WebRTC leak protection, Brave-style fingerprinting protection, cross-site cookie blocking, tracking-redirect and AMP skipping, Global Privacy Control |
| **Downloads** | Up to 16 connections per file (IDM-style, 8 by default) with per-part progress, pause/resume that survives quitting, Retry, Add link, cancel, open and reveal; images saved converted; videos (plain files and unprotected HLS streams) saved in the quality you pick; programs always ask first |
| **Extensions** | Chrome extensions from the Web Store, a .crx/.zip or an unpacked folder; what each one can do is shown before it's added; on/off, remove, toolbar buttons with badges and pop-ups, options pages, side panels, keyboard shortcuts you can change, an extension's new-tab page, and its keyword in the command bar. Extensions see the sidebar as Chrome's tab strip (folders as tab groups), Favorites and Pinned tabs as bookmarks, and Kite's own history and downloads |
| **Site controls** | The address bar's site popover: connection security, what Shields blocked (by host), remembered permissions, erase this site's cookies and data |
| **Your data** | One JSON file, saved safely (flushed, atomic, last-save backup + 7 daily copies); back up / restore; crashes and unexpected errors go to `kite-errors.log` in the data folder (Help → Show Error Log) |

**Left out on purpose:** accounts and sync, AI features, Easels, Live Folders,
passwords and autofill (not supported yet; use your system's password manager), private
windows (use a Space with separate logins). Kite's own requests are the daily update check
(GitHub releases, can be switched off) and the ad-blocker filter lists. See [LAUNCH.md](LAUNCH.md) for the full list of known limitations.

### Privacy and safety

- Websites run in locked-down processes with no access to Node or Kite's own functions.
- Websites must **ask** before using your camera, mic, location or notifications.
- Links that try to open other apps ask first (mail, phone and meeting links open directly).
- Kite's own helpers run hidden from websites, so pages can't fake them.

---

## Keyboard shortcuts (defaults — change any in Settings → Keyboard)

| Keys | Action | Keys | Action |
|---|---|---|---|
| ⌘T | Command bar / new tab | ⌘L | Edit address |
| ⌘W | Close tab | ⌘⇧T | Reopen closed tab |
| ⌘D | Pin / unpin | ⌘S | Show / hide sidebar |
| ⌘⇧O | New note | ⌘⌥F | New folder |
| ⌘⇧= | Add to split view | ⌘⇧C | Copy URL |
| ⌘⌥N | Little window | ⌘⌥B | Boost this site |
| ⌘Y | Archive | ⌘, | Settings |
| ⌘1…⌘9 | Go to tab | ⌃1…⌃9 | Go to Space |
| ⌘⌥→ / ← | Next / previous Space | ⌘F | Find in page |
| ⌘⇧P | Pop out / bring back video | ⌘⇧H | History |
| ⌘+ / ⌘− / ⌘0 | Zoom in / out / actual size | ⌘P | Print |
| ⌘⇧S | Save page as… | ⌘⇧J | Downloads |
| ⌘⇧R | Force refresh (ignore cache) | | |

Every shortcut also appears in the menu bar beside its command.

---

## Tests

**One command, on macOS, Linux or Windows:**

```bash
npm run test:report         # everything this computer can check (≈5 min)
npm run test:report:quick   # same, without the slower UI tests (≈1 min)
```

It writes `test-report/`:

| File | What's in it |
|---|---|
| `report.html` | Open in a browser: ✅/❌ per feature, every failure with its reason, screenshots |
| `summary.md` | The same, as short text |
| `results.json` | Everything, for tools |
| `logs/` | Full output of each step, and Kite's own debug log |

What runs:

| Check | Where |
|---|---|
| Type check, 522 logic tests | every system |
| 372 UI tests (simulated pages), including a layout sweep that fails on overlapping or clipped text | every system |
| 53 tests in the real app (Electron 45), incl. security attacks and a real playing video | every system |
| Floating video on the real desktop: switches to another app for real, checks the window is a panel over full-screen apps, ignores the mouse, Kite's controls cover it, play/pause, drag and resize (no crash), mini player, show video, back, close, crash reports | **macOS only** — don't touch the mouse for about a minute |

On macOS, allow **Screen Recording** for your terminal (System Settings → Privacy & Security) to get screenshots of the floating video in the report.

### CI/CD on GitHub (`.github/workflows/ci.yml`)

| When | What happens |
|---|---|
| Push to `main`, or a pull request into `main` | `npm run test:report` on **macOS, Linux and Windows**; each report is kept with the run and its summary shows on the run page |
| All three pass on `main` | **Kite.dmg + Kite.zip** (Apple Silicon and Intel, self-signed) are built and kept with the run |
| Push a version tag, e.g. `git tag v0.2.0 && git push --tags` | Same, plus a **GitHub Release** with the app attached |

To stop anything untested reaching `main`: GitHub → Settings → Branches → add a rule for `main` →
*Require status checks to pass* → pick **Test · macOS**, **Test · Linux** and **Test · Windows**.

The UI tests run the app in a normal browser with simulated web pages that execute
the **same** injected scripts as the real app (link catcher, Boosts, zap picker).

If the Electron tests fail at once with *Process failed to launch*, your terminal has
`ELECTRON_RUN_AS_NODE=1` set (VS Code's integrated terminal does this): run them with
`env -u ELECTRON_RUN_AS_NODE npm run test:electron`.

---

## How it's built

```
src/
  shared/     pure logic, no UI — the state model and every action (fully unit-tested)
    types.ts  ops.ts  tree.ts  folders.ts  spaces.ts  split.ts  archive.ts
    commandbar.ts  links.ts  boosts.ts  zap.ts  routing.ts  notes.ts  pip.ts
    arcImport.ts  settings.ts  persistence.ts  shortcuts.ts  url.ts
  main/       Electron main process — windows, saving, permissions, page security
  renderer/   React UI — sidebar, page area, panels, little window
tests/
  unit/  e2e/  electron/  fixtures/   (sample Arc files)
scripts/    build, dev, icon, screenshot helpers
site/       the landing page (static HTML, deployed to https://kite-browser.vercel.app)
docs/images README screenshots
```

State is one plain JSON object. Every change is a small function in `src/shared/`
applied with Immer, then saved automatically.

Made by Mayank Jha.

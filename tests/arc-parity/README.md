# Arc parity harness (branch `arc-exact`, local experiment)

Measures how close Kite looks to Arc, state by state. The spec is `reference/*.png`: real Arc screenshots
(1280x800 pt window at 2x = 2560x1600 px, Little Arc 490x329 pt). Never edit them.

## Run

```
npm run build
env -u ELECTRON_RUN_AS_NODE node tests/arc-parity/run.mjs
```

Options: `--only 11-page,20-peek` (states to run), `--out DIR` (default `tests/arc-parity/out/`, git-ignored),
`--scoreboard FILE`, `--tol 6` (dE threshold). Needs `swiftc` (builds `tools/pixdiff.swift` into `.build/` on first run).

It is quiet: Kite starts with `KITE_TEST_QUIET=1` (windows appear without taking focus), on a throwaway profile,
and every capture is Playwright `page.screenshot()`. It opens no other app and moves no real pointer or key focus.

## What it does

1. Serves example.com, www.iana.org and arc.net from `fixtures/` on a local port; Chromium maps those hostnames to
   it (`--host-resolver-rules`), so pages are identical and offline.
2. Seeds the profile (`tools/seed.ts`): hand-written Arc data (Space 1, folder Arc Basics with its five tabs and the
   Keeping Tabs | Arc split, Today: Example Domain, Settings - Search engine) through Kite's own `importArc`, dark theme.
   No personal data. Auto-archive is off so the frozen clock cannot archive a tab.
3. Sets the window to 1280x800 pt (Retina, so 2560x1600 px) and captures each state in `out/kite/<state>.png`.
4. `pixdiff` compares each capture to `reference/<state>.png`, overall and per region in `regions.json`.

## Reading the numbers

- **% differing**: share of pixels in the region whose colour differs by more than the tolerance (CIE76 dE > 6;
  about "visibly different"). 0.0 = identical, 100 = every pixel off.
- **mean dE**: average colour distance over the region. About 1 is invisible, 2-3 is noticeable side by side,
  10+ is a different colour. It also grows with misplaced text, so read it with % differing.
- Both are pixel-exact: a one-pixel shift of text counts as different. A region only reaches ~0 when position,
  size and colour all match. Use the side-by-side to see why.
- Output per state in `out/diff/`: `<state>.side.png` (Arc | Kite | heatmap, half size) and `<state>.heat.png`
  (full size, Kite dimmed, red = dE up to 30). `out/results.json` has the raw numbers.
- Run-to-run noise is under 1 point (hover/animation timing).

## Regions

`regions.json`: rectangles in points `[x, y, w, h]`, window origin top-left, measured by eye from the reference
shots (pt = reference px / 2). `extends` pulls in another entry. To add a region, add a rectangle; no code changes.

## Known gaps in the setup (not Kite's fault, but they move the numbers)

- Theme colours of the Space are sampled from the reference by eye (`tools/seed.ts`); Arc's real theme is not readable.
- Arc rendered example.com dark (it forces a dark page in a dark Space); Kite's page follows the OS, so on a light
  OS the page is light. That alone makes `pageCard` ~100% in every state until Kite does the same.
- Site favicons and Arc-specific items (Favorites hint card, "New Arc Version Available") are not seeded.
- 10-newwin (new-tab command bar with no Example Domain tab) and the Arc-only suggestion list contents in 17/18/23
  are not reproduced.

---
name: Kite
description: A calm, sidebar-first Mac browser drawn on a chart of still air.
colors:
  sea-glass-shell: "#e9f0ee"
  night-chart-shell: "#141c22"
  paper-card: "#ffffff"
  night-card: "#1b242b"
  chart-ink: "#14211f"
  night-ink: "#e6eef0"
  chart-magenta: "#c2187a"
  dusk-magenta: "#e27aa8"
  on-magenta-day: "#ffffff"
  on-magenta-night: "#1b0a13"
  night-surface-1: "#222c34"
  night-surface-2: "#242f38"
  night-surface-3: "#27333d"
  signal-red: "#b3261e"
  signal-red-night: "#ff8a84"
  secure-green: "#1d7a4c"
  secure-green-night: "#5fd08f"
  caution-amber: "#8f5600"
  caution-amber-night: "#f2b34a"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Figtree', system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: "32px"
  large:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Figtree', system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "24px"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Figtree', system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: "20px"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Figtree', system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "16px"
  small:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Figtree', system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "15px"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Figtree', system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: "14px"
  mono:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
rounded:
  xs: "5px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  full: "999px"
spacing:
  control-xs: "20px"
  control-sm: "24px"
  control-md: "28px"
  control-lg: "32px"
  control-xl: "44px"
  row-compact: "28px"
  row-regular: "32px"
  row-roomy: "36px"
components:
  button:
    textColor: "{colors.chart-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: "0 12px"
  button-primary:
    backgroundColor: "{colors.chart-magenta}"
    textColor: "{colors.on-magenta-day}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: "0 12px"
  button-primary-night:
    backgroundColor: "{colors.dusk-magenta}"
    textColor: "{colors.on-magenta-night}"
  input:
    textColor: "{colors.chart-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: "0 8px"
  search-field:
    rounded: "{rounded.md}"
    height: "{spacing.control-lg}"
  sidebar-row:
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "{spacing.row-regular}"
    padding: "0 8px"
  menu:
    backgroundColor: "{colors.paper-card}"
    rounded: "{rounded.lg}"
    padding: "5px"
  menu-item:
    typography: "{typography.body}"
    rounded: "{rounded.xs}"
    height: "{spacing.control-sm}"
  sheet:
    backgroundColor: "{colors.paper-card}"
    rounded: "{rounded.xl}"
  command-bar:
    backgroundColor: "{colors.paper-card}"
    rounded: "{rounded.xl}"
    width: "640px"
---

# Design System: Kite

## Overview

**Creative North Star: "Calm Air"**

Kite is drawn like a weather chart on a still day. The window frame is one flat sheet of
tinted chart paper (sea-glass by day, night-chart slate after dark, following the system),
the web page lies on it like a sheet on a chart table, and the contour lines of a calm
pressure field sit quietly behind the start page, the first run and large empty states. The
page is the loud part; the chrome is quiet, exact and matte.

The world lends four things and only these: a tinted palette, San Francisco at Mac sizes,
compact density, and one signature move — the string, a 2px chart-magenta line that appears
only while something is in flight (a page loading, a download, the first-run steps). Layout,
navigation and controls stay standard macOS: a person who uses Finder and Safari should know
where everything is before they notice the world.

The default look is the dark Kite look: a lavender-tinted gradient shell (`DEFAULT_THEME` in
`src/shared/spaceTheme.ts`, #252536 to #332437, accent #7075f8, a little grain). Sea-glass and
night-chart, below, are the Calm Air palette that a Space can still pick, in either mode.

Rejected by decision: the grey window with one blue accent, and the pastel gradient sidebar.
Glass and blur are not part of the world; surfaces are paper.

**Key Characteristics:**
- One flat tinted shell per mode; a page card on a hairline and a soft shadow.
- Four ink strengths, three weights, 13px regular body text.
- Magenta only for focus, the primary action, things switched on, links, and the string.
- Every change of state is drawn as a movement, and none of them makes you wait: typing and
  clicking work from the first frame, and what a key starts is over in 150ms.
- Panels and pages settle without bounce; only small things (a knob, a tile, a button let go) spring.

## Colors

A restrained palette: neutrals tinted from the shell's hue, one accent, three state colors.

### Primary
- **Chart Magenta** (#c2187a, day) / **Dusk Magenta** (#e27aa8, night): the one accent. Focus
  ring, the primary button of a surface, switches/sliders/checkboxes that are on, links, and
  the string. Text on it is white by day and #1b0a13 at night (both ≥ 5.6:1). Each Space may
  bring its own accent; theme.ts fits its lightness until it reads ≥ 4.5:1 on the shell.

### Neutral
- **Sea-glass Shell** (#e9f0ee) / **Night-chart Shell** (#141c22): window frame and sidebar,
  one flat tint (a Space's first color, mixed in by Intensity).
- **Paper Card** (#ffffff) / **Night Card** (#1b242b): the page card and, by day, every raised
  surface. At night raised surfaces get lighter instead: #222c34, #242f38, #27333d.
- **Chart Ink** (#14211f) / **Night Ink** (#e6eef0): primary text. Secondary and tertiary text
  are the same ink at lower strength (computed per Space so they stay ≥ 4.5:1 on shell and
  card); the fourth strength is decoration only (chevrons, contour lines, disabled).
- **Hairline**: ink at 10% (day) / 12% (night). **Fills**: hover 6%, press 9–10%, selected 12%,
  field 5–7% of the ink — so every fill carries the shell's hue.

### State colors
- **Signal Red** (#b3261e / #ff8a84): destructive text and icons; never a red field.
- **Secure Green** (#1d7a4c / #5fd08f): "connection is secure", things done or blocked.
- **Caution Amber** (#8f5600 / #f2b34a): warnings.

### Named Rules
**The Five Jobs Rule.** The accent does exactly five jobs: focus, primary action, on-state,
link, string. Never on icons, folder glyphs, selection or hover fills, section labels or borders.

**The Tinted Ink Rule.** No neutral grey anywhere: every grey is the shell's ink at a strength.

## Typography

**Body Font:** San Francisco through `-apple-system` (Figtree on Windows and Linux).
**Label/Mono Font:** ui-monospace only for code, View Source, error codes and key caps.

**Character:** one family carrying everything at Mac sizes; hierarchy comes from size and
weight steps, never from letter-spacing or uppercase.

### Hierarchy
- **Display** (600, 28/32): the start-page greeting and the first-run headline.
- **Large** (600, 20/24): page titles — Settings, History, Archive.
- **Title** (600, 15/20): sheet and popover titles, Settings group titles.
- **Body** (400, 13/16): everything by default — rows, menus, buttons (500), inputs.
- **Small** (400, 12/15): secondary lines, descriptions, a URL under a title.
- **Label** (600, 11/14): section labels in sentence case; captions, counts, shortcut hints at 400.

All sizes multiply by the user's text-size setting. Numbers that change use tabular figures.
Notes are the one reading surface: about 15/24 on a ~68-character measure.

### Named Rules
**The Three Weights Rule.** 400 for reading, 500 for what you can press or what is selected,
600 for titles. No 550, 650, 700 or 800.

## Layout

A sidebar (default 240px, resizable, left or right) beside a page card inset by the page
margin (Edge to edge 0, Floating 8px, Airy 14px). Sidebar rows are 28/32/36px for Compact,
Regular, Roomy, with 8px inline padding, a 16px favicon and an 8px gap; folders indent 16px.
The start page and Settings use one centered column (640px and ~660px). Widgets snap to a
3-column grid on the start page (2 or 1 when narrow) and never overlap. Sheets anchor at 12vh
in three widths: 440, 560, 720. Windows work from 720px wide; Settings keeps labelled tabs to
about 760px. More space above a heading than below it.

## Elevation & Depth

Paper on a chart table: a hybrid of tonal layering and soft shadows. Every elevation token
carries its own 0.5px hairline ring, so an elevated thing never also gets a border. At night,
height also reads as a lighter surface and a faint inner top highlight.

### Shadow Vocabulary
- **Raised** (`--elev-1`): the selected segment, widgets, the start-page search field.
- **Floating** (`--elev-2`): menus, popovers, toasts, the page card.
- **Lifted** (`--elev-3`): sheets, the command bar, Peek.

### Named Rules
**The Matte Rule.** No backdrop blur. The single exception is the sidebar over a Space
picture, where frosting is needed for legibility.

## Shapes

Gently rounded and concentric: 5px (items inside menus, key caps), 6px (buttons, fields,
segmented controls), 8px (rows, list rows, tiles, search fields), 12px (menus, popovers,
widgets, toasts), 16px (sheets, command bar, Peek). An inner radius is the outer radius minus
its padding, never below 5px. Fully round only for switches, Space dots, count badges and the
string's ends. The page card's radius is the user's Corners setting.

## Components

### Buttons
- **Shape:** gently rounded (6px), 28px tall, 13px medium, 12px side padding.
- **Default:** a neutral well (field fill + hairline). **Primary:** the accent with its own text
  color; one per surface, on the right. **Ghost:** no fill until hover. **Danger:** red text on
  neutral. **Small:** 24px, 12px text.
- **States:** the hover fill fades in over 80ms and out over 150ms; press adds the press fill and
  sinks to 0.97 (icon buttons 0.92), letting go on a spring; focus is the 2px accent outline,
  offset 2px, keyboard only.

### Inputs / Fields
- **Style:** 28px, 6px radius, field fill, hairline; placeholder at the third ink.
- **Search field:** 32px, 8px radius, leading 14px magnifier; the focus ring sits on the container.
- **Focus:** the accent outline; the border never changes color. **Error:** `aria-invalid` shows
  red text below, not a red field.

### Choice controls
- **Segmented:** 28px track, 6px radius; the chosen segment is a raised paper pill (night: ink at 17%).
- **Switch:** 36×22, 18px knob, on = accent; the knob travels on a spring and stretches while
  held. **Slider:** 4px track, 16px knob (a little larger while dragged), filled part accent.
- **Disclosure:** a drawn chevron that turns when open; labels say what opens
  ("More layout options").

### Sidebar rows
- 32px regular, 8px radius, title at 400; the selected row is 500 on the selected fill; fills
  fade (80ms in, 150ms out); a row sinks very slightly on press (scale 0.992) and lets go on
  a firm spring (`rowPress` in `src/shared/designTokens.ts`). Trailing actions (close, more) fade the
  title's end instead of re-truncating it. A new row drops into its gap with a small bounce
  and one soft light sweeping across it; a closed one slides off toward the sidebar's edge
  and the rest spring shut behind it. A loading row shows a 10px
  ring with an arc travelling round it (the string, curled up) and its icon pops in when the
  page arrives. Icons too dark or too light for the shell sit on a small neutral plate.
- Resting on a tab for 450ms shows a preview card beside the sidebar (picture, title, site);
  it follows the pointer from row to row and never takes a click.

### Menus
- 12px radius, 5px padding, 24px items at 5px radius, 13px regular; shortcut hints 12px at the
  third ink; 1px separators with 5px margin. They grow from the corner nearest the pointer
  (from 92%, about 120ms) and take keys from the first frame; item hover is instant, so the
  highlight tracks the pointer exactly. Long menus end in one "More" submenu.

### Command bar
- Arc's measured geometry: 766px wide, 12px radius, lifted; a 62.5px input row with 18px text
  and a magnifier; 46px result rows (13px, 500) at 6px radius, five before the list scrolls. The
  selected row takes the Space's accent (white text in the Kite look), not a neutral fill. Open
  tabs rank first; the tab you are on is never listed. It pops in from 96% in 150ms over a
  faint dim and takes typing from the first frame; one highlight slides between results; the
  results rise in turn only as the bar opens, never while you type. Above sheets.

### The string (signature)
- A 2px rounded line in the accent. Indeterminate while a page loads (a segment travelling left
  to right, linear 1.1s), shown only after 150ms, finishing taut and fading in 140ms;
  determinate for downloads, the focus timer and the first-run steps (`--p` 0…1). Under Reduce
  Motion it stands still.

### The contour field (signature)
- Generated isobars (`scripts/backgrounds/contour.mjs`), drawn as a mask in the fourth ink at
  ~10%, thinning around the content column; on the start page, first run, error pages and large
  empty states only. On the home page it pans a few pixels, too slowly to watch, under three
  soft lights in the Space's colors that drift on 41–67s loops and lean toward the pointer
  (Settings → Living background). It never sits behind dense text.

## Motion

Kite moves all the time and never makes you wait. Tabs are cards in a stack: a new one is
dealt on from below while the page you leave sinks back, a closed one drops away and the one
beneath comes forward, switching brings a page in from the side of the list it lies on, Back
and Forward push sideways like pages of a book, and a loading page is lit round its rim.
These page movements run 150 to 280ms and never hold input. The command
bar, menus, sheets and Peek grow from where they were asked for; rows, tiles and widgets
arrive in turn when their surface opens and glide when the list around them changes; one
highlight slides between tabs, results and Spaces instead of a fill that jumps. At launch the
sidebar slides in and the page card rises.

- **Durations** (`--t-*`, all scaled by Settings → Speed and Feel): fast 120, key 150, pop 180,
  settle 240, move 280, exit 140, stagger 32 between items, intro 520.
- **Curves:** `--ease-out` for things that appear, `--ease-settle` and `--spring-firm` for things
  that travel, `--spring-springy` for small things that may overshoot.
- **Only** transform, opacity and clip-path move, plus `stroke-dashoffset` on small drawn marks
  (a check, the download ring).
- **Downloads** are one story: a chip with the file's type flies to the Downloads button on an
  arc, the button wears the string curled into a progress ring, and a check draws when the last
  file lands.
- **Reduce Motion** (Kite's switch or the system's): nothing travels; surfaces fade in 120–140ms;
  loops stop.

## Do's and Don'ts

### Do:
- **Do** use the tokens: `--fs-*`, `--fw-*`, `--r-*`, `--h-*`, `--fill-*`, `--surface-*`, `--elev-*`, `--z-*`, `--t-*`, `--ease-*`.
- **Do** draw every change of state as a movement, and let input through from the first frame: nothing waits for an animation to end.
- **Do** keep overlays a key starts within `--t-key` (150ms): ⌘T, menus opening, a plain tab switch. A new or closed tab, Back and Forward, and a sidebar row arriving or leaving may take up to about 300ms, because input never waits for them. What the pointer starts takes 180–280ms; an exit about two thirds of its entrance.
- **Do** use the shared movements (`arrive`, `pop-in`, `rise-in`, `drop-in`, `[data-stagger]`, `.glider`) before writing a new one.
- **Do** mark anything that loops without end `data-ambient`, so Reduce Motion stops it, and rest it when nobody is watching.
- **Do** keep text at ≥ 4.5:1 and the accent at ≥ 3:1 in every Space and mode.
- **Do** write one calm sentence for an empty state, saying what will appear and how.

### Don't:
- **Don't** put the accent on icons, selection fills or borders (The Five Jobs Rule).
- **Don't** add a second progress language: the string, and the same line curled into a tab's loading ring; no other spinners or progress bars.
- **Don't** use backdrop blur, gradient text, uppercase tracked labels, or a border under an elevation.
- **Don't** animate width, height, top, left, margin or padding, nor a shadow or blur on anything larger than an icon; never `transition: all`; never ease in; panels and pages never bounce.
- **Don't** stagger content that changes after its surface opened (results while typing, a filtered list).
- **Don't** use emoji as icons in the chrome (a Space's own emoji is the person's content).

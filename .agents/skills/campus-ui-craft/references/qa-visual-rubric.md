# Quantitative QA Visual & Layout Audit Rubric (`qa-browser`)

Every UI Exit Gate MUST execute a 3-pass live browser audit (Playwright / browser subagent) across **Desktop (`1440x900`)** and **Mobile (`390x844`)** in **both Light and Dark themes**, evaluating both functional flows and the hard DOM metrics below.

## 1. Hard Quantitative Layout Assertions (FAIL Gate if Violated)
Run a quick Playwright `page.evaluate(...)` audit on the main authenticated view at `1440x900` and `390x844`:

| Metric | Viewport | Hard Pass Threshold | What It Prevents |
| :--- | :--- | :--- | :--- |
| **`desktop_outer_gutter_px`** | `1440x900` | `>= 40px` on both left and right of main content stage | Edge-to-edge pinched desktop layout |
| **`mobile_top_chrome_height_px`** | `390x844` | `<= 76px` (header height above primary content) | Multi-row stacked button chrome eating mobile screen |
| **`mobile_bottom_dock_visible`** | `390x844` | `true` (fixed bottom glass dock, zero overlap with final content) | Missing native-feel mobile navigation |
| **`horizontal_overflow_px`** | Both | `document.documentElement.scrollWidth <= window.innerWidth` (`0px` overflow) | Horizontal scrollbars or clipped cards |
| **`clipped_focus_peeks`** | `390x844` | `0` visible sibling cards partially cut off past viewport edges | Clipped `"tems"` / `"orks"` text on mobile deck |
| **`console_and_network_errors`** | Both | `0` console errors, `0` uncaught pageerrors, `0` unexpected `4xx/5xx` | Broken APIs, missing favicons, WebGL crashes |
| **`threejs_toggle_and_fallback`** | Desktop | WebGL `<canvas>` present when 3D enabled; cleanly removed & 2D fallback shown when toggled OFF or `reducedMotion: 'reduce'` | WebGL leaks or broken accessibility fallback |

## 2. Visual Slop & Boxiness Screenshot Critique (Mandatory Human-Eye Check)
Save screenshots in the worker's own brain folder and flag each with `Screenshot: <abs path> | <caption <=10 words>`, then inspect every image for:
1. **Airy Spatial Feel**: Does the page breathe with generous margins, floating frosted glass, and warm Three.js depth — or does it still look like a rigid beige spreadsheet / OS admin box?
2. **Glass Legibility**: Are all titles, subject codes, attendance percentages, and action buttons crisp and readable (`>= 4.5:1` contrast) over frosted glass in **both** Warm Ivory Light and Deep Warm Obsidian Dark?
3. **Demo Pill Cleanliness**: Is Demo/Time-Travel tucked neatly into its floating corner pill by default (never crowding the top header), and does clicking it open a clean readable popover without going off-screen?
4. **Interactive Proof**: Capture screenshots proving:
   - Desktop Light & Dark main stage (showing gutters, floating nav, Three.js sky glow, airy week grid)
   - Mobile Light & Dark (showing slim top bar, clean full-width focus card, day pills, floating bottom dock)
   - Stage-specific interactive flows (e.g., V2: Teacher Roll-Call sheet, flipped 3D Attendance Card + What-If projection, 3D Attendance Orbital/Pillar view, Multi-Calendar + Free-Time Cushion, Smart Alarm auto-mute state).

## 3. Pass Cadence
- **Pass 1**: Functional smoke + quantitative DOM metrics script.
- **Pass 2**: Screenshot visual inspection across all viewports/themes; log every defect with exact file owner.
- **Pass 3**: Re-verify fixes in live browser after owners patch; confirm `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test` all exit `0`.

# Responsive Shell, Mobile Ergonomics & Collapsible Demo Chrome

Use this reference when designing or updating `App.tsx`, navigation chrome, `DemoTimeTravelBar`, `NowNextDepthDeck`, or `WeeklyBoxyGrid`.

## 1. Scalable College Management App Shell
Design navigation around expandable top-level modules so V2, V3, and future college modules snap in without crowding the header:
- **Core V2 Modules**:
  - `Timetable` (Now & Up Next + Weekly/Day Schedule + Live Broadcasts)
  - `Attendance` (3D Flip Cards + What-If Simulator + 3D Orbital/Pillar Viz + Teacher 10-sec Roll-Call)
  - `Calendar` (Today / Weekly / Monthly Holidays & Exams + Free-Time Cushion & Personal Routine)
  - `Alarms & Settings` (Smart Alarm State Monitor, Studio Micro-Audio toggle, 3D Orb toggle, Reduced Motion, Profile/Section)
- **Desktop (`>= 1024px`)**:
  - **Floating Glass Top Pill Nav** (centered or split single-row `56px` floating bar inside the `max-w-1240px` stage with `20px` top margin): Brand/Section selector on left, sliding `layoutId` module pills in center, compact quick actions (Live dot, Setup/Add, Theme toggle, Role/Account) on right.
  - Generous horizontal breathing room (`clamp(2.5rem, 5vw, 4.5rem)` outer gutters) and airy vertical section gaps (`32px-40px`).
- **Mobile (`< 768px`)**:
  - **Single Slim Top Bar (`<= 64px` total height)**: Left = Section pill (`AIMLB` + subtle live pulse dot); Right = 2 icon buttons max (Theme toggle + Profile/Quick Drawer). **Zero** stacked role rows or time-travel strips in the top bar.
  - **Floating Glass Bottom Tab Dock** (`position: fixed; bottom: max(12px, env(safe-area-inset-bottom)); left: 16px; right: 16px; z-index: 45`): 4 crisp thumb-zone destinations (`Schedule`, `Attendance`, `Calendar`, `Settings`) with shared `layoutId` active highlight pill. Ensure main scroll container has `padding-bottom: 96px` so content never hides behind the dock.

## 2. Collapsible Floating Demo & Time-Travel Pill
When `DEMO_MODE` is active:
- **Collapsed Default State**: A sleek, compact frosted pill anchored at bottom-right (`bottom: 20px; right: 24px` on desktop; `bottom: 84px; right: 16px` above the mobile bottom dock) showing: `[Role Badge · 10:42 · Demo]`.
- **Expanded Popover**: Clicking the pill opens a compact floating frosted-glass control card (`width: min(340px, calc(100vw - 32px))`) with Role Switcher (`Student`, `CR`, `Teacher`, `Admin`), Time-Travel presets (`Real`, `09:15`, `10:42`, `11:05`, `14:00`), custom time picker, `Reset DB`, and `Hide Demo`.
- Keeps Presentation Mode 1-tap accessible for demos while giving 100% of the top viewport back to the actual product!

## 3. Anti-Compactness Mobile Schedule Rules
- **Focus Card (`Now & Up Next`)**:
  - On desktop: Spacious centered spatial focus card with clean softly-stepped adjacent cards that never clip awkwardly at container walls.
  - On mobile (`< 768px`): **Full-width single focus card** (`width: 100%`) with horizontal swipe / prev-next chevrons and crisp dot indicator — **never** render half-clipped peeking text (`tems`, `orks`) at the left/right edges!
- **Schedule View**:
  - On mobile (`< 768px`): Default to a **1-tap Horizontal Day Pill Strip (`Mon` .. `Sat`) + airy vertical timeline** for the selected day (with an optional toggle to see full week).
  - On desktop (`>= 1024px`): Airy 6-column week grid with open `14px` gutters between day columns and crisp structured class tiles inside each column (no spreadsheet gridlines).
- **Touch Targets**: Every interactive mobile button, pill, and roll-call toggle is at least `40px x 40px` (`min-height: 2.5rem`) with generous tap spacing (`gap >= 8px`).

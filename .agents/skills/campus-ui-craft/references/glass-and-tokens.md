# Glass, OKLCH Tokens & Spatial Surface System

Use this reference when editing `apps/web/src/styles/tokens.css`, `base.css`, or any primary surface/card/modal.

## 1. Material Palette (Warm Editorial Ivory + Deep Warm Obsidian)
Preserve warm, adult, low-fatigue OKLCH hues — NEVER pure `#000000`, stark blue-gray SaaS defaults, or purple-to-cyan neon gradients.

### Light Mode (Warm Alabaster / Airy Ivory)
```css
--paper: oklch(0.968 0.011 82);              /* open canvas behind Three.js sky */
--glass-bg: oklch(0.992 0.006 85 / 0.72);    /* primary frosted cards & panels */
--glass-bg-elevated: oklch(0.995 0.005 85 / 0.84); /* popovers, modals, bottom dock */
--glass-bg-sunk: oklch(0.935 0.012 80 / 0.58);     /* subtle inset pills/inputs */
--glass-border: oklch(0.76 0.018 75 / 0.34);       /* soft outer boundary */
--glass-rim: oklch(1 0 0 / 0.78);                  /* 1px luminous top/inner rim */
--glass-blur: blur(16px) saturate(165%);
--shadow-ambient:
  0 1px 0 var(--glass-rim) inset,
  0 10px 30px -12px oklch(0.32 0.03 65 / 0.14),
  0 2px 6px -2px oklch(0.32 0.03 65 / 0.08);
--shadow-floating:
  0 1px 0 var(--glass-rim) inset,
  0 20px 48px -16px oklch(0.28 0.03 60 / 0.22),
  0 4px 12px -4px oklch(0.28 0.03 60 / 0.10);
```

### Dark Mode (Deep Warm Obsidian-Charcoal, `html[data-theme="dark"]`)
```css
--paper: oklch(0.165 0.012 62);
--glass-bg: oklch(0.235 0.014 62 / 0.60);
--glass-bg-elevated: oklch(0.265 0.015 62 / 0.78);
--glass-bg-sunk: oklch(0.145 0.010 60 / 0.62);
--glass-border: oklch(0.88 0.015 80 / 0.14);
--glass-rim: oklch(1 0 0 / 0.12);
--glass-blur: blur(18px) saturate(155%);
--shadow-ambient:
  0 1px 0 var(--glass-rim) inset,
  0 14px 36px -14px oklch(0.05 0.01 60 / 0.62),
  0 2px 8px -2px oklch(0.05 0.01 60 / 0.45);
--shadow-floating:
  0 1px 0 var(--glass-rim) inset,
  0 24px 56px -18px oklch(0.04 0.01 60 / 0.78),
  0 6px 16px -4px oklch(0.04 0.01 60 / 0.52);
```

## 2. Glass Surface Utility Pattern
```css
.glass-panel {
  background: var(--glass-bg);
  -webkit-backdrop-filter: var(--glass-blur);
  backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-shell); /* 22px */
  box-shadow: var(--shadow-ambient);
}
```
- **Fallback**: Wrap `backdrop-filter` enhancements safely so browsers without blur still maintain >= 0.90 opacity legibility via `@supports not (backdrop-filter: blur(1px))`.
- **Contrast Discipline**: Keep `--ink` at `oklch(0.22 0.022 60)` (light) and `oklch(0.94 0.012 85)` (dark) so body text easily clears **WCAG AA >= 4.5:1** over frosted glass. Never place muted small captions directly over the WebGL canvas without a glass surface behind them.

## 3. Spatial Spacing & Anti-Box Soup Rules
- **Outer Shell Gutters**: Desktop uses `padding-inline: clamp(2.5rem, 5vw, 4.5rem)` (`40px-72px`) inside a centered `max-width: 1240px` stage. Mobile uses `padding-inline: 18px` (`1.125rem`).
- **Radii Scale**:
  - `--radius-pill: 999px` (nav pills, day chips, dock, badges, Demo pill)
  - `--radius-shell: 22px` (hero stage, modal sheets, major frosted cards)
  - `--radius-card: 18px` (focus cards, attendance cards, roll-call containers)
  - `--radius-slot: 12px` (individual timetable class tiles)
- **De-Boxification Checklist**:
  1. Remove full-width bordered wrappers around hero decks — let the hero focus card breathe directly over the ambient canvas with open whitespace.
  2. Replace spreadsheet vertical borders between Mon–Sat columns with open `14px` column gutters and soft tinted day header pills.
  3. Avoid borders inside borders: if a parent container already has a glass border, children should use soft tonal fills (`var(--glass-bg-sunk)`) or subtle accent bars rather than heavy inner `1px` frames.

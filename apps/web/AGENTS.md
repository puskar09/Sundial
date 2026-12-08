---
description: Spatial Frosted Glass Studio UI, layout breathing-room, mobile ergonomics, Three.js, and Framer Motion guardrails for apps/web.
---

# Campus OS Frontend Guardrails (`apps/web`)

This app is the foundation of a multi-module **College Management App** (Timetable, Attendance, Calendar, Campus Spaces, future modules). Every UI change MUST obey these invariants (overriding any generic flat-ledger or heavy-box defaults):

## 1. Visual Material: Warm Editorial x Spatial Frosted Glass
- **Canvases**: Warm soft-ivory light mode and deep warm obsidian-slate dark mode in `oklch()`. Never use pure `#000000` or generic purple-to-cyan neon slop.
- **Layered Glass**: Primary floating panels, nav docks, modals, and focus surfaces use calibrated frosted glass (`backdrop-filter: blur(14px) saturate(160%)` with `-webkit-backdrop-filter`), subtle translucent fills (`oklch(... / 0.68)` light, `oklch(... / 0.56)` dark), a crisp **1px luminous specular rim**, and soft diffused ambient shadows.
- **No Nested Box Soup**: Use open negative space and soft surface elevation instead of hairline boxes inside boxes. Reserve crisp structured slot cells **exclusively** for the timetable schedule grid itself.
- **Radii**: Generous organic radii (`16px-24px` containers/cards, `999px` floating nav pills/controls; `12px-14px` inside timetable slots).
- **Contrast**: Every text element over frosted glass or Three.js backdrops MUST meet **WCAG AA >= 4.5:1** contrast. Never render raw text directly over WebGL without a translucent scrim/card.

## 2. Breathing Room & Responsive Shell (Anti-Compactness Rules)
- **Desktop (`>= 1024px`)**: Centered spacious canvas (`max-width: 1240px`) with **minimum `40px-64px` outer horizontal gutters** (`clamp(2.5rem, 5vw, 4.5rem)`), open vertical rhythm (`gap: 28px-40px` between sections), and a sleek floating glass navigation rail/dock ready for multiple college modules.
- **Weekly Timetable Layout**: Airy borderless day columns with clear open gutters (`12px-16px`) between days — NO full-bleed spreadsheet table borders.
- **Mobile (`< 768px`)**:
  - **Single slim top bar (`<= 64px` height)** showing only section selector, live status dot, and theme/profile action. NEVER stack multiple utility button rows at the top.
  - **Floating Glass Bottom Tab Bar** in the thumb zone for primary modules (`Today`, `Week`, `Attendance`, `Calendar`, `More`).
  - **Default to Today / Day Timeline** with a clean 1-tap day-pill strip; focus cards are full-width swipeable with **zero clipped side-peek cards**.
- **Collapsible Demo & Time-Travel Pill**: Presentation role switcher & time-travel controls live in a **compact floating corner pill** that expands as a frosted glass popover on click — never a permanent stacked top strip.

## 3. Three.js, Framer Motion & Cursor Craft
- **Three.js Layering**: Keep ambient Three.js canvases fixed behind glass (`z-index: 0`, `pointer-events: none` unless explicitly interactive like the 3D Attendance Viz), DPR capped (`Math.min(window.devicePixelRatio, 2)`), `requestAnimationFrame` paused when tab is hidden, full WebGL resource disposal on unmount, plus a crisp 2D fallback when `prefers-reduced-motion` or Settings 3D toggle is off.
- **Cursor-Reactive Glass (Desktop Fine Pointer Only)**: Track pointer via lightweight CSS custom properties (`--mx`, `--my`) for subtle specular glass sheen and gentle magnetic pull (`<= 4px`) on dock/primary pills — zero per-frame React re-renders; disabled on touch (`@media (pointer: coarse)`).
- **Framer Motion Choreography**: Use shared `layoutId` sliding pills for active tabs/nav/day filters, damped expressive springs (`140-240ms`), and smooth 3D card flip physics (`transform-style: preserve-3d`). Never use `transition: all`.
- **Precision Numbers**: Keep monospace `font-variant-numeric: tabular-nums` on every countdown, percentage, and roll number.

## 4. Progressive Skill Requirement
Before building or auditing any UI, 3D, or motion feature, load `.agents/skills/campus-ui-craft/SKILL.md` and read ONLY the specific `references/*.md` file(s) relevant to your assigned lane.

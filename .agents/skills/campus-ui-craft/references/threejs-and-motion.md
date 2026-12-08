# Three.js WebGL, Framer Motion & Cursor-Reactive Craft

Use this reference when building or modifying `apps/web/src/features/motion-3d/*` or `apps/web/src/features/viz-3d/*`.

## 1. Real Three.js Layering & Zero-Leak Lifecycle
- **Single Package Owner**: `three` (and `@types/three`) is installed once at the start of the wave by the Coordinator or designated owner — never run parallel `pnpm install` across workers.
- **Z-Index & Pointer Contract**:
  - **Ambient Solar Sky Canvas** (`SolarSkyHorizon3D`): `position: fixed; inset: 0; z-index: 0; pointer-events: none;`. All app UI mounts at `z-index: 10+` so frosted glass surfaces genuinely refract the warm ambient 3D sky behind them.
  - **Interactive 3D Attendance Orbital / Pillar Viz** (`AttendanceViz3D`): Mounted lazily ONLY when the user opens the Attendance / Analytics tab or clicks "3D View", inside a dedicated rounded glass frame (`height: 320-380px`) with explicit pointer drag orbit, subject click selection, and keyboard focus support.
- **Time-of-Day Solar Moods (Synced with Real or Simulated Clock)**:
  - Morning (`06:00-11:29`): Crisp warm sunrise amber-gold orb & soft atmospheric mist.
  - Midday (`11:30-15:29`): Clear sunlit alabaster / soft teal-gold horizon glow.
  - Late Lab Afternoon (`15:30-18:59`): Warm golden-terracotta dusk gradient.
  - Evening / Study Night (`19:00-05:59`): Calm deep obsidian-indigo twilight with soft lunar rim glow.
- **60fps & Memory Guardrails**:
  - Cap DPR: `renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))`.
  - Keep geometry lean (low-poly smooth sphere/ring/pillars, soft procedural shader or vertex-colored mesh, zero heavy external textures/HDRIs).
  - Pause `requestAnimationFrame` when `document.hidden === true` via `visibilitychange`.
  - Always dispose geometries, materials, and renderer (`renderer.dispose()`, `renderer.forceContextLoss()`) on unmount.
  - **Graceful Fallback**: If `enable_3d_orb === false`, `prefers-reduced-motion: reduce`, `html[data-reduced-motion="true"]`, or WebGL context creation fails, render a lightweight static CSS ambient radial gradient (for sky) or crisp 2D interactive bar/ring chart (for Attendance Viz) with zero console errors.

## 2. Cursor-Reactive Glass & Magnetic Micro-Interactions
- **Zero Per-Frame React Re-Renders**: Never store `mouseX`/`mouseY` in React `useState`. Update `--mx` and `--my` directly on the element ref via `el.style.setProperty('--mx', `${x}px`)` inside `onPointerMove`.
- **Fine Pointer Only**: Gate hover glare, 3D tilt (`<= 6deg`), and subtle magnetic pull (`<= 4px`) behind `window.matchMedia('(pointer: fine)').matches` and `!reducedMotion` so touch devices stay rock-solid.
- **Specular Glass Sheen Recipe**:
  ```css
  .glass-reactive::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    opacity: var(--glare-opacity, 0);
    background: radial-gradient(
      260px circle at var(--mx, 50%) var(--my, 50%),
      oklch(1 0 0 / 0.18),
      transparent 65%
    );
    transition: opacity 180ms var(--ease-out);
  }
  ```

## 3. Framer Motion (`motion/react`) Choreography
- **Active Pill Continuity**: Use shared `layoutId` (e.g., `layoutId="nav-active-pill"`, `layoutId="day-active-pill"`, `layoutId="batch-pill"`) on floating glass nav items, mobile bottom tabs, and filter segmented controls.
- **Calibrated Expressive Springs**:
  - Tactile snap: `{ type: 'spring', stiffness: 440, damping: 34, mass: 0.85 }` (nav pills, tab switches, buttons).
  - Spatial float / card flip: `{ type: 'spring', stiffness: 280, damping: 28, mass: 0.9 }` (180deg Attendance card flip, drawers, modals).
- **180° 3D Flip-to-Reveal Card**:
  - Outer card wrapper has `perspective: 1100px`; inner flip plate uses `transform-style: preserve-3d` with `backface-visibility: hidden` on both front (subject tile) and back (Official Attendance %, Safe Bunks, Recovery Streak, What-If toggle).
  - Under `prefers-reduced-motion`, replace `rotateY(180deg)` with a crisp `120ms` opacity cross-fade.
- **Forbidden**: `transition: all`, uncalibrated rubbery bounce, or `@number-flow/react` on continuous `60fps` streams (use `@number-flow/react` only on discrete values like minutes remaining, official %, safe bunks, recovery streak).

---
name: campus-ui-craft
description: >-
  Spatial Frosted Glass Studio UI, generous responsive layout, Three.js WebGL scenes,
  Framer Motion choreography, cursor-reactive glass, and quantitative browser QA audit
  standards for the Smart Timetable / College Management App. Use whenever designing,
  building, styling, animating, or visually auditing anything under apps/web.
---

# Campus UI Craft Skill

## Progressive Reading Rule (Token Efficiency)
Read **only** the reference file(s) matching your active Swarm lane — do not load all four unnecessarily:
- **Tokens, Glass Surfaces & Layout Shell** (`ui-core`, feature shells) -> [glass-and-tokens.md](./references/glass-and-tokens.md)
- **Mobile Navigation, Bottom Dock & Demo Pill** (`ui-core`, responsive polish) -> [mobile-ergonomics.md](./references/mobile-ergonomics.md)
- **Three.js Scenes, Framer Motion & Cursor Physics** (`motion-3d`, `viz-3d`) -> [threejs-and-motion.md](./references/threejs-and-motion.md)
- **3-Pass Browser Verification & DOM Metrics** (`qa-browser`) -> [qa-visual-rubric.md](./references/qa-visual-rubric.md)

## Optional Real-App Screen References (Mobbin)
When designing a new layout shell or mobile dock pattern and the user is signed into Mobbin (`list_plugin_accounts`), you may consult Mobbin (`best-practices` + `search`) for 1-2 reference patterns (e.g., iOS/Web calendar timelines, bottom glass docks, attendance cards) and adapt their spacing/hierarchy into our Warm Editorial x Spatial Frosted Glass token system. Skip silently if Mobbin is signed out or unnecessary for minor edits.

## Non-Negotiable Craft Checklist
1. **Airy First Impression**: Verify generous desktop outer gutters (`>= 40px`) and slim single-row mobile top bar (`<= 64px`) with floating glass bottom dock.
2. **Real Depth, Zero Box Soup**: Frosted glass floating surfaces over an ambient warm Three.js solar horizon; crisp boxy structure reserved strictly for timetable slot grids.
3. **Interactive Fluidity**: Pointer-tracked glass sheen (CSS vars, zero React re-renders), `layoutId` active pills, spring 3D flips, and clean WebGL disposal + reduced-motion fallback.
4. **Live Browser Proof**: Run the quantitative checks in [qa-visual-rubric.md](./references/qa-visual-rubric.md) across `1440x900` and `390x844` in both Light and Dark themes before marking any UI task done.

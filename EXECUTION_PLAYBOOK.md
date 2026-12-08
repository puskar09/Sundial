# Personal Antigravity Execution & Model-Routing Playbook

> [!CAUTION]
> ## 0. MANDATORY AGENT BOOT & PHASE-GATE AUTOPILOT PROTOCOL
> **Any AI Agent (Gemini Neon High/Extra High, Claude, or Swarm Coordinator) reading this file MUST obey this protocol before writing code, running commands, or spawning workers:**
>
> 1. **Detect Current Version First**: Inspect the workspace to identify which stage is next (`V0`, `V1`, `V2`, `V3`, `V4`, or `Final Audit`). Never skip a stage and **NEVER** run two versions in parallel.
> 2. **STOP & Emit the Phase Pre-Flight Card BEFORE Starting Any Stage**: Before doing ANY implementation for Stage `V[X]`, you MUST show the user a **Pre-Flight Card** containing:
>    - **Stage Name & Goal** (`V0` / `V1` / `V2` / `V3` / `V4` / `Final Audit`)
>    - **Exact Antigravity Mode / Slash Command to Switch On** (e.g., `/plan` + `/boost`, `/swarm`, `/teamwork` + `/goal`)
>    - **Exact Model(s) to Select or Pin** (Lead/Coordinator + every Worker model)
>    - **DO (Strict In-Scope Deliverables)** & **DO NOT (Forbidden Actions & Locked Future Versions)**
>    - **Exact Approval Prompt**: *"Switch to the mode & model above, then reply **`APPROVE V[X]`** to unlock execution."*
> 3. **Wait for Explicit User Approval**: Do **NOT** create code files, install packages, or launch `/swarm` workers until the user replies **`APPROVE V[X]`** (or confirms the mode/model setup).
> 4. **Stop Again at Every Exit Gate**: Once Stage `V[X]` passes every automated test and live browser visual check, **STOP**, report verified evidence, remind the user to run `/learn` (after `V0`) or `/compact` (between stages), and immediately display the **Pre-Flight Card for Stage `V[X+1]`**—waiting again for **`APPROVE V[X+1]`**.
> 5. **Automatic Zero-Breakage Quota Failover Ladder (Pre-Approved by User)**: If ANY Claude worker hits low/exhausted quota (or fails a turn due to quota), **NEVER `kill` and re-`add` it** (killing loses its context/workspace). Immediately switch its model **in-place** via `swarm{action:"model", name:"<worker>", model:"<fallback>"}` once it is `waiting` so it preserves its full conversation and resumes cleanly without breaking the architecture:
>    - **Claude Sonnet workers** (`ui-core`, `motion-3d`, `realtime-ocr`, etc.): `claude-sonnet-5-5-high` → **`gemini-4-hydrogen-high`** *(primary rollover)* → **`gemini-4-neon-medium`** *(secondary rollover)* → **`gemini-4-hydrogen-medium`**.
>    - **Claude Opus / Reviewer workers**: `claude-opus-5-5-high` → **`gemini-4-neon-xhigh`** → **`gemini-4-hydrogen-high`**.
>    - **Coordinator self-rollover**: `gemini-4-neon-high` → **`gemini-4-hydrogen-high`** → **`gemini-4-neon-medium`**.
>    - Always tell the user briefly which worker rolled over and to which model.

### Exact Pre-Flight Switchboard (What to Tell the User Before Each Approval)

| Before Starting... | Tell User to Switch ON Mode | Tell User to Select / Pin Models | DO (Only This Stage) | DO NOT (Strictly Forbidden) | Unlock Phrase |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **V0 — Backbone** | **`/plan` + `/boost`** *(Single Lead)* | **Lead**: Gemini 4 Neon (High / Extra High) | Lock free tech stack, all 10 schemas, editable seeds (`CSCA/B/C`, `AIMLA/B/C`), REST + Realtime APIs, Undo engine, privacy serializers, attendance math + tests. | **DO NOT** start `/swarm`, **DO NOT** build heavy UI/3D yet, **DO NOT** hardcode mock data without CRUD+Undo. | `APPROVE V0` |
| **V1 — Core + UI** | **`/swarm`** *(after `/learn` + `/compact`)* | **Coordinator**: Gemini 4 Neon (High / Extra High)<br>**Workers**: Claude Sonnet (`ui-core`, `motion-3d`, `realtime-ocr` in `share`) + Gemini Flash (`qa-browser` in `inherit`) | Role Wall, Demo/Time-Travel bar, Section+Roll onboarding, Builder + PDF/Image Draft Review, Boxy Grid + 3D Tilt/Deck/M3 Springs/Odometers, Teacher (6 reasons) + CR (`Pending→Verified`) live updates, CRUD+Undo UI. | **DO NOT** touch V2 Attendance Roll-Call, V2 Smart Alarms, V2 3D Solar/Pillar Viz, V3 Spaces/Polls, or V3 School Mode. | `APPROVE V1` |
| **V2 — Spatial Shell, Attendance, Alarms & 3D** | **`/swarm`** *(after UI Harness + `/compact`)* | **Coordinator**: Gemini 4 Neon (High / Extra High)<br>**Workers (Gemini-Primary, Zero Quota Stalls)**: `gemini-4-hydrogen-high` (`shell-glass`, `attendance-roll`, `alarms-pwa`, `calendar-routine`) + `gemini-4-neon-high` (`viz-3d`) + `gemini-4-neon-medium` (`qa-browser`) | **Combined V2 Wave**: Spatial Frosted Glass Shell Redesign (`apps/web/AGENTS.md` + `campus-ui-craft`: desktop gutters `>=40px`, mobile top bar `<=64px` + bottom glass dock, collapsible Demo pill, cursor-reactive glass + `layoutId`), 10-sec Official Roll-Call, 3D Flip Attendance Card (Safe Bunks/Recovery/What-If), Auto-Smart Alarms + Micro-Audio (auto-mute on cancel/holiday), Multi-Calendar + Free-Time Cushion Routine, Real Three.js Solar Sky + 3D Attendance Viz + Settings Toggles. | **DO NOT** break V0/V1 contracts, **DO NOT** regress to boxy/compact chrome, **DO NOT** touch V3 Cross-Section Swaps, V3 Spaces/Polls, V3 Cultural Accents, or V4 Deploy. | `APPROVE V2` |
| **V3 — Ecosystem, Culture & School** | **`/swarm`** *(after `/compact`)* | **Coordinator**: Gemini 4 Neon (High / Extra High)<br>**Workers**: Claude Sonnet (`multi-section`, `spaces-polls`, `culture-school` in `share`) + Gemini Flash & Claude Opus (`qa-auditor` in `inherit`) | Multi-section Teacher Grid (`CSCA/AIMLB`) + Clash Checks + Faculty Swaps, Admin Campus Hub, Section Groups + Whole-Class Presence + Privacy-Safe Spaces + CR Polls/Pins, Cultural Seasonal Moods, School Mode Toggle, full bug/slop purge. | **DO NOT** leak private student attendance in peer APIs, **DO NOT** build Post-V4 Pixel Mario Lounge or `.io` games, **DO NOT** deploy yet. | `APPROVE V3` |
| **V4 — Free Live PWA Deploy** | **`/teamwork` + `/goal`** *(or 2-agent `/swarm`)* | **Lead/Deploy**: Claude Sonnet (or Gemini 4 Neon High)<br>**Verifier**: Gemini Flash | Installable PWA (manifest, icons, offline shell, push/alarm permissions), 100% free-tier end-to-end live deployment, live desktop + mobile smoke test across all 4 roles + Demo Mode. | **DO NOT** use any paid API key or credit-card-gated service, **DO NOT** leave hardcoded localhost URLs. | `APPROVE V4` |
| **Final Core Validation** | **Fresh Session + `/goal`** | **Adversarial Reviewer**: Claude Opus *(or Gemini 4 Neon Extra High in brand-new chat)* + Gemini Flash (`browser`) | Hunt race conditions, Undo rollback bugs, Student privacy firewall leaks, attendance math edge cases, alarm auto-mute failures, and mobile 3D/60fps issues; fix root causes cleanly. | **DO NOT** run validation inside the old build context; **DO NOT** add new unapproved features. | `APPROVE AUDIT` |

---

> [!NOTE]
> This is your personal engineering operations manual—completely separate from [ARCHITECTURE_BLUEPRINT.md](ARCHITECTURE_BLUEPRINT.md). Use it whenever you kick off a version so every stage runs at peak speed with **zero architectural bottlenecks, zero merge collisions, and optimal model quota usage**.

---

## 1. The Master Stage-by-Stage Execution Matrix (`V0 → V4 + Audit`)

```mermaid
flowchart LR
    V0["V0: Backbone & Contracts\nSingle Lead (/plan + /boost)"] --> Gate0{"V0 Contract\nTests Pass?"}
    Gate0 -->|Yes| V1["V1: Core + Signature UI\nSmall /swarm (3 Workers)"]
    V1 --> Gate1{"V1 Live\nBrowser Pass?"}
    Gate1 -->|Yes| V2["V2: Attendance, Alarms, 3D\nFull /swarm (4 Workers)"]
    V2 --> Gate2{"V2 Math &\nAlarm Pass?"}
    Gate2 -->|Yes| V3["V3: Multi-Section, Spaces, Culture\nFull /swarm (4 Workers)"]
    V3 --> Gate3{"V3 Privacy &\nSlop Audit Pass?"}
    Gate3 -->|Yes| V4["V4: PWA + Free Deploy\n/teamwork or 2-Agent /swarm"]
    V4 --> Final["Final Core Validation & Deep Debug\nFresh Session (/goal + Opus/High)"]
```

| Stage | Best Antigravity Mode | Worker Count & Workspaces | Coordinator / Lead Model | Worker Model Texture | Why This Mode (Zero Bottleneck) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **V0 — Structural Backbone** *(Schemas, APIs, Seed Data, Undo Engine, Math)* | **Single Lead Agent** with `/plan` + `/boost` *(NO Swarm yet!)* | **1 Lead Agent** *(no parallel file writers)* | **Gemini 4 Neon (High)** *(or Claude Opus)* | N/A — single unified mind | Parallel workers *before* schemas & API contracts are locked cause table drift and merge hell. One strong architect locks V0 cleanly in one shot. |
| **V1 — Nominal Live Core + Signature UI** | **Focused `/swarm`** *(tight 3-worker squad)* | **3 Workers**:<br>• `ui-core` (`share`)<br>• `motion-3d` (`share`)<br>• `realtime-ocr` (`share`)<br>+ `qa-browser` (`inherit`) | **Gemini 4 Neon (High)** *(Coordinator)* | • `ui-core` → **Claude Sonnet**<br>• `motion-3d` → **Claude Sonnet** *(or Gemini High)*<br>• `realtime-ocr` → **Claude Sonnet**<br>• `qa-browser` → **Gemini Flash** | V0 API contracts are now frozen! UI, 3D/springs, and live override/OCR draft pipes live in separate modules and merge cleanly with zero blocking. |
| **V2 — Spatial Glass Shell, Attendance, Smart Alarms, Calendar, Three.js 3D** | **Full Parallel `/swarm`** *(Gemini-Primary)* | **5 Disjoint Lanes (`inherit` with strict folder ownership)**:<br>• `shell-glass` (tokens, shell, mobile dock, demo pill)<br>• `attendance-roll` (`features/attendance/*`)<br>• `alarms-pwa` (`features/alarms-pwa/*`)<br>• `calendar-routine` (`features/calendar-routine/*`)<br>• `viz-3d` (`features/viz-3d/*` + Three.js)<br>+ `qa-browser` | **Gemini 4 Neon (High)** *(Coordinator)* | • `shell-glass`, `attendance-roll`, `alarms-pwa`, `calendar-routine` → **Gemini 4 Hydrogen (High)**<br>• `viz-3d` → **Gemini 4 Neon (High)**<br>• `qa-browser` → **Gemini 4 Neon (Medium)** | Five independent frontend lanes governed by `apps/web/AGENTS.md` + progressive `.agents/skills/campus-ui-craft/` references. Coordinator installs `three` once before dispatching, keeping builds collision-free and quota-resilient. |
| **V3 — Multi-Section, Spaces, Culture, School Mode** | **Full Parallel `/swarm`** | **4 Workers**:<br>• `multi-section` (`share`)<br>• `spaces-polls` (`share`)<br>• `culture-school` (`share`)<br>• `qa-auditor` (`inherit`) | **Gemini 4 Neon (High)** *(Coordinator)* | • Feature workers → **Claude Sonnet**<br>• `qa-auditor` → **Gemini Flash** *(for browser sweeps)* + **Claude Opus** *(for privacy audit)* | Cross-section clashes, CR polls/spaces, and cultural/school toggles parallelize effortlessly while `qa-auditor` tests privacy boundaries continuously. |
| **V4 — Installable PWA & 100% Free Live Deploy** | **`/teamwork`** *(or tight 2-worker `/swarm`)* + `/goal` | **2 Workers**:<br>• `deploy-pwa` (`share`)<br>• `live-verifier` (`inherit`) | **Gemini 4 Neon (High)** *(or Claude Sonnet)* | • `deploy-pwa` → **Claude Sonnet**<br>• `live-verifier` → **Gemini Flash** | Deployment has sequential dependencies (env vars → DB → backend → frontend → PWA manifest → live smoke test). Too many agents here create race conditions; 2 agents or `/teamwork` keeps it linear and fast. |
| **Final Deep Debug & Core Validation** | **Fresh Session + `/goal`** *(Adversarial Review)* | **1 Deep Reviewer** + optional `browser` subagent | **Claude Opus** *(or Gemini 4 Neon High in fresh context)* | `browser` subagent → **Gemini Flash** | Never trust the same context that wrote the code to do final validation. A fresh flagship reviewer catches subtle async bugs, Undo edge cases, and privacy leaks cold. |

---

## 2. Understanding Antigravity Modes (When to Pick Which)

| Tool / Slash Command | What It Actually Excels At | When to Use It Here | When NOT to Use It |
| :--- | :--- | :--- | :--- |
| **`/plan` + `/boost`** | Deep single-mind architectural design, contract locking, and step-by-step rigor before writing files. | **V0 Backbone**, and right before kicking off any major architectural shift. | Don't stay single-agent when you have 3–4 independent UI/feature modules ready to build in parallel. |
| **`/swarm`** | **Explicit multi-agent coordination on a shared message board**, where you pin specific models to specific workers and give authors isolated `workspace:"share"` copies (like git worktrees). | **V1, V2, V3** — anywhere you want fine-grained control over *who owns what*, *which model runs each role*, and live visibility on the board. | **Skip in V0** (shared schema creation) and skip for tiny 1–2 file fixes. |
| **`/teamwork`** | Turnkey autonomous multi-agent team coordination when you want Antigravity to self-organize a multi-step milestone without manually specifying every worker's micro-role. | **V4 Deployment & Polish**, or self-contained post-V4 expansion sprints (like V5 Pixel Campus Lounge). | Don't use if you want strict manual model pinning per worker (use `/swarm` instead). |
| **`/goal`** | High-persistence execution that refuses to stop early until every test, build, and browser verification check is genuinely green. | **V4 Final Hardening & Core Validation** (especially running through every Student/CR/Teacher/Admin path). | Avoid during open-ended brainstorming where requirements are still moving. |
| **`/compact` & `/learn`** | `/compact` clears noisy intermediate history between versions; `/learn` saves hard-won project conventions permanently. | Run **`/learn`** right after locking V0 (saving API/DB/styling rules) and run **`/compact`** at every version boundary (`V0→V1→V2→V3→V4`). | — |

---

## 3. Your "Model Texture" Map (Which Brain for Which Job)

> [!TIP]
> Exact selectable model names depend on your live Antigravity model picker (or running `swarm` → `models` inside an active `/swarm`). Map your available models to these **four distinct cognitive textures**:

### 1. The Orchestrator / Coordinator Texture → **Gemini 4 Neon (High)** *(Alt: Gemini Pro High / Claude Opus)*
- **Best For**: Swarm Coordinator, V0 System Architect, cross-file merge guardian, reading the full `ARCHITECTURE_BLUEPRINT.md` + multiple worker PRs simultaneously.
- **Why**: Large context fidelity + strong systems reasoning means it remembers every V0 contract and spots immediately when a V2 worker drifts from a V0 schema.
- **Keep Away From**: Repetitive log scanning or clicking 20 buttons in a browser (waste of flagship quota).

### 2. The Surgical Builder Texture → **Claude Sonnet** *(Alt: Gemini Pro High)*
- **Best For**: Day-to-day feature implementation across V1, V2, V3—TypeScript/React components, Tailwind OKLCH tokens, REST/Realtime handlers, Material 3 Expressive springs, 10-second Roll-Call UI, CRUD+Undo drawers, and PWA wiring.
- **Why**: Fastest "zero-fluff, compiles-on-first-try" coding throughput. Ideal default model for Swarm feature workers.

### 3. The 3D / Visual Craft & Shaders Texture → **Claude Sonnet + Gemini High Pair**
- **Best For**: 3D Tilting/Flipping Subject Cards, 3D Spatial "Now & Next" Depth Deck, Live 3D Solar Sky Horizon, Interactive 3D Attendance Pillar/Orbital Viz, and Anti-Slop visual polish.
- **Why**: **Sonnet** excels at clean React/Motion/Tailwind component architecture, while **Gemini High** excels at multimodal visual critique (inspecting actual browser screenshots for alignment, contrast, overlapping badges, and spatial geometry).

### 4. The Fast Scout & Browser Sweeper Texture → **Gemini Flash**
- **Best For**: `qa-browser` / `browser` subagent visual checks across `1440×900`, `1024×720`, and `390×844`; scraping docs; searching logs; running repetitive smoke tests.
- **Why**: Blazing fast, near-zero quota drain—keeps your flagship quota fresh for architecture and deep debugging.

### 5. The Adversarial Final Debugger Texture → **Claude Opus** *(Alt: Gemini 4 Neon High in a fresh conversation)*
- **Best For**: Final pre-submission core validation—hunting race conditions in live Teacher/CR overrides, testing the Undo rollback stack under concurrent edits, trying to break the Student privacy firewall, auditing Smart Alarm edge cases (overnight cancellation + holiday overlap), and checking mobile PWA installability.
- **Why**: Deepest step-by-step adversarial reasoning. Running it in a **brand-new session** removes confirmation bias from earlier build turns.

---

## 4. Eight Non-Negotiable Anti-Bottleneck Guardrails

0. **Strict Single-Version Isolation (ZERO Cross-Version Parallelism)**: **NEVER** let `/swarm` execute `V1`, `V2`, and `V3` together. Parallelism happens **only inside the one currently active version** (e.g., V1 workers build V1 modules only). The next version stays completely locked until the current version passes its Exit Gate and you explicitly greenlight advancing.
1. **Freeze V0 Before Any Swarm Launches**: Never spin up parallel workers until V0's database schema, TypeScript shared types, seed script, and API endpoints pass automated tests. Shared types become the **immutable contract** for V1–V4.
2. **Strict File-Ownership Lanes Inside `/swarm`**: Every worker brief MUST state *"You own `path/A/*`. Do NOT edit `path/B/*`."* If two workers need a shared type or helper, only the **Coordinator** edits shared files.
3. **Always Pair `workspace:"share"` (Writers) with `workspace:"inherit"` (Verifiers)**: Every coding worker gets its own isolated working copy (`share`) so parallel builds/tests never stomp on each other, while `qa-auditor` reads/verifies cleanly without duplicating storage.
4. **Enforce Exit Gates Before Advancing Versions**: Never start V2 while V1 has broken live updates or console errors. Fixing a V1 bug during V3 costs 5× more tokens and effort.
5. **Mandatory 3-Pass Browser Visual Audit on Every UI Version**: Never merge a UI worker's code from static review alone—start the local server, inspect real desktop + mobile screenshots, purge any visual slop or clipped numbers, and verify zero console errors.
6. **Fresh Context + `/compact` Discipline**: Start each major version (`V0`, `V1`, `V2`, `V3`, `V4`, `Final Audit`) in a clean or freshly compacted conversation referencing `ARCHITECTURE_BLUEPRINT.md` so no stale assumptions leak across versions.
7. **Frontend UI Harness & Quantitative QA Gate (`apps/web/AGENTS.md` + `campus-ui-craft`)**: Every UI, 3D, motion, and QA worker brief MUST cite `apps/web/AGENTS.md` and ONLY the single matching reference file in `.agents/skills/campus-ui-craft/references/` (zero wasted tokens on non-UI lanes). `qa-browser` MUST verify all quantitative metrics in `qa-visual-rubric.md` (`desktop_outer_gutter_px >= 40`, `mobile_top_chrome_height_px <= 76`, `0px` horizontal overflow, `0` clipped mobile focus peeks, WCAG `>= 4.5:1` over glass, Three.js toggle + reduced-motion fallback) before any UI stage can pass its Exit Gate.

---

## 5. Copy-Paste Kickoff Playbook (When You Start Building)

- **Universal 1-Line Autopilot Boot Command (Paste this on Gemini 4 Neon High / Extra High to start ANY session!)**:
  > `Initiate @ARCHITECTURE_BLUEPRINT.md and @EXECUTION_PLAYBOOK.md. Inspect the workspace to detect our current stage, display the exact Phase Pre-Flight Card (required Antigravity mode/slash command, models to select/pin, DOs, and DO NOTs), and STOP for my APPROVE before building anything.`

- **Kickoff V0 (Single Lead — Gemini 4 Neon High)**:
  > `/plan /boost Read @ARCHITECTURE_BLUEPRINT.md. Propose our 100% free technical stack and build ONLY Stage V0 (all 10 canonical schemas, editable seed data for CSCA/B/C & AIMLA/B/C, REST + Realtime endpoints, Universal Undo engine, privacy serializers, and attendance math service). Verify every V0 Exit Gate test passes before stopping.`
- **Kickoff V1–V3 (Swarm Coordinator — Gemini 4 Neon High, Workers — Claude Sonnet + Flash QA)**:
  > `/swarm Read @ARCHITECTURE_BLUEPRINT.md. V[N-1] is locked and passing. Act as Coordinator on Gemini High. Build ONLY Stage V[N]—strictly NO work on V[N+1] or later versions. Spawn our V[N] workers in isolated share workspaces (Sonnet for coding/UI/3D workers, Flash for qa-browser). Enforce strict folder ownership, merge only after each worker passes tests + live browser screenshot audit, and stop at the V[N] Exit Gate for my approval.`
- **Kickoff V4 (Deploy + Hardening)**:
  > `/teamwork /goal Read @ARCHITECTURE_BLUEPRINT.md. Execute Stage V4: package as an installable zero-cost PWA, deploy end-to-end on 100% free-tier infrastructure, and verify all 4 roles (Student, CR, Teacher, Admin) plus Demo/Time-Travel Mode live on desktop and mobile.`
- **Kickoff Final Core Validation (Brand-New Session — Claude Opus or Gemini 4 Neon High)**:
  > `/goal Act as an adversarial Staff Engineer & Security Auditor reviewing this completed app against @ARCHITECTURE_BLUEPRINT.md. Hunt for race conditions, Undo rollback failures, Student privacy firewall leaks, attendance math edge cases, alarm auto-mute bugs, and UI/3D glitches on mobile & desktop. Fix root causes cleanly and verify all tests pass.`

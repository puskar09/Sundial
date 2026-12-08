# Smart Timetable Management App — Master Architectural & Version-Lock Blueprint (Swarm-Ready Specification)

> [!IMPORTANT]
> **Document Role & Authority**: This document is the **Single Source of Truth** for both human review and any future **Swarm of Agents** (`/swarm`) building this application. Every version (`V0 → V1 → V2 → V3 → V4`) is strictly locked so parallel agents can build cleanly without ever breaking upstream schemas, endpoints, or UI invariants.
> **MANDATORY PRE-FLIGHT PROTOCOL**: Before writing a single file, running setup commands, or spawning any workers, the active agent **MUST** read Section 0 of [EXECUTION_PLAYBOOK.md](EXECUTION_PLAYBOOK.md), present the current stage's **Phase Pre-Flight Card** (telling the user the exact Antigravity mode/slash command, exact model(s) to switch to, DOs, and DO NOTs), and wait for the user's explicit **`APPROVE V[X]`** reply.
> **Zero-Cost Hard Rule**: Every capability—database, live sync, PDF/image timetable parsing, push/alarm notifications, hosting, and installable PWA delivery—MUST operate **100% free** with zero paid API keys or credit cards required.

---

## 1. Executive Product Charter & Marketplace Gap

### 1.1 The Gap We Bridge
Research across college ERPs (VTOP, Chalkpad, CampusAlly), consumer student apps (Coursicle, DormWay, Shovel, MyStudyLife, AttendSmartly, RollCall), Reddit (`r/Btechtards`, `r/delhiuniversity`, `r/revauniversity`, `r/GetStudying`), Dev.to, GitHub, and Google's **Material 3 Expressive** guidelines exposes four structural failures in existing tools:

1. **Setup Friction Kills Day-1 Adoption**: Timetables arrive as blurry WhatsApp images/PDFs. Manual 30-slot entry causes immediate churn.
2. **Existing Apps Are Static Silos**: Personal timetable apps are blind to real-time faculty cancellations, delays, and room shifts—firing false alarms while truth lags in *Teacher → CR → WhatsApp* groups.
3. **Boring ERP vs. Shallow Consumer Split**: ERPs hold official rosters/attendance but look like 2008 spreadsheets; consumer apps look nicer but lack official Teacher roll-call, multi-section (`CSCA/B/C`, `AIMLA/B/C`) sync, or CR coordination.
4. **Childish or Cluttered Visuals**: Students uninstall apps cluttered with tasks or cartoonish themes, reverting to screenshots.

### 1.2 The Five Smart-Timetable Pillars
1. **Alarm Outputs** — Audible pre-class alarms & studio chimes that **automatically mute or shift** on teacher/CR cancellations, delays, or Admin holidays.
2. **Notifications & Reminders** — Real-time push & in-app alerts for schedule changes, upcoming rooms, and attendance risk thresholds.
3. **Keeping a Routine** — Shovel-style **Free-Time Cushion** highlighting open gaps between classes for personal study blocks, deadlines, and routine streaks.
4. **Active Live Change Checking** — Instant Teacher & CR status broadcasts replacing WhatsApp CR bottlenecks.
5. **Dynamic Creation & Understanding** — Structured Slot Builder *and* **PDF/Image Upload → Editable Draft Review → Shared Section Seed**, paired with 3D flippable attendance cards and Multi-Calendar clarity.

### 1.3 Dual Lifecycle Modes (Presentation vs. Personal/Campus Production)
- **Presentation / Demo Mode (Toggleable)**: Built specifically for OS Assignment evaluation. Provides a clean floating **Demo & Time-Travel Switcher** to instantaneously switch between **Student (`Puskar Mishra · AIMLB`)**, **CR**, **Teacher**, and **Admin**, or scrub simulated campus time (e.g., `10:42 AM` mid-lecture, `8:15 AM` pre-class alarm, `Friday Holiday`) to showcase every live loop in seconds.
- **Post-Presentation Production / Personal Mode**: Turning off Demo Mode transitions the app seamlessly into a genuine personal & campus system with real persistent accounts, real clocks, and modular room for future extensions.

---

## 2. Role Architecture, CRUD + Undo Contract & Privacy Firewall

### 2.1 Four-Role Capability Matrix

| Capability | Student | CR (+ Backup CR) | Teacher | Admin |
| :--- | :---: | :---: | :---: | :---: |
| Join Section (`AIMLB`, `CSCA`) + Lab Batch (`B1/B2`) + Roll No. | ✅ | ✅ | N/A | Manage All |
| Seed/Upload Timetable (Builder or PDF/Image → Draft Review) | ✅ *(if section unseeded)* | ✅ *(Section)* | ✅ *(Assigned)* | ✅ *(Global)* |
| Add / Edit / Delete / **Undo** Personal Routine & Study Blocks | ✅ | ✅ | ✅ | ✅ |
| View Live "Now & Next", Weekly Boxy Grid, Multi-Calendar | ✅ | ✅ | ✅ *(Multi-Section)* | ✅ *(All Sections)* |
| Push Live Slot Override (6 Seeded Reasons + Custom Note) | ❌ | ✅ *(`Pending Teacher Ack`)* | ✅ *(`Teacher Verified ✓`)* | ✅ *(`Admin Verified ✓`)* |
| Verify or Revert CR-Submitted Slot Updates | ❌ | ❌ | ✅ *(1-Tap)* | ✅ |
| Post Extra-Class Timing Polls & Pinned Section Notices | Vote / Read | ✅ *(Create/Pin)* | ✅ *(Create/Pin)* | ✅ *(Global Pin)* |
| Request / Accept Faculty-to-Faculty Direct Slot Swap | ❌ | ❌ | ✅ | Override |
| Mark Official Roll-Call Attendance (10-Sec Roll Sheet) | ❌ *(Read-Only)* | ❌ *(Read-Only)* | ✅ | ✅ *(Audit/Edit)* |
| View Individual Student Official Attendance & Personal Records | Own Only | Own Only | ✅ *(Assigned Sections)* | ✅ *(All)* |
| View Section Roster (`AIMLA · 54 joined`) & Aggregate Presence (`48/56`) | ✅ | ✅ | ✅ | ✅ |
| Append / Edit / Restructure / Delete / **Undo** Sections, Slots, Rosters, Holidays | ❌ | Section Notices/Polls | Assigned Slots & Roll-Calls | ✅ *(Full Campus)* |

### 2.2 Mandatory Append / Edit / Delete / Undo Architecture (No Hardcoded Mocks)
Seeded mock sections (`CSCA`, `CSCB`, `CSCC`, `AIMLA`, `AIMLB`, `AIMLC`) and sample schedules exist strictly as **editable database records**, never hardcoded constants:
- **Append (Create)**: Teachers & Admins can add new sections, lab batches, subjects, timetable slots, rooms, holidays, or students at any time.
- **Restructure (Edit/Move)**: Drag, shift, swap, or modify slot timings, rooms, credit/unit weights, or faculty assignments with automatic clash validation.
- **Delete (Soft-Delete First)**: Deleting any section, slot, holiday, roll-call entry, or notice writes a tombstoned soft-delete record rather than immediately destroying relational integrity.
- **Undo (First-Class Action Stack)**: Every destructive or structural mutation in Teacher & Admin views emits an **Action Log Entry** (`action_id`, `actor_id`, `entity_type`, `before_snapshot`, `after_snapshot`, `reverted_at`) powering both an instant **8-second Undo Toast** and a persistent **Recent Changes → Undo History Drawer**.

### 2.3 Strict Section Spaces & Privacy Firewall
- **Visible to All Section Members**: Section roster names/roll badges, total joined count (`AIMLA · 54 joined`), **whole-class aggregate presence** (*"48/56 students present today"*), inbuilt section text/announcement channel, CR polls, and safe lightweight classmate interaction cards (e.g., study ping, shared study resource tag).
- **Strictly Private (Teacher/Admin/Self Only)**: Individual student attendance percentages, individual Present/Absent history, safe-bunk counts, personal routine blocks, and personal contact/profile metadata. API responses for classmate lookups MUST strip all private fields at the backend serialization boundary—never rely on UI hiding alone.

---

## 3. Core System Architecture & V0 Structural Backbone

```mermaid
flowchart TD
    subgraph Entry["Role Entry Wall + Toggleable Demo/Time-Travel Bar"]
        R1["Student"]
        R2["CR / Backup CR"]
        R3["Teacher"]
        R4["Admin"]
    end

    subgraph CoreAPI["V0 Structural Endpoint & Data Backbone (Backend-First Lock)"]
        Auth["Identity & Role Guard"]
        SecMgr["Sections, Batches & CRUD+Undo Engine"]
        TT["Timetable & PDF/Image Draft Parser"]
        LiveBus["Live Status Broadcast & CR Verification Bus"]
        Roll["Official Roll-Call & Attendance Math Engine"]
        Cal["Multi-Calendar, Holidays & Personal Routine"]
        Space["Section Groups, Presence & Polls"]
    end

    subgraph ClientExp["Tactile Modern Studio + 3D + PWA Client"]
        Deck["3D Spatial Now & Next Depth Deck"]
        Grid["Boxy Grid + 3D Flip Attendance Cards"]
        Alarms["Smart Alarm State Machine & Push Engine"]
        Viz3D["3D Solar Horizon + 3D Attendance Viz"]
    end

    Entry --> Auth
    Auth --> SecMgr & TT & LiveBus & Roll & Cal & Space
    LiveBus -->|"Real-Time Push"| Deck & Grid & Alarms
    Roll -->|"Verified Math"| Grid & Viz3D
    Cal -->|"Holidays Auto-Exclude"| Roll & Alarms
```

### 3.1 Stack-Agnostic Core Domain Entities (Locked in V0)

All swarm agents MUST adhere to these canonical entity contracts so V1–V4 never trigger schema-breaking migrations:

1. **`users`**: `id`, `name`, `email_or_handle`, `role` (`student | cr | teacher | admin`), `roll_number` (nullable for faculty), `section_id`, `lab_batch` (`B1 | B2 | ALL`), `academic_mode` (`college | school`), `preferences_json` (feature toggles: `theme`, `enable_3d_orb`, `enable_cultural_moods`, `enable_micro_audio`, `reduced_motion`), `is_deleted`, `created_at`.
2. **`sections`**: `id`, `code` (e.g., `AIMLB`, `CSCA`, `12-A`), `department`, `semester_or_grade`, `batches` (`["B1","B2"]`), `primary_cr_user_id`, `backup_cr_user_id`, `attendance_threshold` (default `0.75`), `is_deleted`.
3. **`subjects`**: `id`, `section_id`, `code`, `name`, `session_type` (`lecture | lab | tutorial | period`), `unit_weight` (default `1` for lecture, `1` or `2` configurable for multi-hour labs), `teacher_id`, `accent_color_token`, `is_deleted`.
4. **`timetable_slots`**: `id`, `section_id`, `subject_id`, `teacher_id`, `day_of_week` (`0–6`), `start_time`, `end_time`, `room`, `lab_batch` (`ALL | B1 | B2`), `source` (`manual | ocr_draft | seeded`), `is_deleted`.
5. **`slot_overrides`** *(Live Change Engine)*: `id`, `slot_id`, `section_id`, `target_date`, `override_type` (`cancelled | delayed | room_shifted | swapped | extra_class`), `reason_code` (`faculty_meeting | delayed_15m | room_shifted | faculty_swap | lab_issue | class_cancelled | custom`), `custom_note`, `new_start_time`, `new_end_time`, `new_room`, `swapped_with_teacher_id`, `created_by_user_id`, `created_by_role` (`teacher | cr | admin`), `verification_state` (`pending_teacher_ack | teacher_verified | admin_verified | reverted`), `verified_by_user_id`, `created_at`.
6. **`faculty_swap_requests`**: `id`, `from_slot_id`, `to_slot_id`, `target_date`, `requester_teacher_id`, `target_teacher_id`, `status` (`pending | accepted | declined | cancelled`), `note`.
7. **`attendance_sessions`** & **`attendance_records`** *(Official Roll-Call Only)*:
   - Session: `id`, `slot_id`, `subject_id`, `section_id`, `lab_batch`, `session_date`, `unit_weight`, `marked_by_teacher_id`, `status` (`conducted | auto_excluded_cancelled | auto_excluded_holiday`).
   - Record: `id`, `session_id`, `student_id`, `present` (`boolean`), `updated_at`.
8. **`calendar_events`**: `id`, `scope` (`campus_global | section | personal`), `section_id` (nullable), `owner_user_id` (nullable), `title`, `event_type` (`holiday | exam | fest | cultural | assignment_deadline | routine_block`), `start_datetime`, `end_datetime`, `cultural_theme_tag` (nullable: `diwali | holi | exam_zen | campus_fest | monsoon`), `excludes_attendance` (`boolean`), `is_deleted`.
9. **`section_space_items`**: `id`, `section_id`, `author_id`, `item_type` (`announcement | chat_note | pinned_notice | timing_poll`), `content`, `is_pinned`, `expires_at`, `poll_options_json`, `poll_votes_json`, `is_deleted`.
10. **`mutation_audit_log`** *(Universal Undo Engine)*: `id`, `actor_id`, `actor_role`, `entity_type`, `entity_id`, `operation` (`append | update | delete | override`), `before_json`, `after_json`, `undone_at`, `created_at`.

### 3.2 Structural API & Real-Time Endpoint Contract (V0)

| Domain | Endpoints / Channels | Core Behavioral Guarantee |
| :--- | :--- | :--- |
| **Identity & Demo** | `POST /api/auth/enter`, `GET /api/me`, `PATCH /api/me/preferences`, `POST /api/demo/switch-role` | Supports real sessions plus optional Demo/Time-Travel mode cleanly isolated behind a mode flag. |
| **Sections & Roster** | `GET/POST/PATCH/DELETE /api/sections`, `GET /api/sections/:id/roster`, `GET /api/sections/:id/presence/today` | Public roster strips all private attendance fields for student callers; Teachers/Admins get full access. |
| **Timetable & OCR** | `GET/POST/PATCH/DELETE /api/timetables/slots`, `POST /api/timetables/parse-upload`, `POST /api/timetables/commit-draft`, `POST /api/timetables/check-conflicts` | Upload returns structured **Draft Review JSON** with confidence flags; nothing mutates the live grid until user confirms commit. |
| **Live Overrides & CR** | `GET/POST /api/overrides`, `PATCH /api/overrides/:id/verify`, `PATCH /api/overrides/:id/revert`, `Realtime: section:{id}:live` | CR posts emit `pending_teacher_ack` immediately; Teacher 1-tap flips to `teacher_verified` and broadcasts over live channel. |
| **Faculty Swaps** | `GET/POST /api/swaps`, `PATCH /api/swaps/:id/respond` | Accepting a swap atomically generates paired `slot_overrides` after clash check. |
| **Official Roll-Call** | `GET/POST/PATCH /api/attendance/sessions`, `GET /api/attendance/student/:id/summary`, `GET /api/attendance/section/:id/aggregate` | Only Teachers/Admins may write sessions; students read verified summaries + real-time mathematical projections. |
| **Calendar & Routine** | `GET/POST/PATCH/DELETE /api/calendar/events`, `GET /api/routine/cushion?date=YYYY-MM-DD` | Campus holidays automatically flag overlapping slots for alarm pause & attendance exclusion; Cushion endpoint computes free gaps. |
| **Spaces & Polls** | `GET/POST/DELETE /api/spaces/:sectionId/items`, `POST /api/spaces/polls/:id/vote`, `PATCH /api/spaces/items/:id/pin` | Supports section announcements, lightweight text, pinned notices, and 1-tap CR timing polls. |
| **Universal Undo** | `GET /api/audit/recent`, `POST /api/audit/:actionId/undo` | Restores `before_json` cleanly and broadcasts compensating live updates to connected clients. |

---

## 4. Core Domain Algorithms & State Machines

### 4.1 Official Attendance & Safe-Bunk Mathematical Engine
For any subject $S$ with minimum required ratio $p$ (default $p = 0.75$, configurable per section/school):
- Let $A = \sum (\text{attended weighted units})$ across all sessions where `status = conducted`.
- Let $T = \sum (\text{total conducted weighted units})$, **strictly excluding** any session marked `auto_excluded_cancelled` or `auto_excluded_holiday`.
- **Current Official Attendance**:
  $$\text{Attendance \%} = \begin{cases} 100\% & \text{if } T = 0 \\ \dfrac{A}{T} \times 100 & \text{if } T > 0 \end{cases}$$
- **Safe Bunks Remaining** (when $\frac{A}{T} \ge p$, max upcoming single-unit classes $b$ skippable while preserving $\frac{A}{T + b} \ge p$):
  $$b_{\max} = \left\lfloor \frac{A}{p} - T \right\rfloor$$
- **Recovery Streak Required** (when $\frac{A}{T} < p$, minimum consecutive upcoming single-unit classes $r$ required to reach $\frac{A + r}{T + r} \ge p$):
  $$r_{\min} = \left\lceil \frac{pT - A}{1 - p} \right\rceil$$
- **What-If Simulator**: Interactive client-side projection (`+k attended` or `+m missed` weighted units) recomputes projected %, risk status (`Safe` / `Borderline < +3%` / `Danger < p`), and recovery streak instantaneously without mutating official Teacher records.

### 4.2 Smart Alarm State Machine
```mermaid
stateDiagram-v2
    [*] --> Scheduled : Slot Loaded (T - 15m default)
    Scheduled --> Shifted : Teacher/CR Delays Slot (Recalculates T_new - 15m)
    Shifted --> Armed : Enters Pre-Class Window
    Scheduled --> Armed : Enters Pre-Class Window
    Scheduled --> AutoMuted : Teacher/CR Cancels Slot
    Shifted --> AutoMuted : Teacher/CR Cancels Slot
    Armed --> AutoMuted : Last-Minute Cancellation Push
    Scheduled --> HolidayPaused : Admin Marks Global Holiday
    Armed --> Ringing : Clock == Alarm Time (Chime + Push)
    Ringing --> Dismissed : Student Dismisses / Snoozes
    AutoMuted --> Scheduled : Teacher Reverts Cancellation
```

### 4.3 PDF / WhatsApp Image → Boxy Timetable Draft Pipeline
1. User uploads a photo/screenshot/PDF of a section timetable.
2. Free-tier extraction parses grid cells into candidate `{ day, start_time, end_time, subject_name, room, teacher_hint, lab_batch, confidence }`.
3. **Mandatory Draft Review Screen**: Low-confidence cells highlight subtly in warm amber; user can add, edit, merge lab blocks, or delete rows before clicking **Confirm & Publish to Section**.
4. Graceful manual fallback is always one click away if an uploaded image is unreadable.

---

## 5. Warm Editorial × Spatial Frosted Glass Design System, Three.js Craft & UI Harness

### 5.1 Visual Identity, Breathing Room & Executable Harness
- **Art Direction**: **Warm Editorial × Spatial Frosted Glass Studio** (inspired by Apple/Arc Liquid Clarity grounded in warm, adult campus tones) — airy warm-ivory light mode (`oklch`) paired with a deep warm obsidian-charcoal dark mode (never `#000000` neon slop). Primary floating panels, navigation pills/docks, modals, and focus cards use calibrated frosted glass (`backdrop-filter: blur(14–18px) saturate(160%)`) with crisp **1px luminous specular rims**, generous organic radii (`16–24px`), and soft diffused shadows.
- **Anti-Boxiness & Responsive Shell**: Generous desktop outer gutters (`>= 40px`, centered `max-w-1240px`), open borderless week-column gutters (reserving crisp structured slot tiles *exclusively* inside the timetable schedule grid), a single slim mobile top bar (`<= 64px`) paired with a floating glass **Bottom Tab Dock**, a day-focused mobile timeline with zero clipped carousel peeks, and a **collapsible floating Demo & Time-Travel pill**.
- **Strictly Banned**: Generic purple-to-cyan neon gradients, heavy nested hairline box soup, stacked mobile utility chrome walls, illegible unbacked text over WebGL, childish stickers/clipart, `transition: all`, and uncalibrated bouncing animations.
- **Executable Harness Contract**: Every frontend and QA worker MUST obey [apps/web/AGENTS.md](apps/web/AGENTS.md) and load the matching lane reference from [.agents/skills/campus-ui-craft/SKILL.md](.agents/skills/campus-ui-craft/SKILL.md).
- **Typography & Precision**: Editorial display headings + crisp humanist UI body + monospace `tabular-nums` with fixed widths on every countdown clock, attendance %, and roll number so digits never jitter.

### 5.2 All 7 Locked 3D, Motion & Cultural Craft Layers
| Visual Layer | Exact UX Behavior | Performance & Accessibility Guardrail |
| :--- | :--- | :--- |
| **1. Cursor-Reactive Glass & 3D Flipping Subject Cards** | Pointer-tracked specular glass sheen (`--mx`/`--my` CSS vars, zero React re-renders) and gentle desktop hover tilt (`<= 6deg`); clicking a subject tile executes a crisp 180° 3D flip revealing Official Attendance %, Safe Bunks, Recovery Streak, and What-If controls on the back. | Fine-pointer desktop only (`@media (pointer: fine)`); pure GPU-composited `transform`/`perspective`; instant cross-fade fallback when `prefers-reduced-motion` is active. |
| **2. Framer Motion `layoutId` & Expressive Springs** | Shared-element `layoutId` sliding pills across nav docks, day chips, and filters + snappy physics springs (`140–240ms`, tightly damped) morphing tile geometry and elevation as a slot transitions `Upcoming → Live Now → Shifted / Cancelled`. | Explicit `transition-property` lists only; zero input blocking; never `transition: all`. |
| **3. Spatial "Now & Up Next" Focus Stage** | Airy hero focus card displaying today's active/upcoming class directly over the ambient canvas with live progress bar; swipe/click scrolls the day cleanly (full-width on mobile with zero clipped side peeks). | Zero per-frame React re-renders; smooth keyboard & swipe navigation. |
| **4. Real Three.js Ambient Solar Sky & Horizon** | Lightweight Three.js WebGL scene fixed behind frosted glass (`z-index: 0`, `pointer-events: none`), shifting warm sunrise / clear midday / terracotta lab dusk / calm obsidian study night across campus or simulated time. | DPR capped (`<= 2`), paused when tab hidden, full WebGL `.dispose()` cleanup, toggleable in Settings with crisp static CSS fallback under `prefers-reduced-motion`. |
| **5. Interactive Three.js 3D Attendance Visualization** | Lazy-loaded rotatable Three.js 3D subject pillar / orbital health model inside the Attendance view comparing safe (`≥75%`) vs. borderline/at-risk subjects spatially with click selection. | Lazy-loaded only when opened; crisp 2D tabular/chart fallback when 3D is toggled off or on low-power / reduced-motion devices. |
| **6. Cultural & Campus Seasonal Mood Accents** | Respectful, subtle color/ambient accents linked to the Multi-Calendar (*Diwali warm brass hairline glow*, *Holi soft pigment strip*, *Exam-Week Zen monochrome focus*, *Campus Fest countdown pill*). | Strictly understated, adult, and 100% toggleable in Settings. |
| **7. Rolling Odometer Counters & Studio Micro-Audio** | Odometer digit rolls on discrete transitions (minutes left, attendance %, safe bunks) + optional synthesized soft studio chime on live updates, flips, and alarms. | Never mount rolling drums on 60fps continuous streams; audio muted by default until user enables sound/alarms. |

---

## 6. Locked 5-Stage Non-Breaking Version Ladder (`V0 → V4`)

> [!CAUTION]
> **HARD RULE — STRICT SINGLE-VERSION ISOLATION (NO CROSS-VERSION PARALLELISM)**:
> - **NEVER** run `V1`, `V2`, and `V3` in parallel. Only **ONE** version may be active at a time (`V0` → complete & verify → `V1` → complete & verify → `V2` → complete & verify → `V3` → complete & verify → `V4`).
> - Inside `/swarm` (from `V1` onward), parallel workers work **strictly on modules belonging to the single currently active version only**—any task belonging to a future version is strictly out of scope until the user approves the current version's Exit Gate.

Every version MUST pass its **Exit Gate** before unlocking the next. No version modifies or breaks contracts locked in earlier versions.

### Stage V0 — Structural Backend & Data Contract Lock *(Build First)*
- **Scope**: Complete data models (all 10 canonical entities), full REST + real-time endpoints, seeded editable campus data (`CSCA/B/C`, `AIMLA/B/C`, sample teachers, CRs, roll rosters including *Puskar Mishra*), **Append/Edit/Delete/Undo** engine, conflict detector, and attendance math service.
- **Exit Gate**: Automated API contract test suite passes 100% (CRUD + Undo + Privacy field-stripping + Attendance math unit tests + Live broadcast event test).

### Stage V1 — Nominal Live Core + Signature Tactile UI *(The "Craziest V1" Loop)*
- **Scope**:
  - Role Entry Wall (`Student` / `CR` / `Teacher` / `Admin`) + toggleable **Presentation Demo & Time-Travel Switcher**.
  - Section & Roll No. onboarding (`AIMLB`, Batch `B1/B2`) + Two-Path Timetable Creation (**Structured Builder** + **PDF/Image Upload → Draft Review → Shared Section Seed**).
  - **Boxy Weekly Grid** + **3D Spatial "Now & Up Next" Depth Deck** + **3D Tilting Subject Cards** + **M3 Expressive Spring Morphs** + **Rolling Odometer Timers** + Warm Light / Dark Mode.
  - **Live Teacher 1-Tap Status Broadcast (6 Seeded Reasons + Custom Note)** & **CR Bridge Controls (`Pending Teacher Ack` → 1-Tap `Teacher Verified ✓`)** updating student screens live.
  - Teacher/Admin **Append, Edit, Delete & Undo** toast + history drawer wired to V0.
- **Exit Gate**: Live browser audit across desktop (`1440×900`) and mobile (`390×844`); zero console errors; verified real-time Teacher/CR → Student mutation and Undo rollback.

### Stage V2 — Spatial Glass Shell Refresh, Official Attendance, Smart Alarms & Three.js 3D Data
- **Scope**:
  - **Spatial Frosted Glass Shell Redesign** (obeying `apps/web/AGENTS.md` + `.agents/skills/campus-ui-craft/`): Warm Ivory/Obsidian glass tokens, generous desktop outer gutters (`>= 40px`) + floating glass module nav, airy borderless week-column gutters, slim mobile top bar (`<= 64px`) + floating glass Bottom Tab Dock + day-pill timeline, full-width swipeable focus cards (zero clipped peeks), collapsible floating Demo & Time-Travel pill, and cursor-reactive specular glass + Framer Motion `layoutId` pills.
  - **Fast 10-Second Official Teacher Roll-Call Sheet** (sorted by Roll No., "All Present" quick-toggle).
  - **3D Flip-to-Reveal Subject Attendance Card** (verified %, Safe Bunks, Recovery Streak, lab unit weights, What-If simulator, auto-excluded cancellations/holidays).
  - **Auto-Smart Alarms, Push Reminders & Studio Micro-Audio** obeying the Alarm State Machine (auto-mute/shift on cancellations, delays, holidays).
  - **Multi-Calendar (Today / Weekly / Monthly Holidays & Exams)** + **Shovel-Style Free-Time Cushion** & Personal Routine Overlay.
  - **Real Three.js Live Solar Sky Horizon** (ambient background behind frosted glass) + **Lazy Interactive Three.js 3D Attendance Pillar/Orbital Visualization** + Settings Feature Toggles (`enable_3d_orb`, `enable_micro_audio`, `reduced_motion`).
- **Exit Gate**: Verified end-to-end Teacher Roll-Call → Student 3D Flip Math accuracy, cancellation auto-mute alarm test, Three.js 60fps & reduced-motion fallback check, and quantitative layout audit (`desktop_outer_gutter_px >= 40`, `mobile_top_chrome_height_px <= 76`, `0` clipped peeks, `0` console errors).

### Stage V3 — Campus Ecosystem, Multi-Section Depth, Cultural Soul & School Mode
- **Scope**:
  - **Multi-Section Teacher Command Grid** (`CSCA/B/C` & `AIMLA/B/C` unified view + clash prevention) & **Faculty-to-Faculty Direct Slot Swap**.
  - **Admin Campus Control Hub** (manage sections, appoint CR + Backup CR, publish global holidays/exams, full Undo history).
  - **Section Groups & Privacy-Safe Spaces** (`AIMLA` roster count, *"48/56 present today"* aggregate badge, lightweight section text/notices, **CR Extra-Class Timing Polls**, pinned notices, safe classmate cards with verified privacy firewall).
  - **Cultural & Campus Seasonal Mood Accents** (Diwali, Holi, Exam-Week Zen, Campus Fest—toggleable).
  - **School Mode Toggle** (adapts labels to *Period*, *Class 12-A*, homework/routine focus while preserving mature aesthetic).
  - Comprehensive cross-device debugging, messy-upload edge cases, and multi-pass UI slop purge.
- **Exit Gate**: Zero critical/medium bugs across all 4 roles; privacy audit proves students cannot read peers' personal records; School Mode & Cultural Accents toggle cleanly.

### Stage V4 — Installable PWA & 100% Free Live Deployment
- **Scope**:
  - Full **Installable PWA** manifest, icons, service worker offline shell, and push/alarm permission UX on mobile & desktop.
  - End-to-end live deployment on **100% free-tier infrastructure** (public frontend URL + live backend endpoints + persistent free database + free-tier timetable parser).
  - Final live production walkthrough covering Student, CR, Teacher, and Admin flows (both Presentation Mode and Production Mode) for OS Assignment submission.
- **Exit Gate**: Public URL loads cleanly on desktop & mobile, installs as a standalone PWA, passes live multi-role end-to-end test, and incurs \$0 cost.

---

## 7. Swarm Agent Handoff & Parallelization Map

When you initiate `/swarm` after locking the free tech stack, assign workers cleanly along these non-overlapping ownership boundaries so no two agents edit conflicting layers:

| Swarm Worker Role | Owns (Clear Boundaries) | Primary Active Versions |
| :--- | :--- | :--- |
| **`backend-architect`** | V0 canonical schemas, REST APIs, seeded editable data, Universal Undo (`mutation_audit_log`), strict privacy serializers, conflict engine, attendance math service, OCR/PDF parse endpoint. | V0 (Lead), V1–V3 (Support) |
| **`realtime-alarms-eng`** | Live WebSocket/SSE broadcast bus (`section:{id}:live`), CR `Pending → Verified` state transitions, Smart Alarm State Machine, Web Push + Service Worker + PWA offline shell. | V1, V2, V4 |
| **`ui-craft-engineer`** | Tactile Modern Studio OKLCH design tokens (Light/Dark), Role Entry Wall, Boxy Timetable Grid, Draft Review UI, Teacher 10-sec Roll-Call, Admin CRUD+Undo Hub, Section Spaces, School Mode, Demo/Time-Travel Bar. | V1, V2, V3 |
| **`3d-motion-specialist`** | M3 Expressive spring physics & shape morphs, 3D Tilting & Flipping Subject Cards, 3D Spatial "Now & Next" Depth Deck, 3D Solar Sky Horizon, Interactive 3D Attendance Viz, Rolling Odometers, Micro-Audio, Cultural Moods, 60fps & reduced-motion tuning. | V1, V2, V3 |
| **`qa-release-auditor`** | Automated API/math/privacy test suites, multi-pass live browser screenshot audits (`1440×900`, `1024×720`, `390×844`), zero-cost deployment verification, and final `walkthrough.md`. | V0–V4 (Every Exit Gate) |

---

## 8. Future Campus Product Evolution (Post-V4 Roadmap — Beyond OS Assignment)

> [!NOTE]
> **Strict Scope Boundary**: Everything in Section 8 is **explicitly post-V4**—it is **NOT** part of the OS Assignment presentation or the `V0 → V4` build. It is documented here so that the `V0` core architecture stays **100% forward-compatible** and turns cleanly from an OS project into a living, campus-wide student operating system without breaking any existing modules.

### 8.1 The "Pixel Campus Lounge" (Mario-Style Cross-Branch Social Hub)
A subtle, opt-in **Pixel Lounge Toggle** lets students switch from their calm Tactile Modern Studio timetable into a playful, retro **2D/Isometric Mario-style Pixel Campus Floor** connecting every branch and section (`CSCA`, `CSCB`, `CSCC`, `AIMLA`, `AIMLB`, `AIMLC`, etc.) in one shared space:

1. **Interactive Cross-Section Map & Live Status Pulse**:
   - Every section appears as a distinct pixel room/door/button on the campus floor.
   - Tapping another section (e.g., an `AIMLA` student checking `AIMLB` or `CSCC`) surfaces a **live, read-only public pulse** powered directly by the core timetable engine:
     - *"In OS Lecture · 22m remaining"*
     - *"Free Period / Time Cushion · 12 students hanging out"*
     - *"2 PM Class Cancelled · Open Lounge Window"*
2. **Consent-First Cross-Branch Friend & "Talking Stage" Requests**:
   - Inside a section's pixel card, students can search and discover opt-in peers across branches (the **Section 2.3 Privacy Firewall** stays 100% enforced—private attendance, roll history, and personal routines remain invisible to peers).
   - Tapping a student sends a **Connect / Talk Request** → the other student receives an instant notification (*"Puskar (AIMLB) wants to connect"*).
   - Direct messaging and room invites unlock **only after explicit Approval** (with instant mute/block/opt-out controls).
3. **Cross-Branch Custom Squads & Multi-Invite Rooms**:
   - Once approved, students can create temporary or persistent cross-branch lounges (*"AIMLA + CSCA + AIMLB Free-Period Room"*) and pull in multiple friends with one-tap invites.
4. **Seeded Browser `.io` Mini-Games (Free-Period / Boredom Mode)**:
   - Inside any Pixel Room, students hanging out during breaks or cancelled lectures can launch **lightweight, zero-cost, pre-seeded browser `.io` / arcade mini-games** right alongside live room chat:
     - *Pixel Territory / Snake Arena* (real-time lightweight canvas `.io`)
     - *Quick Campus Trivia / CS & AIML Blitz*
     - *Sketch & Guess / Word Rush*
     - *2-Player Rapid Duel* (Connect-4, Reaction Clash, Tic-Tac-Toe)
   - **Smart Academic Guardrail**: If a player's next class alarm triggers (T-10 min), a non-intrusive HUD banner nudges them back to their live timetable so the lounge enhances campus life instead of causing missed classes.

### 8.2 Zero-Breakage Forward-Compatibility Hooks (Preserved in V0)
To ensure `V5+` snaps cleanly onto `V0–V4` with **zero destructive migrations**, `V0` preserves three lightweight extension seams:
- **Opt-In Presence Flag**: `users.preferences_json` already reserves `allow_cross_branch_discovery` (defaults `false` until V5+).
- **Reusable Live Section Status Resolver**: The same backend service computing *"Now & Next"* for a student's own dashboard cleanly exposes a public, privacy-stripped summary (`{ section_code, current_state, active_subject_label, ends_at, online_lounge_count }`) for cross-section room buttons.
- **Purely Additive V5+ Entities & Channels**: Future social & game features will only *add* new tables (`friend_requests`, `cross_branch_rooms`, `room_messages`, `seeded_game_sessions`) and isolated realtime channels (`campus:lounge:{roomId}`, `campus:game:{sessionId}`), leaving all core timetable, attendance, alarm, and undo tables untouched.

---

## Blueprint Lock Status

> [!IMPORTANT]
> **STATUS: LOCKED (Planning Phase Complete — Ready for V0 Kickoff)**
> - Approved on `2026-12-04`.
> - All 4 roles (`Student`, `CR + Backup CR`, `Teacher`, `Admin`), CRUD+Undo contracts, privacy boundaries, 3D/M3 Expressive visual craft layers, `V0 → V4` non-breaking version gates, Swarm ownership lanes, and `Section 8` Post-V4 forward-compatibility hooks are **frozen**.
> - **Next Action (when user initiates execution)**: Propose & confirm the 100% free technical stack and build **Stage V0** first (see [EXECUTION_PLAYBOOK.md](EXECUTION_PLAYBOOK.md)).

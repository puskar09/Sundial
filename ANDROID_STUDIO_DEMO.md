# Sundial — Android Studio Demo Guide

Open and run **Sundial** directly inside **Android Studio** (Emulator or USB Android phone) with full Spatial Frosted Glass UI, Three.js Solar Sky Horizon, native PDF/PNG timetable upload, Dual-Engine Parsing Agent, and Turso-backed Sign In / Sign Up security lock.

---

## 1. Open & Run in Android Studio (3 Steps)

1. Launch **Android Studio** (Ladybug / Meerkat or newer — bundles JDK 17+ and Android SDK automatically).
2. Click **Open** and select the Android Gradle project folder:
   ```text
   apps/web/android
   ```
3. Wait ~30 seconds for Gradle Sync to finish, pick any Android Emulator (e.g. Pixel 8 / API 34+) or connected USB phone, and press the green **Run (▶)** button.

*(Sundial's **Solar Horizon Arc** launcher icon and pre-built production bundle wired to `https://sundial-api-gqsp.onrender.com` are already synced inside `apps/web/android/app/src/main/assets/public/`.)*

### Re-Syncing After Future Web Edits
Whenever you edit anything in `apps/web`, re-sync into Android Studio with:
```powershell
cd apps/web
$env:VITE_API_URL = "https://sundial-api-gqsp.onrender.com"
pnpm android:sync
```
*(Or point to a local backend on the Android Emulator with `$env:VITE_API_URL = "http://10.0.2.2:3001"`.)*

### Building a Shareable APK in Android Studio
- Menu: **Build → Build Bundle(s) / APK(s) → Build APK(s)**
- Output APK: `apps/web/android/app/build/outputs/apk/debug/app-debug.apk`

---

## 2. Teacher Demo Script (Step-by-Step)

### A. Secure Database Locking (Sign Up & Sign In)
1. **Sign Up**: Tap **Sign Up** → create a new student account (e.g. name, email, password, section `AIMLB`, batch `B1`).
   - Saved atomically into **Turso cloud database** (`users` + `user_credentials`) with `scrypt` password hashing and a DB-level case-insensitive `UNIQUE` index (`idx_users_active_email_lower`).
2. **Duplicate Protection**: Trying to re-register the same email (even in uppercase) immediately returns **`409 Conflict`**.
3. **5-Strike Database Account Lockout**: Enter a wrong password 5 times in a row → the account locks in Turso for **15 minutes** (`HTTP 423 Locked`), blocking even valid passwords until the lock expires.

> **To enforce strict Sign In / Sign Up only (hide 1-tap Demo cards) on your live Render server**:
> Open Render Dashboard → `sundial-api` → **Environment** → set `DEMO_MODE=false` → Save Changes.

### B. Student PDF / PNG Timetable Upload + Parsing Agent
1. Sign in as any **Student** (newly signed up or `puskar.mishra@campus.edu` / `campus123`).
2. Tap **Import PDF / PNG** on the Timetable screen.
3. Choose any college timetable **PDF** or **PNG/JPG screenshot** (or paste a 2D college grid) and tap **Parse into draft**.
4. Watch the **Timetable Parsing Agent** run:
   - **Engine 1 — Gemini Vision Agent** *(optional free upgrade)*: If you add a free `GEMINI_API_KEY` (from https://aistudio.google.com/apikey) in Render's Environment Variables, Sundial sends the PDF/PNG directly to `gemini-2.5-flash` to read messy multi-column grids natively.
   - **Engine 2 — Local 2D-Grid OCR Agent** *(always active, \$0, zero API keys)*: Uses `pdfjs-dist` + `tesseract.js` + 2D matrix column detection and automatic afternoon 12h→24h normalization (`01:30-02:30` → `13:30-14:30`).
5. Review/edit any amber low-confidence cells and tap **Save / Commit** — Sundial saves the parsed classes directly to your personal timetable in Turso and immediately updates your Weekly Grid, Now & Next deck, and Auto-Smart Alarms!

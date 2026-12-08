# Sundial — \$0 Free-Tier Live Deployment Guide

Deploy **Sundial** end-to-end with **\$0 cost** and **zero credit card required** using:
- **Database**: [Turso Free](https://turso.tech) (libSQL / SQLite — 9 GB free storage, up to 500 databases)
- **Backend API + Live SSE**: [Render Free](https://render.com) (Node.js Web Service via [`render.yaml`](./render.yaml))
- **Frontend Installable PWA**: [Vercel Hobby](https://vercel.com) (Vite static PWA via [`vercel.json`](./vercel.json))

---

## 1. Create Free Database (Turso — 2 minutes)

1. Sign in to [turso.tech](https://turso.tech) with GitHub and create a database named `sundial`.
2. Copy your:
   - **`DATABASE_URL`**: `libsql://sundial-<your-handle>.turso.io`
   - **`DATABASE_AUTH_TOKEN`**: generate a Read/Write database token.

*(Migrations and initial 6-section campus seed run automatically and idempotently on first server boot.)*

---

## 2. Deploy Backend API (Render Free — 2 minutes)

1. Open [dashboard.render.com](https://dashboard.render.com) → **New +** → **Blueprint**.
2. Connect your GitHub repository (`https://github.com/puskar09/Sundial`).
3. Render automatically reads [`render.yaml`](./render.yaml) and creates `sundial-api` on the **Free** plan.
4. Enter the three prompted environment variables:
   - `DATABASE_URL` = your Turso `libsql://...` URL
   - `DATABASE_AUTH_TOKEN` = your Turso token
   - `CORS_ORIGIN` = your Vercel frontend URL once created (e.g. `https://sundial.vercel.app`)
5. Verify health once live:
   ```text
   GET https://<your-render-service>.onrender.com/api/health
   ```

---

## 3. Deploy Frontend Installable PWA (Vercel Hobby — 1 minute)

1. Open [vercel.com/new](https://vercel.com/new) and import `puskar09/Sundial`.
2. Vercel automatically detects [`vercel.json`](./vercel.json) (`apps/web/dist` output + PWA `sw.js` & `manifest.webmanifest` headers).
3. Add **one** Environment Variable:
   - `VITE_API_URL` = `https://<your-render-service>.onrender.com` *(no trailing slash, no `/api`)*
4. Click **Deploy**, then copy your `https://<your-app>.vercel.app` URL back into Render's `CORS_ORIGIN` env var (no trailing slash).

---

## 4. Presentation Mode vs Production Mode

Toggle `DEMO_MODE` in Render environment variables at any time:

- **`DEMO_MODE=true`** *(Presentation / Demo Mode — default for OS Assignment demos)*:
  - Enables 1-tap Role Entry Wall (`Student`, `CR`, `Teacher`, `Admin`), floating Demo Role Switcher, Time-Travel clock (`09:15`, `10:42`, `11:05`, `14:00`), and Reset Demo Data.
- **`DEMO_MODE=false`** *(Strict Production Mode)*:
  - Disables all demo endpoints (`/api/demo/*` return `403`) and enforces real email + `scrypt` password authentication with single-use SSE tickets.
  - Seeded accounts (default password: **`campus123`**):
    - **Student (`AIMLB`, Batch B1)**: `puskar.mishra@campus.edu`
    - **Primary CR (`AIMLB`)**: `aarav.verma@campus.edu`
    - **Backup CR (`AIMLB`)**: `diya.sen@campus.edu`
    - **Teacher (Operating Systems)**: `r.sharma@campus.edu`
    - **Campus Admin**: `admin@campus.edu`

---

## 5. Installing Sundial as a Standalone App (PWA)

- **Desktop (Chrome / Edge)**: Open your live URL and click **Install Sundial App** inside **Settings → Sundial App & Offline Shell** (or the install icon in the browser address bar).
- **Android (Chrome)**: Tap **Install Sundial App** in Settings or **Menu (⋮) → Install app**.
- **iOS (Safari)**: Tap **Share → Add to Home Screen** — Sundial installs with the full **Solar Horizon Arc** icon and translucent status bar.

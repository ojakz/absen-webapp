# AGENTS.md — Presensi (absen-webapp)

> Read this file before starting any task in this repo. It is the standing
> context for every coding agent (Codex, Claude Code, OpenCode) working on
> this project. Per-task briefs stay short: task + what not to touch + how
> to verify. Do not re-ask what is written here.

## Project

- **What it is:** web attendance app for PDAM Tirta Ogan (preview / prototype,
  portfolio piece). Employees clock in/out with a selfie; admin sees recap,
  approves corrections and leave requests.
- **Live:** https://tes-presensi-pdam.pages.dev
  (old domain https://presensi-8g1.pages.dev still exists — do not use it.)
- **Repo:** `ojakz/absen-webapp` (private, branch `main`).
- **Stack:** one plain HTML/CSS/JS file (`index.html`), no framework, no
  build step. Backend: Supabase project `presensi-coba` (ap-northeast-1):
  Postgres + Auth + Storage bucket `selfie` (private). Hosting:
  Cloudflare Pages (static).
- **Owner:** Jack. Planner/reviewer is Carla (chat). The coding agent is
  the hands in VS Code; Carla deploys.

## How to work

1. **Grill first, build after.** For any change bigger than a typo, ask
   Jack one question at a time (with a recommendation each time) until the
   spec is agreed — before editing anything. Grill-me is an instruction
   pattern, not a model feature; it works the same in Codex, Claude Code
   and OpenCode. **Exception:** when a task brief explicitly says "do not
   ask questions", follow the brief — the grill step is already done in
   chat, and each question costs a request on a metered plan.
2. **One small task at a time.** One feature / one fix per task, then test,
   then commit. Never build 13 things in one go.
3. **Git checkpoint first.** `git commit` before a big change, review the
   `git diff` before every commit, commit after each green step.
4. **Verify before claiming done.** Extract the `<script>` from
   `index.html` and run `node --check` on it. Then check the live site
   (Carla deploys — see below) and confirm the behaviour in the browser.
   A login-page check alone is not proof a flow works.
5. **Test GPS on a real phone.** The cloud browser has no geolocation;
   GPS text in the selfie modal cannot be verified there. Laptop GPS is
   Wi-Fi/IP guessing (city-level) — never trust a laptop distance reading.

## Architecture (as of 30 Nov 2026)

- `index.html` holds **all** views as tab-switched divs: Beranda
  (clock in/out + leave form), Riwayat, Notifikasi, Admin. There is no
  router and no separate page file yet.
- CSS and JS are inline in the same file. Supabase session persists in
  the browser, so moving between pages later will not log the user out.
- **The split is underway (v1, Dec 2026), one page at a time:** stage 1
  extracts the inline CSS/JS into `styles.css` + `app.js` (all four tabs
  stay in `index.html`); then one page per stage (Riwayat, Notifikasi,
  Admin), each verified working and committed before the next. Target
  shape: `index.html` (Beranda), `riwayat.html`, `notifikasi.html`,
  `admin.html`, plus shared files. Login stays on `index.html`; other
  pages redirect there when there is no session (keeps the Google
  sign-in redirect URLs in Supabase unchanged). Scripts are classic
  (no ES modules), in this order: Supabase CDN, `app.js`, then the page
  script. Tab-switch logic that ran on click (Notifikasi cleanup,
  reload-on-click) must run on page load in the split pages. Cloudflare
  Pages serves `riwayat.html` as `/riwayat` — nav active-link highlight
  must handle both forms, and `/` for home. Service worker cache is
  `presensi-v4` (bumped from v3 so old clients drop stale files).
- Palette: `#0284c7` (light) / `#7dd3fc` (dark). No green except amber
  warning / red danger as semantic colours. Mobile-first: single column,
  desktop expands at 760px.
- PWA is live: `manifest.webmanifest` + `sw.js` (v3, HTML network-first).
  Install buttons use `beforeinstallprompt`, with a manual-steps fallback.

## Flags — do not change without Jack's explicit decision

- `TEMP_FULL_FLEX = true` — preview mode: clock in/out any day, any time,
  no late / short-hours status. **No revert deadline** — it stays until
  Jack says revert. Revert by editing this flag to `false` in the
  current file. **Never** redeploy the pre-temp backup
  (`presensi-v2-2026-10-31-pre-temp.html`) — it predates the favicon.
- `GPS_HARD_GATE = true` — clock in/out is **rejected** when the phone's
  GPS is detected outside the employee's office radius (turned on by Jack
  30 Nov 2026 12:51 WIB; before that it was flag-only). If no location
  can be obtained at all (GPS off / permission denied), clock in/out
  still saves without location — so an honest employee is never locked
  out by a GPS failure.
- Radius is **100 m for every office** (since 30 Nov 2026). Fallback
  office when an employee has none assigned: Kantor Pusat PDAM Tirta
  Ogan, `-3.2411125, 104.6831406`.
- GPS is an audit trail, not spoof-proof: coordinates come from the
  phone, mock location can fake them. Only a native app could detect
  that. Never present GPS as proof against deliberate spoofing.

## Data model (see `supabase-schema.sql`)

- `allowlist` — who may register (email, name, `position`, `role`,
  `office_id`). Admin registers first; employee self-registers
  (Google, email must match). Admin never holds passwords.
- `profiles` — per-employee profile, mirrors allowlist (`role`,
  `position`, `office_id`); `ensureProfile` syncs `office_id` from the
  allowlist on every login.
- `work_locations` — offices: Kantor Pusat PDAM Tirta Ogan
  (-3.2411125, 104.6831406), IPA Indralaya (-3.2305, 104.7052),
  IPA Tanjung Raja (-3.1804, 104.6501); all radius 100 m. Admin manages
  them in the Admin tab; delete is blocked while employees are assigned.
  RLS: admin-all + authenticated-read.
- `attendance` — one row per employee per day; `clock_in/out`,
  `clock_in/out_photo_path`, `clock_in/out_lat/lng/distance_m/
  accuracy_m`, `office_id`, `day_status`, `total_hours`.
  `day_status` has no check constraint — leave values fit.
- `correction_requests` — forgot-clock-out fix: next-day in-app notice +
  request, admin approve/reject; approved rows are flagged
  `corrected via request` with an audit log. A rejected correction
  leaves the attendance row unchanged; the employee resubmits.
- `notifications` — forgot-clock-out notices. Rule: a notice is deleted
  when its attendance row already has a clock-out (cleanup runs when
  the Notifikasi tab loads, and admin approve/reject reloads the list).
  Clicking the Notifikasi tab reloads the list.
- `leave_requests` — Izin / Sakit / Istirahat, one full day per request
  (form on Beranda: type + date + reason). Admin approves/rejects in the
  Admin tab. Approval inserts an attendance row with `day_status` = type
  (no clock-in/out); that day shows a badge in history/recap/CSV, the
  Beranda clock button is disabled ("Hari ini: Izin"), no
  forgot-clock-out notification is created, and the day can't be
  corrected. Guards: duplicate pending/approved request for the same
  date is blocked; a day that already has a clock-in can't be approved
  as leave. "Istirahat" is treated as a full rest day, not a mid-day
  break (Jack has not confirmed otherwise).
- Roles in the app today: `admin` and `employee` (column `role`).
  `position` (jabatan) is display-only; access always follows `role`.
  A 5-role PDAM draft (Super Admin, Direktur, Kepala Unit, Staff HR,
  Pegawai) is in `docs/roles-draft.md` — draft only, not implemented.
- Flextime spec (when `TEMP_FULL_FLEX` is off): 08:00–16:00, start
  08:00–09:00, 8 h required; Mon–Fri. Selfie required on in AND out.
  Selfies are compressed to 640 px JPEG 0.78 (~26 KB each).

## Do not delete / do not touch

- Test rows **31 Oct 2026 and 2 Nov 2026** (+ the 2 Nov correction
  request): Jack said KEEP them. The 4 Nov row is real data
  (`lengkap`, corrected, clock-out 18:31 WIB).
- Never commit `service_role` key, DB password, token or `.env`. Never
  paste `.env`, tokens or passwords into any AI prompt — including free
  endpoints, which commonly log prompts. The Supabase publishable key
  in `index.html` is client-side by design; still keep the repo private.
- The predecessor HRIS/Flutter repos (`ojakz/hris-pdam-try`,
  `ojakz/absen-mobile-try`) are a separate project with their own
  workflow; do not mix their rules in here. Their dump `hr_core.sql`
  contains 98 real access tokens — never commit or paste it.

## Deploy (Carla deploys — the agent does not)

- Cloudflare Pages Git auto-deploy is **OFF**. After push, tell Jack /
  Carla to deploy; deploy script is
  `~/workspace/presensi-v2/deploy_pages_builtin.py` (Carla's side).
- After a deploy, the live edge can serve the previous build for ~1 min
  and browsers can cache old HTML — verify with a cache-buster URL
  (`?v=...`) / hard refresh and compare live md5 with local, not with
  the deploy script's exit code (it can report failure after the deploy
  already landed).
- Binaries must be committed after cloning: `favicon.png` and
  `icon-192.png` (snapshot pushes are text-only and drop them).
  The repo README explains the clone + icon step.

## Supabase free tier (verified with real data, 30 Nov 2026)

- Free is enough for 70–80 users for now: ~26 KB selfies →
  80 users × 2/day × 22 days ≈ 3,520 photos/month ≈ 90 MB/month;
  1 GB storage fills in ~11 months if photos are never deleted.
  DB rows ~1,760/month (trivial vs 500 MB); 80 MAU vs 50,000 free.
- The 7-day inactivity pause stops being a risk once people clock in
  daily; if it pauses, restore from the Supabase dashboard — data
  stays intact (last restore: 23 Nov 2026).
- Pro ($25/mo) becomes worth it when storage nears 1 GB, or sooner if
  PDAM wants daily backups (free has none). Free-forever alternative:
  auto-delete photos older than ~90 days (peak ~270 MB), keep text
  records forever.

## Open items (as of 30 Nov 2026 — re-check before acting)

- **Holiday calendar: not built.** The app only treats Sat/Sun as
  non-workdays, so a weekday national holiday is still treated as a
  workday. Agreed direction (proposal delivered 30 Nov, Jack has not
  picked yet): admin-managed `holidays` table (date + name) with a small
  manager in the Admin tab; on a holiday Beranda shows
  "Hari libur: <name>" with the clock button disabled, recap marks the
  day Libur, and leave requests for a holiday are rejected. Seed with
  the official SKB 3 Menteri list (remaining 2026: Thu 24 Dec cuti
  bersama Natal, Fri 25 Dec libur nasional Natal; 2027 list is
  published — 18 libur nasional + 8 cuti bersama) and let the admin
  correct/add company leave. Ask Jack whether cuti bersama counts as
  a non-workday in the app before seeding it as one.
- **HRIS scope: undecided.** Jack asked (30 Nov) whether this app can
  grow into an HRIS. Open question: employee data + leave only, or
  through payroll and SPPD too. Do not build payroll/SPPD until he
  decides. Employee master data (employees, units, jabatan) already
  exists in the predecessor HRIS dump and can be imported, not retyped.
- **Notification proof test: pending.** Fake row for 27 Nov 2026
  (clock-in 08:30, no clock-out) was created for Jack to test live:
  login → Notifikasi shows it → submit correction (17:00,
  "Tes notifikasi") → admin approves → notice should disappear
  without a page reload. Do not delete the fake row until he confirms
  the test.
- **Andi's leave request: pending.** Andi Pratama submitted Izin for
  Wed 2 Dec 2026 ("Tes pengajuan izin — Andi"), status Pending in the
  Admin tab for Jack to approve/reject.
- **Favicon:** Jack said "nanti aja" (30 Nov) — add `favicon.png` to
  the repo after cloning, when he says so.

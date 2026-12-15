# Presensi — Aplikasi Absensi PDAM Tirta Ogan

Aplikasi absensi karyawan berbasis web (PWA): login email/Google, absen
masuk–istirahat–pulang dengan selfie + GPS, pengajuan izin/sakit, koreksi
absen, kalender absen & hari libur, dan dashboard admin.

**Status:** v1 fitur lengkap, tahap pra-rollout. Live di
https://absensiperumda.pages.dev (URL sementara yang lebih simpel;
https://tes-presensi-pdam.pages.dev tetap hidup sebagai cadangan/staging;
produksi dipisah saat rollout resmi — project Supabase baru + domain resmi).

**Sinkron terakhir:** 15 Des 2026.

## Fitur

- **Absen masuk / istirahat / pulang** — selfie wajib + GPS hard gate radius
  kantor (100 m) + strict gate (tanpa lokasi ditolak, sejak 15 Des). Istirahat sekali sehari, dua tombol, auto-close
  kalau lupa absen masuk istirahat lalu langsung pulang.
- **Multi-kantor** — 17 lokasi terdaftar & ter-crosscheck; pegawai bisa
  punya banyak kantor (semua setara), gate lolos di radius salah satu,
  rekap mencatat lokasi aktual absen. 0 kantor = gate mati.
- **Izin / sakit / istirahat (sehari penuh)** — pengajuan dari Beranda,
  admin menyetujui/menolak.
- **Koreksi absen** — lupa absen pulang → notifikasi + pengajuan koreksi,
  admin menyetujui/menolak, ditandai `corrected_via_request`.
- **Kalender absen** di Riwayat — per bulan, tanggal merah (libur nasional,
  cuti bersama, Sabtu–Minggu), warna status (lengkap/telat/izin/sakit/bolong),
  daftar hari libur bulan itu. Data libur di tabel `holidays` (seed SKB
  3 Menteri 2026), admin kelola lewat section "Kalender Libur".
- **Jam kerja** — jenis pegawai kantor/operator; pegawai kantor di Kantor
  Pusat saklek masuk 08.00–08.30, lewat itu terlambat + menitnya tercatat
  (`late_minutes`); operator bebas; absen libur/weekend tetap bisa.
- **Dashboard admin** — sidebar: Rekap (+ ekspor XLSX siap print: Rekap
  Harian / Per Pegawai pilih satu atau semua, pewarnaan status, kop;
  CSV 13 kolom tetap ada), Perbaikan
  Absen, Perizinan, List Biodata Karyawan (edit kantor/jabatan/role, reset
  password), Daftar Lokasi Absen, Kalender Libur.
- **Manage account** — halaman Akun, ganti password (minta password lama),
  paksa ganti saat login pertama, reset password oleh admin via Edge Function
  `admin-reset-password`.
- **76 akun pegawai** sudah dibuat (email `nama@perumda.id`, password awal
  bersama, wajib ganti login pertama). 7 pegawai belum di-assign kantor.

## Keamanan (hardening 14 Des 2026)

- Karyawan tidak bisa menulis `profiles`/`attendance` langsung (RLS);
  semua lewat RPC server-side: `ensure_my_profile`, `clock_in`, `clock_out`,
  `break_out`, `break_in`, `clear_must_change_password`. Jam dan jarak GPS
  dihitung server; selfie write-once (nama file unik, `upsert:false`,
  maks 500 KB JPEG, bucket privat).
- Pengajuan koreksi/izin hanya bisa dibuat berstatus `pending`.
- Flag `full_flex` / `gps_hard_gate` / `require_location` di `app_config`
  (server menentukan; flag di `app.js` hanya cermin).
- Header keamanan via `_headers`; `app.js`/`styles.css` network-first di
  service worker.
- Confirm email **tetap OFF**: email pegawai dummy (domain tidak menerima
  email); pengaman sebenarnya allowlist + cek server di `ensure_my_profile`.
- SQL: `supabase/migrations/002_security_hardening.sql` (versi adaptasi).
  Aturan backend untuk agent ada di `AGENTS.md` — baca sebelum mengubah RLS.

## Teknologi & struktur

- HTML/CSS/JS polos, tanpa framework/build step. Halaman terpisah:
  `index.html` (login + Beranda), `riwayat.html`, `notifikasi.html`,
  `admin.html`, `akun.html`, berbagi `styles.css` + `app.js` (classic
  scripts: Supabase CDN → `app.js` → script halaman).
- Backend Supabase (Postgres + Auth + Storage + Edge Function), project
  `presensi-coba` (ap-northeast-1). Hosting Cloudflare Pages.
- PWA: `manifest.webmanifest` + `sw.js` (HTML/app.js/styles network-first).
  **Setiap halaman baru wajib masuk regex network-first di `sw.js`** —
  kalau tidak, navigasi kena ERR_FAILED (pernah kejadian di `/akun.html`).
- Mode saat ini: `full_flex = true` (absen hari/jam apa saja, tanpa status
  telat/jam kurang) sampai jam kerja resmi diberlakukan.

## Deploy

Push ke GitHub, lalu deploy manual ke Cloudflare Pages (Carla). Auto-deploy
GitHub ↔ Cloudflare belum diputuskan. File yang di-deploy: semua halaman +
`styles.css`, `app.js`, `sw.js`, `manifest.webmanifest`, `favicon.png`,
`icon-192.png`, `_headers`.

## Roadmap

- Role & scope: admin / kepegawaian / supervisor (Kepala Unit + Kasubag) /
  pegawai; tab Admin vs Kepegawaian dipisah; hapus self-register (akun
  hanya dibuat admin); Koreksi Absen umum (lupa pulang = salah satu alasan);
  biodata card library kepegawaian; libur auto-seed tiap awal tahun.
- Pisah staging/produksi saat rollout: project Supabase baru (skema + seed +
  akun dibuat ulang password awal baru), domain resmi PDAM (subdomain absen
  via Cloudflare Pages custom domain), email perusahaan bila diputuskan.
- Keputusan Direktur: scope (absensi saja vs HRIS) + platform (PWA vs native).
- Nanti: biodata asli (NIK/HP/alamat), koreksi istirahat, statistik dashboard,
  Flutter v2 (backend Supabase yang sama), Supabase Pro.

## Aturan keamanan repo

- **Repo PRIVATE.** Publishable key Supabase di client memang dirancang untuk
  itu, tapi jangan diumbar.
- **JANGAN PERNAH commit** `service_role` key, password database, token,
  atau `.env`. Jangan tempel secret ke prompt AI mana pun.
- Sebelum kerja besar: `git commit` dulu sebagai checkpoint.

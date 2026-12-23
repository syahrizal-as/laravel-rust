# JagaServer (`mon-app`)

**JagaServer** adalah platform internal *read-only* (*observability-only*) untuk memonitor kesehatan, ketersediaan, dan posture keamanan server milik perusahaan. Aplikasi ini dibangun sebagai pilot menggunakan **Laravel for Rust (`laravel-rust` v0.1)**, **PostgreSQL**, dan **Inertia v3 + React 19 + TypeScript + Tailwind CSS v4**.

> Dokumentasi arsitektur lengkap tersedia di [docs/architecture.md](docs/architecture.md), panduan deploy VPS di [docs/deploy-vps.md](docs/deploy-vps.md), dan spesifikasi produk di [hermes-sentinel-prd.md](hermes-sentinel-prd.md).

---

## Fitur Utama

- **Inventaris Server, SSH Port & Endpoints**: Kelola daftar server (`active`, `maintenance`, `retired`, `unknown`), konfigurasi custom **SSH Port** per server, serta target endpoint (`http`, `https`, `tls`, `tcp`) dengan aksi tambah, aktifkan/nonaktifkan, dan hapus.
- **Probe Monitoring (Otomatis & Manual)**: Mendukung probe `HTTP`, `TLS`, `TCP`, dan collector SSH *read-only* (`ops/collector/sentinel-collector`) untuk metrik CPU, RAM, disk, service systemd, UFW firewall, Fail2ban, **Top Processes (`top_processes`)**, **Active DB Queries (`mysql_processlist` dengan masking literal SQL)**, serta **auto-discovery domain** dari Nginx (`sites-enabled`, `sites-available`, `conf.d`), Apache, dan Caddyfile.
- **Status Port Server**: Tab Overview di detail server menampilkan port TCP terbuka/tertutup, dicek dengan koneksi dari JagaServer setiap siklus monitoring (port umum, port SSH, port endpoint aktif, dan port yang listening di server), plus kondisi listening dari collector SSH.
- **Security Posture Scanner (6 Lapis)**: Halaman publik `/security-posture` dan live scanner admin `/admin/security-scanner` untuk audit TLS & HTTPS, Security Headers & Cookies (pengecualian CSRF `XSRF-TOKEN`), DNS (SPF/DMARC/CAA + pewarisan root domain & deteksi NXDOMAIN), Sensitive Files (`Range 1 KB`), Mixed Content, dan Frontend Libraries, lengkap dengan langkah perbaikan step-by-step.
- **Keamanan SSH, Fail2ban & GeoIP**: Rincian IP gagal login (`failed_sources`), IP berhasil login (`accepted_sources`), IP yang di-ban Fail2ban, grafik tren serangan + timeline observasi, serta **GeoIP batch lookup + cache** (bendera, kode negara, dan ISP) di Dashboard, Server Detail, Weekly Report, dan Security Scanner.
- **Health & Action Verdict + Rule Engine**: Banner kesimpulan kondisi server (`HEALTHY`, `WARNING`, `ACTION REQUIRED`, `MAINTENANCE`) di detail server, rule engine deterministik, pencatatan *occurrence*, serta *auto-recovery* saat kondisi kembali normal.
- **Notifikasi Telegram Idempotent**: Pengiriman alert dan recovery ke Telegram melalui queue worker.
- **Dashboard, Laporan & User CRUD**: Ringkasan armada, IP SSH, proses terberat, dan query DB aktif di `/dashboard`, laporan mingguan 7 hari dengan KPI & grafik di `/reports/weekly`, audit log (`/audit-logs`), serta **User CRUD**, RBAC, dan menu dinamis (`/access-control` dengan role `owner`, `operator`, `viewer`).
- **Health Endpoints**: `/health/live`, `/health/ready`, dan `/health/deep`.
- **Pindah File ke Google Drive**: Menjalankan `rclone move` di server target lewat allowlist, dengan Dry-Run wajib, approval owner, tombol Stop, dan live log. Lihat [ops/transfer/README.md](ops/transfer/README.md).

---

## Prasyarat

- **Rust** (`rust-version = 1.99`, Edition 2024) & Cargo
- **Node.js** (`^22.18.0 || ^24.11.0 || >=26.0.0`) & npm
- **PostgreSQL** (untuk database utama dan database test)
- **Redis** *(opsional, jika menggunakan driver Redis)*

---

## Cara Menjalankan (Development)

### 1. Install Dependency Frontend

```bash
npm install
```

### 2. Konfigurasi Environment

Salin `.env.example` menjadi `.env`, lalu sesuaikan koneksi database dan konfigurasi lainnya:

```bash
cp .env.example .env
```

Pastikan variabel penting di `.env` sudah terisi:
- `DATABASE_URL` (contoh: `postgres://postgres@127.0.0.1/laravel`)
- `APP_KEY` (generate atau isi key aplikasi)
- `APP_URL=http://localhost:8000`
- *(Opsional)* Integrasi *read-only*: `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`

### 3. Migrasi & Seeder Database

Jalankan migrasi dan seeder awal sebelum menyalakan server:

```bash
# Jalankan migrasi tabel
cargo run -- migrate

# Seed RBAC, menu dinamis, dan user default
cargo run -- db:seed

# Seed definisi check default (http_status, tls_validity, tcp_reachability)
cargo run -- sentinel:seed-checks
```

Akun default yang dibuat oleh `db:seed`:
- **Email:** `owner@hermes.local`
- **Password:** `password`
- **Role:** `owner`

### 4. Jalankan Aplikasi

Untuk mode development (menjalankan Rust web server, queue worker, scheduler `schedule:work`, dan Vite dev server sekaligus):

```bash
npm run dev
```

Atau jalankan masing-masing proses di terminal terpisah:

```bash
cargo run                      # Web server
cargo run -- queue:work        # Queue worker untuk probe & notifikasi
cargo run -- schedule:work     # Scheduler otomatis (monitor:dispatch tiap 5 menit)
npm run dev:vite               # Vite dev server
```

Buka aplikasi di browser pada `http://localhost:8000`.

---

## Perintah CLI & Operasional

Jika CLI `laravel` terpasang, Anda dapat mengganti `cargo run --` dengan `laravel`.

```bash
# Melihat semua command yang tersedia
cargo run -- list

# Menjalankan probe untuk seluruh server non-retired
cargo run -- monitor:dispatch

# Menjalankan probe manual untuk satu server tertentu
cargo run -- monitor:server <server_id>

# Mengirim ulang notifikasi Telegram yang gagal
cargo run -- notifications:retry

# Mencetak laporan mingguan dalam format JSON
cargo run -- report:weekly

# Menghapus raw probe results yang lebih lama dari 30 hari
cargo run -- retention:prune

# Membuat akun user internal baru (role: owner | operator | viewer)
cargo run -- sentinel:create-user "<Nama>" "<email>" "<password>" "<role>"
```

Jadwal otomatis (`src/console/mod.rs`) menjalankan `monitor:dispatch` setiap 5 menit dan `retention:prune` setiap hari.

---

## Pengujian & Kualitas Kode

Pengujian menggunakan konfigurasi `.env.testing` (database PostgreSQL lokal berakhiran `_test`, default: `hermes_sentinel_test`).

```bash
# Menjalankan seluruh test suite Rust
cargo test

# Cek formatting & lint Rust
cargo fmt --check
cargo clippy --all-targets

# Typecheck & lint/format frontend
npm run types:check
npm run check
```

---

## Build Produksi

```bash
# Build aset frontend (atau npm run build:ssr untuk SSR)
npm run build

# Build binary release Rust
cargo build --release
```

# Cara Kerja Aplikasi JagaServer (Laravel for Rust)

Dokumen ini menjelaskan arsitektur, alur eksekusi, dan pola pengembangan **JagaServer** menggunakan framework **Laravel for Rust (`laravel-rust` v0.1)** + **PostgreSQL** + **Inertia v3 React/TypeScript**.

---

## 1. Peta Struktur Proyek

| Direktori / File | Peran | Padanan di Laravel PHP |
| --- | --- | --- |
| `src/main.rs` & `src/lib.rs` | Entrypoint binary & deklarasi modul crate `app` | `public/index.php` |
| `src/app.rs` | Konfigurasi `Application::configure()`, auth guard, routing, middleware | `bootstrap/app.php` |
| `src/routes/web.rs` | Definisi route web, group `Authenticate` / `RedirectIfAuthenticated` | `routes/web.php` |
| `src/http/handlers/` | Controller resource-oriented (`index`, `show`, `store`, `update`) | `app/Http/Controllers/` |
| `src/http/middleware/` | Middleware HTTP termasuk `HandleInertiaRequests` (shared props & menu dinamis) | `app/Http/Middleware/` |
| `src/models/` | Struct `#[model]`, `#[factory]`, dan `#[policy]` dalam satu file per domain | `app/Models/` & `app/Policies/` |
| `src/actions/` | Operasi bisnis multi-langkah yang dapat dipanggil dari handler, job, atau CLI | `app/Actions/` |
| `src/jobs/` | Background jobs (`#[derive(Queueable)]` + `#[job]`) | `app/Jobs/` |
| `src/console/` | Console commands (`#[command]`) dan jadwal (`#[schedule::tasks]`) | `app/Console/` |
| `src/probes/` | Eksekutor probe HTTP, TLS, TCP, SSH collector, Security Posture Scanner 6-lapis, dan Cloudflare API | — |
| `src/geoip.rs` | Batch GeoIP lookup (`ip-api.com/batch`) + in-memory cache untuk IP asal penyerang & server | — |
| `src/sanitization/` | Redaksi secret/token & pemotongan ukuran output probe | — |
| `src/rules/` | Rule engine deterministik & generator fingerprint SHA256 | — |
| `src/alerts/` | Orchestrator deduplikasi alert, occurrence, & auto-recovery dalam transaksi | — |
| `src/notifications/` | Pengiriman alert Telegram idempotent via `delivery_key` | `app/Notifications/` |
| `database/migrations/` | Migrasi SQL forward-only ditulis dalam Rust | `database/migrations/` |
| `database/seeders/` | Seeder awal (`#[seeder]`) | `database/seeders/` |
| `resources/js/` | Frontend Inertia v3 + React 19 + TypeScript + Tailwind v4 | `resources/js/` |
| `tests/` | Unit, contract, integration, dan HTTP feature tests (`#[laravel::test]`) | `tests/` |
| `ops/collector/` | Script collector read-only untuk server target | — |

---

## 2. Alur HTTP Request, Auth, RBAC & Menu Dinamis

Setiap request browser melewati pipeline berikut:

```mermaid
flowchart TD
    A["Browser Request (HTTPS / HTTP)"] --> B["Router (src/routes/web.rs)"]
    B --> C{"Route butuh login?"}
    C -- "Guest Route (login)" --> D["RedirectIfAuthenticated"]
    C -- "Protected Route" --> E["Authenticate Middleware"]
    E -- "Belum login" --> F["Redirect ke /login"]
    E -- "Sudah login" --> G["HandleInertiaRequests::share"]
    G --> H["Query User roles & permissions + filter tabel menus"]
    H --> I["Handler (src/http/handlers/*)"]
    I --> J{"Cek #[policy] di Backend"}
    J -- "Ditolak" --> K["403 Forbidden"]
    J -- "Diizinkan" --> L["Validasi ValidRequest & Query Model / Action"]
    L --> M["Catat AuditLog (jika write)"]
    M --> N["inertia::render(Component, props)"]
    N --> O["React AppLayout + Page + LiveRefreshBar"]
```

### Cara Kerja RBAC (ala Spatie) & Menu Dinamis
1. Tabel di PostgreSQL: `roles`, `permissions`, `role_has_permissions`, `user_roles`, dan `menus`.
2. Di [src/models/user.rs](../src/models/user.rs), `User` memiliki method `roles()`, `permissions()`, `has_role()`, `has_permission()`, dan `assign_role()`.
3. Di [src/http/middleware/handle_inertia_requests.rs](../src/http/middleware/handle_inertia_requests.rs), setiap request terautentikasi otomatis menerima shared props:
   - `auth.user`, `auth.roles`, `auth.permissions`
   - `navigation`: daftar menu aktif dari tabel `menus` yang sudah difilter di backend sesuai `permission_name` milik user.
4. **Keamanan:** Menyembunyikan menu di UI tidak pernah dijadikan pengaman tunggal—setiap endpoint write tetap memanggil `user.authorize(Policy::ability, ...).await?` di handler.

---

## 3. Alur Monitoring Pipeline (Scheduler → Queue → Rule Engine → Telegram)

Proses monitoring berjalan terpisah dari web server agar satu server target yang lambat tidak memblokir dashboard:

```mermaid
flowchart TD
    S["Scheduler: monitor:dispatch (tiap 5 menit, without_overlapping)"] --> A["actions::dispatch_monitoring_run"]
    A --> B["Ambil Server aktif (skip lifecycle = retired)"]
    B --> PS["Queue Worker: ScanServerPortsJob (cek port dari JagaServer → server_ports)"]
    B --> C["Buat MonitoringRun & dispatch RunProbeJob per ServerCheck"]
    C --> D["Queue Worker: RunProbeJob::handle"]
    D --> E{"Sudah ada ProbeResult untuk window ini?"}
    E -- "Ya (idempotent)" --> Z["Skip"]
    E -- "Belum" --> F{"Pilih tipe probe"}
    F -- "http / tls / tcp" --> G["probes::http / tls / tcp"]
    F -- "ssh" --> H["probes::ssh (custom ssh_port + strict host key + allowlist command)"]
    G --> I["sanitization::sanitize_evidence_json"]
    H --> I
    I --> J["Simpan ProbeResult immutable ke PostgreSQL"]
    J --> K["rules::evaluate_probe_result (deterministik)"]
    K --> L["alerts::process_evaluations (DB Transaction)"]
    L --> M{"Violated?"}
    M -- "Ya, alert open belum ada" --> N["Buat Alert baru (open / suppressed jika maintenance)"]
    M -- "Ya, alert open sudah ada" --> O["Increment occurrence_count + catat AlertOccurrence"]
    M -- "Tidak & recovered" --> P["Update Alert -> resolved & increment recovery_generation"]
    N --> Q["Dispatch SendTelegramAlertJob (setelah commit)"]
    P --> Q
    Q --> R["Cek NotificationDelivery.delivery_key (idempotent)"]
    R --> S2["Kirim pesan WIB ke Telegram Bot API"]
```

---

## 4. Model Keamanan SSH Collector (Read-Only)

Worker tidak pernah menyimpan *private key* di database dan tidak pernah menjalankan shell bebas di target server:

```mermaid
flowchart LR
    DB[("PostgreSQL\nsecret_reference:\nfile:///Users/.../hermes_sentinel_ed25519")] -. "Hanya path referensi" .-> W["Sentinel Worker\n(src/probes/ssh.rs)"]
    K["Mounted Private Key\n(chmod 600)"] --> W
    W -- "1. TCP ssh_port check\n2. StrictHostKeyChecking=yes\n3. BatchMode=yes" --> T["Target Server\nuser: sentinel_ro"]
    T -- "authorized_keys:\nrestrict,command=/usr/local/sbin/sentinel-collector snapshot" --> C["/usr/local/sbin/sentinel-collector\n(root:root, mode 755)"]
    C -- "Sudoers sempit:\nufw status\nfail2ban-client status sshd\nsentinel-journal-ssh *\nsentinel-mysql-processlist" --> JSON["Output JSON Terstruktur\n(CPU, RAM, Disk, Services, Security, Domains, Top Processes, MySQL Processlist)"]
    JSON --> W
```

---

## 5. Security Posture Scanner (6 Lapis), GeoIP & Telemetry Lanjutan

- **Security Posture Scanner ([src/probes/security_scanner.rs](../src/probes/security_scanner.rs))**:
  - Halaman publik showcase di `/security-posture` dan live scanner admin di `/admin/security-scanner` (`POST /admin/security-scanner/scan`).
  - Memeriksa 6 lapis secara non-destruktif (`GET`/`HEAD`, `Range: bytes=0-1023`): **TLS & HTTPS**, **Headers & Cookies** (pengecualian `HttpOnly` untuk CSRF `XSRF-TOKEN` & deteksi CSP `'unsafe-inline'`/`'unsafe-eval'`), **DNS (SPF, DMARC, CAA)** dengan pewarisan root domain & deteksi **NXDOMAIN**, **Sensitive Files**, **Mixed Content**, dan **Frontend Libraries**, lengkap dengan skor 0–100, lokasi IP server, serta langkah perbaikan step-by-step.
- **GeoIP Batch Cache ([src/geoip.rs](../src/geoip.rs))**:
  - Me-resolve negara & ISP dari IP penyerang (`failed_sources`), `banned_ips`, `accepted_sources`, dan IP hasil scan domain secara batch (`ip-api.com/batch`) dengan cache in-memory.
- **Top Processes, MySQL Processlist & Health Verdict**:
  - `top_processes` & `mysql_processlist` (dengan masking literal SQL `'***'` di [src/probes/ssh.rs](../src/probes/ssh.rs)) tampil di Dashboard dan Server Detail, disertai **Health & Action Verdict Banner** (`HEALTHY`, `WARNING`, `ACTION REQUIRED`, `MAINTENANCE`) dan scheduler `schedule:work` tiap 5 menit.
- **User CRUD & RBAC ([src/http/handlers/access_control.rs](../src/http/handlers/access_control.rs))**:
  - Manajemen user (tambah, edit role/status, hapus) dan matriks role/permission langsung di `/access-control`.

---

## 6. Cheat Sheet Pengembangan (Laravel PHP → Laravel Rust)

| Kebutuhan | Cara di Project Ini |
| --- | --- |
| **Tambah Tabel** | Buat file baru di `database/migrations/` (urutan timestamp), daftarkan migrasi berjalan otomatis saat `cargo run -- migrate` atau `cargo test`. |
| **Tambah Model & Policy** | Buat `src/models/<nama>.rs`, tulis `#[model] pub struct ...` dan `#[policy] impl ...Policy`, lalu re-export di `src/models/mod.rs`. |
| **Query Database** | Gunakan `Model::query().filter(Model::col.eq(val)).order_by(Model::col.desc()).get().await?` atau raw parameterized `db::query!("SELECT ... WHERE id = {id}")`. |
| **Validasi Request** | Buat struct `#[laravel::input]` dengan `#[validate(...)]`, terima di handler lewat `input: ValidRequest<MyInput>`. |
| **Tambah Route & Halaman** | Tambah handler di `src/http/handlers/`, daftarkan di `src/routes/web.rs`, lalu buat komponen React di `resources/js/pages/...`. |
| **Tambah Background Job** | Buat struct `#[derive(Queueable)]` + `#[job] impl` di `src/jobs/`, lalu panggil `MyJob { ... }.dispatch().await?`. |
| **Jalankan Test Aman** | Jalankan `cargo test`. [src/testing.rs](../src/testing.rs) memaksa `APP_ENV=testing` dan database lokal berakhiran `_test` (`hermes_sentinel_test`). |

---

## 7. Perintah Operasional Harian

```bash
# Development (menjalankan Rust web server + queue worker + Vite sekaligus)
npm run dev

# Migrasi & Seeder awal
cargo run -- migrate
cargo run -- db:seed
cargo run -- sentinel:seed-checks

# Menjalankan probe manual & melihat daftar command
cargo run -- monitor:dispatch
cargo run -- list

# Verifikasi kualitas kode
cargo test
cargo fmt --check
cargo clippy --all-targets
npm run types:check
npm run check
```

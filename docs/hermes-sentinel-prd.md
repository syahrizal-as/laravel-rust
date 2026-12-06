# Product Requirements Document (PRD)

# Hermes Sentinel

**Internal Server & Security Monitoring Platform — Laravel Rust Pilot**

- **Dokumen:** Product Requirements Document
- **Versi:** 1.0
- **Status:** Draft siap implementasi spike/MVP
- **Pemilik produk:** Syahrizal Alisadikin
- **Peran sistem:** Monitoring dan alerting internal, read-only
- **Stack eksperimen:** Laravel Rust + PostgreSQL + Inertia React
- **Tanggal:** 1 Desember 2026

---

## 1. Ringkasan Eksekutif

Hermes Sentinel adalah platform internal untuk memonitor kesehatan, ketersediaan, dan posture keamanan server milik perusahaan. Sistem menggabungkan inventaris server, probe HTTP/TLS/TCP, collector host read-only, status service, kejadian OOM, kapasitas disk, Fail2ban, dan telemetri Cloudflare ke satu dashboard dan alur alert Telegram.

Proyek ini mempunyai dua tujuan:

1. Menyelesaikan masalah operasional nyata: monitoring server saat ini tersebar di script, cron, chat, dan pemeriksaan manual.
2. Menjadi pilot terukur untuk menilai kelayakan Laravel Rust sebelum framework tersebut dipakai pada sistem bisnis yang lebih kritis.

MVP bersifat **observability-only**. Sistem tidak menyediakan tombol restart service, perubahan firewall, penghapusan log, deployment, query database produksi, atau tindakan remediasi otomatis. Temuan dapat diakui, diberi catatan, dan ditutup secara administratif, tetapi perubahan pada target tetap dilakukan melalui runbook serta approval terpisah.

Laravel Rust dipilih untuk eksperimen karena menyediakan konsep full-stack Laravel, authentication, database, queue, dan scheduler dalam ekosistem Rust.[1][3][4]

Dokumentasi resminya juga mencakup full-stack testing dan deployment berbentuk release binary.[5][6]

Framework masih berada pada jalur versi `0.x`; karena itu hasil pilot harus dinilai berdasarkan bukti, bukan diasumsikan siap menggantikan Laravel PHP.

---

## 2. Latar Belakang Masalah

Saat ini operasi server memiliki pola berikut:

- monitoring mingguan berbasis script dan cron;
- pemeriksaan insiden dilakukan lewat SSH dan command manual;
- informasi host aktif/pensiun dapat tertinggal di script;
- kegagalan SSH kadang sulit dibedakan dari service mati;
- angka Fail2ban kumulatif dapat keliru dilabeli sebagai kejadian mingguan;
- alert dapat dikirim berulang tanpa deduplication;
- bukti kondisi server tersebar di chat dan output terminal;
- tidak ada timeline insiden terpadu;
- tidak ada drift detection terstruktur untuk port, firewall, key login, atau service;
- laporan Cloudflare dan host belum selalu dikorelasikan pada window yang sama.

Insiden nyata yang ingin dideteksi lebih cepat meliputi:

- PHP-FPM membengkak hingga OOM-killed;
- database port terbuka ke Internet;
- disk mendekati penuh;
- Fail2ban mati atau jail SSH tidak tersedia;
- server tidak dapat dijangkau;
- certificate renewal gagal;
- SSH login berhasil dari sumber baru;
- service inti berhenti;
- endpoint publik mengalami latency tinggi atau timeout;
- host pensiun masih ikut dimonitor atau menjadi jump host.

---

## 3. Visi Produk

> Menjadi sumber kebenaran operasional tunggal untuk mengetahui server mana yang sehat, apa yang berubah, bukti apa yang mendukung alert, dan tindakan manusia apa yang diperlukan—tanpa memberi platform monitoring hak untuk mengubah production.

### 3.1 Prinsip Produk

1. **Read-only by design** — collector tidak memiliki kemampuan remediasi.
2. **Evidence first** — setiap status memiliki timestamp, probe, target, hasil, dan bukti sanitasi.
3. **Fail closed** — kegagalan collector dilaporkan sebagai `UNREACHABLE` atau `UNKNOWN`, tidak diubah menjadi nilai nol.
4. **No secret leakage** — password, private key, token, `.env`, dan payload sensitif tidak disimpan di event log.
5. **Deterministik** — severity berasal dari rule yang terversi, bukan keputusan AI.
6. **Human approval** — tindakan production tetap melalui operator dan runbook.
7. **Low-noise alerting** — deduplication, cooldown, recovery notification, dan escalation.
8. **Explicit fleet lifecycle** — host berstatus active, maintenance, retired, atau unreachable.
9. **Timezone-aware** — data disimpan UTC dan ditampilkan WIB secara default.
10. **Pilot discipline** — kemampuan Laravel Rust dinilai dengan scorecard dan exit criteria.

---

## 4. Outcome dan Sasaran

### 4.1 Outcome Bisnis

- Mengurangi waktu mendeteksi insiden server.
- Mengurangi pemeriksaan manual berulang.
- Menghindari blind spot karena target monitoring tertinggal.
- Menyediakan audit trail internal untuk insiden dan perubahan status.
- Menilai Laravel Rust pada workload nyata tetapi berisiko rendah.

### 4.2 Sasaran MVP

1. Mendaftarkan minimal 5 server aktif.
2. Menjalankan probe terjadwal setiap 5 menit tanpa overlap.
3. Menyimpan hasil probe dan bukti tersanitasi selama 30 hari.
4. Menampilkan status fleet dalam satu dashboard.
5. Menghasilkan alert Telegram yang deduplicated.
6. Mendeteksi recovery dan menutup alert secara otomatis bila rule memungkinkan.
7. Menghasilkan laporan mingguan yang membedakan nilai window dan nilai kumulatif.
8. Menjalankan seluruh test hanya pada database test terisolasi.
9. Mengukur kinerja dan pengalaman developer Laravel Rust.

### 4.3 Non-Goals MVP

- Restart/reload service dari dashboard.
- Mengubah UFW, iptables, nftables, Fail2ban, SSH, DNS, atau Cloudflare.
- Menjalankan SQL pada database aplikasi production.
- Menjadi SIEM penuh.
- Packet capture otomatis.
- Vulnerability scanner agresif.
- Agent AI yang melakukan remediasi.
- Multi-tenant commercial SaaS.
- Billing dan subscription.
- Native mobile application.
- Penyimpanan private SSH key di PostgreSQL.
- Menggantikan monitoring provider/cloud yang sudah tersedia.

---

## 5. Persona dan Hak Akses

### 5.1 Owner

Kebutuhan:

- melihat ringkasan seluruh server;
- menerima alert yang material;
- mengetahui risiko dan bukti;
- mengakui alert;
- melihat tren mingguan;
- memutuskan tindakan production.

Hak:

- seluruh fungsi viewer;
- mengelola inventory dan policy;
- acknowledge/resolve administratif;
- mengundang operator;
- melihat audit log.

### 5.2 Operator / SRE

Kebutuhan:

- mengetahui host dan check yang gagal;
- melihat evidence serta timeline;
- menghubungkan insiden dengan runbook;
- menambahkan catatan penanganan.

Hak:

- melihat seluruh data operasional;
- acknowledge alert;
- menambahkan note;
- mengubah maintenance window;
- tidak dapat mengubah user/role atau secret reference.

### 5.3 Viewer

Hak:

- dashboard dan laporan;
- detail alert yang telah disanitasi;
- tidak dapat mengubah konfigurasi.

### 5.4 Service Identity

- Scheduler: membuat run.
- Worker: mengeksekusi probe.
- Notifier: mengirim alert.
- Collector host: hanya command allowlist read-only.

---

## 6. System Boundary

### 6.1 Dalam Boundary

- Web dashboard.
- Authentication dan RBAC.
- Server inventory.
- Policy dan check definitions.
- Scheduler dan queue.
- HTTP/TLS/TCP probes.
- SSH collector read-only.
- Cloudflare collector read-only.
- Rule evaluation.
- Alert lifecycle.
- Telegram delivery.
- Audit log.
- Retention dan aggregation.

### 6.2 Di Luar Boundary

- Perubahan production.
- Secret manager eksternal.
- Cloud provider console.
- Source application database.
- User traffic payload.
- Incident remediation executor.

---

## 7. Arsitektur Tingkat Tinggi

Laravel Rust mendukung server, queue worker, dan scheduler sebagai proses terpisah; worker harus direstart pada deploy agar memakai binary terbaru.[6] Scheduler dapat menyimpan jadwal di source control, menggunakan locking untuk mencegah overlap, dan mendelegasikan pekerjaan panjang ke queue.[3]

```mermaid
flowchart LR
    U[Owner / Operator] -->|HTTPS| W[Inertia React Dashboard]
    W --> A[Laravel Rust Web Binary]
    A --> P[(PostgreSQL)]

    C[Cron: schedule:run] --> S[Scheduler]
    S -->|dispatch jobs| Q[(Queue Backend)]
    Q --> K[Laravel Rust Queue Worker]

    K --> H[HTTP / TLS / TCP Probes]
    K --> R[SSH Read-only Collector]
    K --> F[Cloudflare Read-only API]

    H --> T[Target Servers & Public Endpoints]
    R --> T
    F --> CF[Cloudflare]

    K --> E[Rule Evaluator]
    E --> P
    E --> N[Alert Orchestrator]
    N --> TG[Telegram]
    N --> W

    SM[External Secret Store / mounted files] -. references .-> K
```

### 7.1 Deployment Components

1. `sentinel-web` — HTTP dashboard/API.
2. `sentinel-worker` — queue worker.
3. `sentinel-scheduler` — cron invoking `schedule:run`.
4. PostgreSQL.
5. Queue backend: database queue for MVP; Redis optional setelah load test.
6. Reverse proxy: Caddy atau Nginx.
7. Object storage tidak diperlukan pada MVP.

### 7.2 Framework Constraint

Laravel Rust mengompilasi aplikasi menjadi release binary, sementara asset frontend, views, dan storage tetap perlu diletakkan bersama aplikasi saat self-hosting.[6] Cargo feature hanya diaktifkan untuk komponen yang benar-benar digunakan agar dependency, compile time, dan binary tidak membengkak.[2][7]

---

## 8. Flow Utama

### 8.1 Flow Scheduled Monitoring

```mermaid
flowchart TD
    A[Scheduler tick] --> B{Run sebelumnya masih aktif?}
    B -- Ya --> C[Skip dengan reason: overlap]
    B -- Tidak --> D[Buat MonitoringRun]
    D --> E[Ambil server active yang tidak maintenance]
    E --> F[Dispatch ProbeJob per server/check]
    F --> G[Worker mengeksekusi probe dengan timeout]
    G --> H[Sanitize evidence]
    H --> I[Simpan ProbeResult immutable]
    I --> J[Evaluate versioned rules]
    J --> K{Violation?}
    K -- Tidak --> L{Alert lama masih open?}
    L -- Ya --> M[Catat recovery dan resolve otomatis]
    L -- Tidak --> N[Status healthy]
    K -- Ya --> O{Fingerprint alert sudah open?}
    O -- Ya --> P[Update occurrence dan last_seen]
    O -- Tidak --> Q[Buat alert baru]
    P --> R{Cooldown/escalation terpenuhi?}
    Q --> S[Kirim notifikasi awal]
    R -- Ya --> T[Kirim escalation]
    R -- Tidak --> U[Suppress duplicate]
    M --> V[Kirim recovery]
    S --> W[Selesaikan MonitoringRun]
    T --> W
    U --> W
    V --> W
    N --> W
```

### 8.2 Flow Acknowledge dan Resolve

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Acknowledged: operator acknowledge
    Open --> Resolved: recovery otomatis
    Acknowledged --> Resolved: recovery atau resolve administratif
    Open --> Suppressed: maintenance / policy suppression
    Suppressed --> Open: suppression selesai dan violation tetap ada
    Resolved --> Open: violation muncul kembali sebagai incident baru
    Resolved --> [*]
```

### 8.3 Flow Kegagalan SSH

```mermaid
flowchart TD
    A[Mulai SSH probe] --> B{TCP port reachable?}
    B -- Tidak --> C[Result: UNREACHABLE_NETWORK]
    B -- Ya --> D{Host key cocok?}
    D -- Tidak --> E[CRITICAL: HOST_KEY_CHANGED]
    D -- Ya --> F{Key authentication berhasil?}
    F -- Tidak --> G[Result: AUTH_FAILED]
    F -- Ya --> H[Jalankan command allowlist]
    H --> I{Exit code dan schema valid?}
    I -- Tidak --> J[Result: COLLECTOR_ERROR]
    I -- Ya --> K[Result: SUCCESS]

    C --> L[Jangan isi metric dengan nol]
    E --> L
    G --> L
    J --> L
    K --> M[Simpan metric + evidence sanitasi]
```

### 8.4 Flow Alert Telegram

```mermaid
sequenceDiagram
    participant P as Probe Worker
    participant R as Rule Evaluator
    participant D as Alert Deduplicator
    participant N as Telegram Notifier
    participant O as Operator

    P->>R: ProbeResult
    R->>D: RuleViolation + fingerprint
    D->>D: Check open alert & cooldown
    alt Alert baru
        D->>N: Send initial alert
        N->>O: Critical/Warning message
    else Duplikat dalam cooldown
        D->>D: Increment occurrence only
    else Escalation due
        D->>N: Send escalation summary
        N->>O: Updated occurrence/evidence
    end
    O->>D: Acknowledge + note
    P->>R: Healthy ProbeResult
    R->>D: Recovery
    D->>N: Send recovery
    N->>O: Resolved message
```

### 8.5 Flow Deployment

```mermaid
flowchart TD
    A[Merge approved commit] --> B[CI: format + lint + test]
    B --> C{Semua gate lolos?}
    C -- Tidak --> D[Stop, tidak deploy]
    C -- Ya --> E[Build frontend assets]
    E --> F[Cargo build --release]
    F --> G[Create versioned release artifact]
    G --> H[Backup database + verify archive]
    H --> I[Run migration once]
    I --> J{Migration berhasil?}
    J -- Tidak --> K[Abort, keep old binary]
    J -- Ya --> L[Switch release symlink]
    L --> M[Restart web + workers]
    M --> N[Health + smoke probes]
    N --> O{Healthy?}
    O -- Tidak --> P[Rollback binary; assess DB compatibility]
    O -- Ya --> Q[Mark deploy successful]
```

---

## 9. Functional Requirements

### FR-01 Authentication

- Login email + password.
- Registration publik nonaktif.
- Session cookie secure, HTTP-only, SameSite=Lax/Strict.
- Password reset hanya untuk user yang diundang.
- Rate limiting login.
- Semua logout menginvalidasi session aktif terkait.

Laravel Rust menyediakan session authentication, remember-me, password reset, dan email verification primitives; implementasi aplikasi tetap harus menentukan route dan UI login.[4]

### FR-02 RBAC

Role:

- `owner`
- `operator`
- `viewer`
- `service`

Semua route write harus memiliki policy eksplisit. UI hiding tidak dianggap authorization.

### FR-03 Server Inventory

Field minimum:

- label unik;
- hostname/IP display;
- provider;
- environment;
- lifecycle status;
- timezone;
- owner/team;
- public domains;
- collector method;
- secret reference;
- tags;
- maintenance state;
- created/updated metadata.

Lifecycle:

- `active`
- `maintenance`
- `retired`
- `unknown`

Server `retired` tidak dijadwalkan dan tidak boleh menjadi dependency aktif tanpa warning.

### FR-04 Check Definitions

Jenis check MVP:

1. HTTP status.
2. HTTP latency.
3. TLS validity dan days-to-expiry.
4. TCP reachability.
5. Host resource snapshot.
6. Service status.
7. Failed systemd units.
8. OOM events.
9. Disk dan inode.
10. Fail2ban service/jail.
11. SSH successful/failed login summary.
12. Listener inventory.
13. Firewall posture snapshot.
14. Cloudflare traffic summary.

### FR-05 Probe Execution

- Timeout per probe wajib.
- Default connect timeout 10 detik.
- Maksimal tiga retry untuk network probe dengan exponential backoff.
- Probe destructive dilarang.
- Command SSH berasal dari allowlist server-side collector.
- Output memiliki batas byte dan baris.
- Payload disanitasi sebelum persist.
- Satu server tidak boleh memblokir server lain.

### FR-06 Result Semantics

Status:

- `success`
- `warning`
- `critical`
- `unreachable`
- `auth_failed`
- `collector_error`
- `skipped_maintenance`
- `skipped_overlap`

`unreachable`, `auth_failed`, dan `collector_error` bukan nilai metric nol.

### FR-07 Rule Engine

Rule harus:

- deterministik;
- terversi;
- memiliki severity;
- memiliki threshold dan window;
- memiliki eligibility condition;
- memiliki recovery condition;
- menghasilkan reason code;
- menghasilkan fingerprint stabil;
- dapat diuji dengan fixtures.

### FR-08 Alert Lifecycle

- Create.
- Deduplicate.
- Increment occurrence.
- Acknowledge.
- Escalate.
- Suppress saat maintenance.
- Recover.
- Resolve.
- Reopen sebagai insiden baru jika terjadi lagi setelah resolved.

### FR-09 Telegram Notification

Pesan minimum:

- severity;
- server;
- check/rule;
- waktu WIB;
- ringkasan evidence;
- occurrence;
- dashboard URL;
- status `new`, `escalated`, atau `recovered`.

Tidak boleh memuat:

- token;
- password;
- private key;
- isi `.env`;
- query/payload sensitif;
- alamat internal yang tidak diperlukan.

### FR-10 Dashboard Fleet

Card per server:

- label;
- status keseluruhan;
- last successful collection;
- open critical/warning;
- latency;
- RAM available;
- disk usage;
- Fail2ban state;
- lifecycle.

### FR-11 Server Detail

Tab:

- Overview.
- Checks.
- Resources.
- Security.
- Services.
- Alerts.
- Timeline.
- Configuration metadata.

### FR-12 Alert Center

Filter:

- severity;
- state;
- server;
- tag;
- rule;
- date range;
- acknowledged owner.

### FR-13 Weekly Report

Membedakan:

- data 7 hari;
- snapshot saat laporan;
- counter kumulatif sejak service start;
- unavailable telemetry;
- server retired;
- server unreachable.

### FR-14 Maintenance Window

- Start/end UTC.
- Display WIB.
- Scope per server atau tag.
- Alasan wajib.
- Alert baru disuppress tetapi probe tetap dapat berjalan.
- Critical security drift opsional tetap mengalert sesuai policy.

### FR-15 Audit Trail

Catat:

- login/logout;
- inventory changes;
- policy changes;
- acknowledge/resolve;
- maintenance window;
- user/role changes;
- secret reference changes;
- deployment version.

Tidak mencatat raw secret.

---

## 10. Alert Policy MVP

| Rule | Eligibility | Trigger | Recovery | Severity |
|---|---|---:|---:|---|
| HTTP down | endpoint enabled | 3 kegagalan berturut | 2 sukses berturut | Critical |
| HTTP slow | response valid | p95 > 3 s selama 15 menit | p95 < 2 s selama 15 menit | Warning |
| TLS expiring | TLS endpoint | < 14 hari | >= 21 hari | Warning |
| TLS expired/mismatch | TLS endpoint | satu bukti valid | sertifikat valid | Critical |
| SSH unreachable | SSH monitoring enabled | 3 gagal berturut | 2 sukses berturut | Critical |
| Host key changed | known fingerprint tersedia | mismatch sekali | human re-approval | Critical |
| Disk high | metric valid | >= 85% | < 80% | Warning |
| Disk critical | metric valid | >= 92% | < 88% | Critical |
| Inode high | metric valid | >= 85% | < 80% | Warning |
| OOM event | journal accessible | event baru | manual/recovery window | Critical |
| Service down | service expected active | 2 gagal | 2 active | Critical |
| Fail2ban inactive | expected installed | satu hasil pasti | active + jail healthy | Warning |
| DB public-anywhere | firewall/listener known | bind publik + allow anywhere | exposure hilang | Critical |
| New public listener | baseline exists | port baru | accepted/removed | Warning |
| New SSH login source | auth logs available | source/fingerprint baru | human acknowledgement | Warning |
| Collector stale | active server | no success > 15 menit | collection success | Warning |

### 10.1 Overall Server Status

Urutan prioritas:

```text
CRITICAL > UNREACHABLE > WARNING > MAINTENANCE > HEALTHY > UNKNOWN
```

### 10.2 Alert Fingerprint

```text
SHA256(server_id + rule_code + normalized_resource_key + policy_version)
```

IP penyerang tidak dimasukkan ke fingerprint utama agar serangan bot tidak membuat ribuan alert berbeda.

---

## 11. KPI dan SLO

### 11.1 Monitoring Coverage

```text
coverage = eligible_checks_with_fresh_result / total_eligible_checks × 100%
```

- Eligible: server `active`, check enabled, tidak dalam maintenance yang men-skip probe.
- Fresh: result lebih muda dari `2 × interval`.
- Target MVP: >= 95% per hari.

### 11.2 Detection Latency

```text
detection_latency = alert.created_at - first_confirmed_violation_at
```

Target:

- critical periodic check: <= 10 menit;
- warning periodic check: <= 20 menit.

### 11.3 Notification Latency

```text
notification_latency = delivery.sent_at - alert.created_at
```

Target p95: <= 60 detik setelah alert dibuat.

### 11.4 False Positive Rate

```text
false_positive_rate = alerts_marked_false_positive / resolved_alerts_with_classification
```

Target awal: < 10% setelah 4 minggu.

### 11.5 Duplicate Suppression Efficiency

```text
dedup_efficiency = suppressed_duplicate_occurrences / total_violation_occurrences
```

Bukan KPI keberhasilan tunggal; dilihat bersama missed alerts.

### 11.6 Platform Availability

```text
availability = successful_dashboard_checks / eligible_dashboard_checks
```

Target pilot: 99% bulanan, tidak termasuk maintenance terjadwal.

### 11.7 Incomplete Data Behavior

Jika denominator nol atau data tidak lengkap:

- tampilkan `N/A`, bukan `0%`;
- sertakan reason code;
- jangan memasukkan ke agregasi KPI tanpa eligibility.

---

## 12. Logical Data Model

```mermaid
erDiagram
    USERS ||--o{ AUDIT_LOGS : performs
    USERS ||--o{ ALERT_ACKNOWLEDGEMENTS : acknowledges
    SERVERS ||--o{ ENDPOINTS : has
    SERVERS ||--o{ SERVER_CHECKS : configures
    CHECK_DEFINITIONS ||--o{ SERVER_CHECKS : instantiates
    MONITORING_RUNS ||--o{ PROBE_RESULTS : contains
    SERVERS ||--o{ PROBE_RESULTS : produces
    SERVER_CHECKS ||--o{ PROBE_RESULTS : evaluates
    RULE_POLICIES ||--o{ ALERTS : creates
    SERVERS ||--o{ ALERTS : receives
    ALERTS ||--o{ ALERT_OCCURRENCES : groups
    ALERTS ||--o{ ALERT_ACKNOWLEDGEMENTS : has
    ALERTS ||--o{ NOTIFICATION_DELIVERIES : sends
    SERVERS ||--o{ MAINTENANCE_WINDOWS : has

    USERS {
      uuid id PK
      string email UK
      string password_hash
      string role
      string status
      timestamptz last_login_at
    }

    SERVERS {
      uuid id PK
      string label UK
      string hostname
      string provider
      string environment
      string lifecycle_status
      string timezone
      string collector_type
      string secret_reference
      jsonb tags
    }

    ENDPOINTS {
      uuid id PK
      uuid server_id FK
      string type
      string host
      int port
      string path
      bool enabled
    }

    CHECK_DEFINITIONS {
      uuid id PK
      string code UK
      string probe_type
      int default_interval_seconds
      int default_timeout_seconds
      jsonb output_schema
    }

    SERVER_CHECKS {
      uuid id PK
      uuid server_id FK
      uuid check_definition_id FK
      bool enabled
      int interval_seconds
      int timeout_seconds
      jsonb config
    }

    MONITORING_RUNS {
      uuid id PK
      string trigger
      string status
      timestamptz started_at
      timestamptz finished_at
      int expected_jobs
      int completed_jobs
    }

    PROBE_RESULTS {
      uuid id PK
      uuid monitoring_run_id FK
      uuid server_id FK
      uuid server_check_id FK
      string status
      string reason_code
      int duration_ms
      jsonb metrics
      jsonb sanitized_evidence
      timestamptz observed_at
    }

    RULE_POLICIES {
      uuid id PK
      string code
      int version
      string severity
      jsonb condition
      jsonb recovery_condition
      bool active
    }

    ALERTS {
      uuid id PK
      uuid server_id FK
      uuid rule_policy_id FK
      string fingerprint UK
      string state
      string severity
      int occurrence_count
      timestamptz first_seen_at
      timestamptz last_seen_at
      timestamptz resolved_at
    }

    ALERT_OCCURRENCES {
      uuid id PK
      uuid alert_id FK
      uuid probe_result_id FK
      string reason_code
      timestamptz observed_at
    }

    NOTIFICATION_DELIVERIES {
      uuid id PK
      uuid alert_id FK
      string channel
      string delivery_key UK
      string status
      int attempt
      timestamptz sent_at
    }

    MAINTENANCE_WINDOWS {
      uuid id PK
      uuid server_id FK
      string reason
      timestamptz starts_at
      timestamptz ends_at
      uuid created_by FK
    }

    AUDIT_LOGS {
      uuid id PK
      uuid actor_id FK
      string action
      string target_type
      uuid target_id
      jsonb changed_fields
      timestamptz created_at
    }
```

### 12.1 Data Invariants

- `ProbeResult` immutable setelah tersimpan.
- `AlertOccurrence` selalu merujuk result valid.
- Satu alert open per fingerprint.
- `NotificationDelivery.delivery_key` unik untuk idempotency.
- `retired` server tidak memiliki scheduled job baru.
- Secret disimpan sebagai reference, bukan value.
- Timestamps disimpan `timestamptz` UTC.

---

## 13. Idempotency dan Concurrency

### 13.1 Probe Job

Idempotency key:

```text
server_check_id + scheduled_window_start
```

Database unique constraint mencegah dua hasil final untuk slot yang sama, kecuali manual rerun dengan `run_id` berbeda dan label eksplisit.

### 13.2 Scheduler

- Gunakan overlap lock pada shared store.
- Dispatch dalam batch per server.
- Worker concurrency dibatasi global dan per server.
- Maksimal satu SSH collector aktif per server untuk menghindari self-induced load.

### 13.3 Alert Upsert

Dalam transaction:

1. Hitung fingerprint.
2. Lock alert open yang cocok.
3. Create atau increment occurrence.
4. Tentukan notification decision.
5. Commit.
6. Dispatch notification after commit.

### 13.4 Telegram Delivery

Delivery key:

```text
alert_id + event_type + escalation_level + recovery_generation
```

Retry tidak boleh menggandakan pesan yang sudah sukses.

---

## 14. Collector Security Model

### 14.1 SSH Direction

```text
Hermes Sentinel Worker -> Target Server -> dedicated monitoring account
```

### 14.2 Dedicated Account

Gunakan user seperti `sentinel_ro`, bukan root dan bukan deployment user.

### 14.3 Authorized Key Restrictions

Target ideal:

```text
restrict,from="SENTINEL_EGRESS_IP/32",command="/usr/local/sbin/sentinel-collector" ssh-ed25519 AAAA... sentinel-monitor
```

Forced command membaca subcommand/request terbatas dan mengembalikan JSON schema tetap.

### 14.4 Allowed Operations

- hostname/time/uptime;
- memory/load/disk/inode;
- selected systemd status;
- bounded journal summaries;
- listener summary;
- Fail2ban status;
- SSH auth summary;
- TLS metadata;
- firewall posture read-only.

### 14.5 Forbidden Operations

- restart/reload/stop;
- package install/update;
- file write/delete;
- firewall mutation;
- database queries;
- reading `.env`;
- raw `journalctl` tanpa filter/bounds;
- arbitrary shell;
- private key access;
- Docker socket access.

### 14.6 Secret Handling

- Key tidak masuk database.
- File mount read-only mode `600`.
- Secret reference contoh: `file:///run/secrets/sentinel-serpong-key`.
- Log hanya fingerprint key publik, bukan blob/private key.
- Telegram token di secret manager/environment.
- Cloudflare token read-only dan zone-scoped.

---

## 15. Security Requirements

### SR-01 Application

- `APP_DEBUG=false` production.
- CSRF untuk state-changing browser requests.
- Content Security Policy.
- Secure cookie.
- Rate limit login dan API.
- Strict validation.
- Output encoding.
- Dependency audit di CI.

### SR-02 Authorization

- Deny by default.
- Policy test per role.
- Service account tidak dapat login ke UI.
- Viewer tidak dapat menulis.

### SR-03 Network

- Dashboard hanya HTTPS.
- PostgreSQL private/loopback.
- Queue private/loopback.
- Admin access melalui trusted path.
- Target database ports tidak dibuka untuk Sentinel.

### SR-04 Audit

- Audit log append-only pada level aplikasi.
- Changed fields disanitasi.
- Semua policy/inventory change mencatat actor.

### SR-05 Supply Chain

- Commit `Cargo.lock`.
- Pin Rust toolchain.
- Pin Node version.
- Build reproducible di CI.
- Generate SBOM bila tooling stabil.
- Dependency update melalui PR terpisah.

### SR-06 Framework Beta Risk

- Pin exact compatible minor/patch.
- Upgrade hanya setelah changelog review dan test penuh.
- Tidak mengandalkan undocumented API.
- Catat workaround framework.
- Exit plan ke Axum murni atau Laravel PHP bila pilot gagal.

---

## 16. Privacy dan Data Classification

### 16.1 Data yang Boleh Disimpan

- server label;
- sanitized host metadata;
- metrics;
- service state;
- port numbers;
- redacted IP summaries;
- public certificate metadata;
- aggregate attack counts;
- approved successful-login source metadata.

### 16.2 Data yang Tidak Boleh Disimpan

- private keys;
- passwords;
- database credentials;
- raw `.env`;
- request bodies;
- full auth logs tanpa sanitasi;
- personal data pengguna aplikasi;
- SQL literals;
- session cookies/tokens.

### 16.3 Retention

- Raw probe evidence: 30 hari.
- Minute/hour aggregates: 90 hari.
- Daily aggregates: 1 tahun.
- Alerts dan audit logs: 1 tahun untuk pilot.
- Manual purge harus diaudit.

---

## 17. Observability Platform

Hermes Sentinel harus memonitor dirinya sendiri.

### 17.1 Metrics

- scheduler last tick;
- queue depth;
- oldest queued job;
- worker heartbeat;
- job duration;
- probe success/error per type;
- database latency;
- notification delivery latency;
- Rust process RSS/CPU;
- HTTP request latency/error.

### 17.2 Logs

Structured JSON:

- correlation_id;
- run_id;
- job_id;
- server_id;
- check_code;
- result status;
- duration;
- error class;
- no raw secret.

### 17.3 Health Endpoints

- `/health/live` — process hidup.
- `/health/ready` — database/queue ready.
- `/health/deep` — protected, memeriksa dependency lebih dalam.

### 17.4 Self-Monitoring

Gunakan external uptime probe agar kegagalan Sentinel tetap terlihat ketika Sentinel sendiri mati.

---

## 18. Failure Modes

| Failure | Behavior | Alert/Recovery |
|---|---|---|
| Target SSH timeout | mark unreachable, no fake zero | after 3 failures |
| Host key mismatch | stop authentication | immediate critical |
| Auth rejected | auth_failed | critical after confirmation |
| Command output malformed | collector_error | warning/critical by duration |
| Cloudflare API denied | unavailable telemetry | warning, no zero threats |
| Queue down | jobs accumulate | self-alert |
| Scheduler down | stale checks | self-alert |
| Telegram down | retry + record failed delivery | dashboard alert |
| Database unavailable | fail request safely | readiness false |
| Duplicate scheduler | lock prevents overlap | log skipped run |
| Long probe | timeout and kill child | bounded error |
| Secret missing | fail closed | configuration critical |
| Framework upgrade break | CI blocks deploy | retain old binary |
| Migration failure | abort before switch | old release remains |
| Partial deploy | atomic release switch | rollback binary |

---

## 19. Testing Strategy

Laravel Rust menyediakan full-stack HTTP tests dan parallel test execution.[5] Untuk proyek ini, database test harus sepenuhnya terpisah dari production dan memiliki guard fail-closed.

### 19.1 Test Database Safety

Wajib sebelum test:

- `APP_ENV=testing`;
- database host bukan production;
- nama database berakhiran `_test`;
- credential berbeda;
- CI ephemeral database;
- abort jika salah satu guard gagal.

Dilarang menjalankan test suite terhadap database production.

### 19.2 Unit Tests

- rule evaluation;
- status aggregation;
- fingerprint generation;
- evidence sanitizer;
- time window calculation;
- cooldown/escalation;
- lifecycle transition.

### 19.3 Integration Tests

- PostgreSQL repositories;
- queue dispatch;
- alert transactional upsert;
- notification idempotency;
- maintenance suppression;
- retention cleanup.

### 19.4 Feature Tests

- login/logout;
- RBAC;
- inventory CRUD;
- dashboard filters;
- acknowledge alert;
- maintenance window;
- report rendering.

### 19.5 Contract Tests

Collector JSON schema fixtures:

- healthy;
- unreachable;
- permission denied;
- malformed output;
- timeout;
- partial metrics;
- Fail2ban inactive;
- host key changed.

### 19.6 Security Tests

- viewer write denied;
- secret redaction;
- CSRF;
- brute-force throttling;
- path/command injection attempts;
- oversized collector output;
- SSRF prevention;
- host/IP validation.

### 19.7 Load Tests

Pilot target:

- 100 servers;
- 15 checks/server;
- interval 5 menit;
- 300 probe jobs/menit peak;
- dashboard p95 < 500 ms untuk query normal.

---

## 20. UX Requirements

### 20.1 Design Direction

- clean, premium, modern, minimal;
- dark/light mode opsional;
- severity color tidak menjadi satu-satunya sinyal;
- dense tetapi terbaca;
- mobile untuk alert triage, desktop untuk investigation.

### 20.2 Fleet Dashboard Layout

1. Global status strip.
2. Critical alerts.
3. Server grid/table.
4. Trend cards.
5. Recent recoveries.
6. Monitoring gaps.

### 20.3 Empty and Unknown States

- `No incidents` berbeda dari `No telemetry`.
- `0 banned` berbeda dari `Fail2ban inactive`.
- `No failed login observed` berbeda dari `auth log inaccessible`.
- `Server retired` berbeda dari `server down`.

### 20.4 Accessibility

- keyboard navigation;
- semantic labels;
- contrast WCAG AA;
- severity icon + text;
- timestamp dengan timezone terlihat.

---

## 21. API Surface MVP

### 21.1 Web Routes

```text
GET    /dashboard
GET    /servers
POST   /servers
GET    /servers/{id}
PATCH  /servers/{id}
POST   /servers/{id}/maintenance
GET    /alerts
GET    /alerts/{id}
POST   /alerts/{id}/acknowledge
POST   /alerts/{id}/resolve
GET    /reports/weekly
GET    /audit-logs
```

### 21.2 Internal Job Commands

```text
sentinel monitor:dispatch
sentinel monitor:server {server_id}
sentinel report:weekly
sentinel retention:prune
sentinel notifications:retry
```

### 21.3 No Public Collector API in MVP

Collector dipanggil oleh worker, bukan menerima inbound command dari Internet.

---

## 22. Initial Fleet Scope

### Phase 1 Pilot

1. Sumopod Syahrizaldev.
2. Sumopod Asabisa.
3. Ciputat.

### Phase 2 Expansion

4. Sumopod Motoreko.
5. Motoreko Serpong setelah akses dipulihkan.
6. SaungGroup.
7. SimpleAqiqah.
8. Lavande Residence setelah database exposure diperbaiki.
9. Lavande Tiket setelah SSH dapat diverifikasi.

### Fleet Lifecycle Rule

Server pensiun tidak boleh muncul sebagai target aktif atau jump dependency.

---

## 23. Delivery Plan

### Phase 0 — Technical Spike (3–5 hari)

Deliverables:

- Laravel Rust project bootstrap;
- PostgreSQL connection;
- login admin;
- satu server model;
- HTTP probe async;
- queue + scheduler proof;
- release binary;
- CI compile/test time measurement.

Gate:

- tidak ada blocker framework untuk auth/database/queue/scheduler;
- test dapat dijalankan aman;
- binary deploy dapat direproduksi.

### Phase 1 — MVP Core (2 minggu)

- inventory;
- check definitions;
- HTTP/TLS/TCP;
- SSH collector contract;
- result storage;
- rule engine;
- dashboard dasar.

### Phase 2 — Alerting (1 minggu)

- alert lifecycle;
- Telegram;
- deduplication;
- acknowledge/recovery;
- maintenance window.

### Phase 3 — Security & Reporting (1 minggu)

- Fail2ban;
- SSH auth summary;
- listeners/firewall snapshot;
- Cloudflare summary;
- weekly report;
- audit trail.

### Phase 4 — Pilot Observation (4 minggu)

- representative traffic;
- false-positive review;
- framework issue log;
- resource benchmark;
- decision review.

---

## 24. Laravel Rust Pilot Scorecard

| Dimension | Metric | Pass Gate |
|---|---|---|
| Correctness | acceptance tests | 100% critical tests pass |
| Reliability | missed scheduled runs | < 1% excluding target outage |
| Performance | dashboard p95 | < 500 ms |
| Worker efficiency | steady RSS | no unbounded growth in 7 days |
| Compile UX | incremental build | acceptable for daily iteration |
| CI | full build/test | target < 15 min |
| Operability | deploy/rollback | documented and exercised |
| Ecosystem | blockers requiring custom crate | <= 2 material blockers |
| Security | critical findings | zero unresolved before pilot go-live |
| Maintainability | developer review | no framework-specific dead end |

### 24.1 Go Decision

Lanjut memakai Laravel Rust untuk internal tools jika:

- seluruh critical acceptance criteria terpenuhi;
- pilot stabil 4 minggu;
- tidak ada data loss/secret exposure;
- upgrade framework dapat dilakukan dengan biaya wajar;
- developer dapat debug incident tanpa bergantung pada undocumented behavior.

### 24.2 Stop/Pivot Decision

Pivot ke Axum murni atau Laravel PHP jika:

- framework beta menghalangi fitur inti;
- migration/auth/queue tidak stabil;
- compile/deploy melampaui batas operasional;
- observability/debugging tidak memadai;
- upgrade minor memerlukan rewrite besar berulang.

---

## 25. Acceptance Criteria

### AC-01 Fleet

- Owner dapat menambah dan mengubah server.
- Server retired tidak dijadwalkan.
- Duplicate label ditolak.

### AC-02 Probes

- HTTP/TLS/TCP dan SSH collector menghasilkan status terstruktur.
- Semua probe memiliki timeout.
- SSH failure tidak menjadi metric nol.

### AC-03 Rules

- Rule fixture menghasilkan severity dan reason code deterministik.
- Recovery threshold dihormati.
- Policy version tersimpan pada alert.

### AC-04 Alerting

- Alert yang sama tidak dikirim berulang dalam cooldown.
- Recovery menghasilkan satu pesan.
- Telegram failure tercatat dan dapat retry idempotent.

### AC-05 Security

- Tidak ada secret pada database, log, UI, atau Telegram.
- Viewer tidak dapat melakukan write.
- Collector tidak dapat menjalankan command di luar allowlist.
- Database aplikasi Sentinel tidak terbuka ke Internet.

### AC-06 Testing

- Unit/integration/feature tests lolos.
- Test database guard gagal bila diarahkan ke nama/host production.
- CI tidak dapat deploy bila test gagal.

### AC-07 Operations

- Backup dan restore Sentinel diuji.
- Rollback binary diuji.
- Worker benar-benar memakai versi baru setelah deploy.
- External health monitor aktif.

### AC-08 Reports

- Weekly report memuat semua server active.
- Unreachable ditulis sebagai unavailable.
- Counter kumulatif tidak disebut “minggu ini”.
- Cloudflare `threats` disebut threats flagged, bukan serangan berhasil.

---

## 26. Definition of Done

Sebuah fitur dianggap selesai jika:

- requirement dan acceptance criteria terpenuhi;
- authorization policy ada;
- validation dan error handling ada;
- migration reversible atau rollback strategy terdokumentasi;
- test otomatis ada;
- structured logging ada;
- metric/health impact dipertimbangkan;
- secret redaction diverifikasi;
- dokumentasi operator diperbarui;
- UI state loading/error/empty selesai;
- code review selesai;
- staging smoke test berhasil;
- tidak ada perubahan production tanpa approval.

MVP dianggap selesai jika seluruh AC critical terpenuhi dan pilot tiga server berjalan minimal tujuh hari tanpa data loss, duplicate storm, atau secret leakage.

---

## 27. Backlog Prioritas

### P0

- Project bootstrap dan pinned toolchain.
- Auth/RBAC.
- Server inventory.
- Probe scheduler/queue.
- HTTP/TLS/TCP.
- SSH collector safe contract.
- Rule engine.
- Alert deduplication.
- Telegram.
- Dashboard.
- Audit log.
- Test DB guard.

### P1

- Cloudflare integration.
- Weekly report.
- Maintenance window.
- Trend aggregation.
- Listener drift.
- Login source drift.
- Certbot status.
- Export CSV.

### P2

- WebSocket realtime.
- Multi-channel notification.
- Runbook links.
- Incident postmortem template.
- SSO.
- Team ownership.
- Metric anomaly detection deterministik.

### Explicitly Deferred

- AI incident summary.
- Automated remediation.
- Vulnerability scanning.
- Commercial multi-tenancy.

---

## 28. Open Decisions

1. Queue backend MVP: PostgreSQL/database queue atau Redis?
2. Deployment: Laravel Cloud atau self-hosted VM terpisah?
3. Secret storage: mounted files, Vault, atau provider secret manager?
4. Collector topology: central SSH atau lightweight per-host agent?
5. Data retention final setelah 30-day pilot?
6. Apakah Cloudflare Security Events detail tersedia pada plan/token saat ini?
7. Apakah dashboard hanya internal VPN atau public HTTPS dengan additional access layer?
8. Apakah Telegram menjadi satu-satunya alert channel pada MVP?
9. Apakah hostname/IP perlu dienkripsi at rest pada fase berikutnya?
10. Batas concurrency aman per provider/server?

### Rekomendasi Default

- Database queue untuk spike, Redis bila locking/throughput membutuhkan.
- Self-hosted staging terpisah untuk mempelajari binary deployment.
- Secret mounted files mode `600`.
- Central SSH collector dengan forced-command account.
- Dashboard di belakang Cloudflare Access atau VPN.
- Telegram sebagai channel tunggal MVP.

---

## 29. Risks dan Mitigasi

| Risk | Impact | Mitigation |
|---|---|---|
| Laravel Rust masih 0.x | API berubah | pin version, upgrade gate, exit plan |
| Collector key bocor | fleet exposure | dedicated restricted account, source restriction, rotation |
| Monitoring membebani server | latency production | bounded commands, interval, per-host concurrency 1 |
| False positive storm | alert fatigue | consecutive threshold, dedup, cooldown |
| Unknown dianggap healthy | missed incident | explicit UNKNOWN/UNREACHABLE semantics |
| Secret masuk log | security incident | allowlist fields, sanitizer, tests |
| Scheduler overlap | duplicate jobs | shared lock + unique slot key |
| Queue worker versi lama | logic drift | restart workers every deploy |
| Migration failure | outage/data risk | backup verified, run once, abort deploy |
| Test menyentuh production | data loss | independent credentials + fail-closed guards |
| Retired host tetap dipakai | monitoring blind spot | lifecycle + dependency validation |
| Dashboard menjadi target | compromise | key controls, HTTPS, WAF/access layer, patches |

---

## 30. Recommended Repository Structure

```text
hermes-sentinel/
├── Cargo.toml
├── Cargo.lock
├── rust-toolchain.toml
├── src/
│   ├── app.rs
│   ├── main.rs
│   ├── auth/
│   ├── models/
│   ├── handlers/
│   ├── policies/
│   ├── probes/
│   │   ├── http.rs
│   │   ├── tls.rs
│   │   ├── tcp.rs
│   │   ├── ssh.rs
│   │   └── cloudflare.rs
│   ├── rules/
│   ├── alerts/
│   ├── jobs/
│   ├── console/
│   ├── notifications/
│   └── sanitization/
├── database/
│   ├── migrations/
│   └── factories/
├── resources/
│   └── js/
├── tests/
│   ├── unit/
│   ├── feature/
│   ├── integration/
│   └── fixtures/
├── ops/
│   ├── systemd/
│   ├── collector/
│   └── runbooks/
└── docs/
    ├── architecture.md
    ├── threat-model.md
    └── incident-response.md
```

---

## 31. Sample Alert Messages

### Critical

```text
🔴 CRITICAL — Ciputat
PHP-FPM mengalami OOM kill baru.
Waktu: 01 Dec 2026 13:46 WIB
Bukti: kernel OOM event, service=php8.3-fpm
Occurrence: 1
Status: NEW
Lihat: https://sentinel.example/alerts/...
```

### Warning

```text
🟠 WARNING — Sumopod Syahrizaldev
Fail2ban tidak aktif atau jail sshd tidak tersedia.
Waktu: 01 Dec 2026 22:14 WIB
Reason: FAIL2BAN_INACTIVE
Status: NEW
```

### Unreachable

```text
🔴 CRITICAL — Motoreko Serpong
SSH tidak dapat diverifikasi setelah 3 percobaan.
TCP/22: timeout
Nilai Fail2ban: N/A (bukan 0)
Status: UNREACHABLE
```

### Recovery

```text
🟢 RECOVERED — Motoreko Serpong
SSH kembali dapat diakses.
Gangguan: 38 menit
Dua probe berturut-turut berhasil.
```

---

## 32. Implementation Guardrails

1. Jangan mengimplementasikan tombol restart sebagai shortcut.
2. Jangan menyimpan shell command arbitrer di database.
3. Jangan menggunakan `StrictHostKeyChecking=no`.
4. Jangan mengartikan timeout sebagai service mati tanpa pemisahan layer.
5. Jangan menggunakan angka kumulatif sebagai angka window.
6. Jangan menyebut Cloudflare threats sebagai compromise.
7. Jangan menjalankan test pada database production.
8. Jangan mengaktifkan fitur framework hanya karena tersedia.
9. Jangan menambahkan AI sebelum rule engine deterministik stabil.
10. Jangan menganggap backup valid tanpa restore test.

---

## 33. Keputusan Awal yang Disetujui oleh PRD

- Produk bernama kerja **Hermes Sentinel**.
- Pengguna awal adalah internal owner/operator.
- MVP read-only.
- Stack pilot Laravel Rust, PostgreSQL, Inertia React/TypeScript.
- Alert Telegram.
- Tiga server pilot.
- Tidak ada auto-remediation.
- Data disimpan UTC, UI default WIB.
- Rule engine deterministik.
- Framework beta diperlakukan sebagai eksperimen dengan exit gate.

---

## 34. Final Approval Checklist

- [ ] Nama produk kerja diterima.
- [ ] Tiga server pilot diterima.
- [ ] Deployment target dipilih.
- [ ] Queue backend dipilih.
- [ ] Secret storage dipilih.
- [ ] Telegram bot/channel ditetapkan.
- [ ] Retention diterima.
- [ ] Collector account model diterima.
- [ ] Rule thresholds direview.
- [ ] Spike 3–5 hari disetujui.

**Status akhir dokumen:** PRD siap dipakai sebagai dasar technical spike dan breakdown task implementasi. Tidak ada deployment atau perubahan production yang termasuk dalam persetujuan PRD ini.

## Sources

[1] https://laravel.com/rust — Laravel, reimagined in Rust
[2] https://laravel.com/rust/docs/development — Laravel Rust Development
[3] https://laravel.com/rust/docs/scheduling — Laravel Rust Task Scheduling
[4] https://laravel.com/rust/docs/authentication — Laravel Rust Authentication
[5] https://laravel.com/rust/docs/testing — Laravel Rust Testing
[6] https://laravel.com/rust/docs/deployment — Laravel Rust Deployment
[7] https://laravel.com/cloud/docs/deploy-guides/laravel-rust — Laravel Cloud Rust Deploy Guide

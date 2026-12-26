# JagaServer — Log per Domain (Login & Error)

**Dokumen desain 3 fase** · versi 1.0 · 2026-12-06
Untuk: Antigravity (implementasi) + Hermes (verifikasi)
Host acuan: `43.157.203.242` (JagaServer), target awal: Asabisa `149.41.192.3`, Ciputat `103.82.92.135`.

---

## 1. Ringkasan

Saat ini JagaServer hanya punya:
- audit login **aplikasi JagaServer sendiri** (`audit_logs`),
- ringkasan SSH/Fail2ban **per server** (collector).

Yang belum ada: login dan error **per domain/aplikasi** (nadibursa.my.id, aqiqahpro.my.id, office.asabisa.co.id, dst).

Tiga fase:

| Fase | Isi | Ubah aplikasi klien? | Akurasi login | Effort |
|---|---|---|---|---|
| 1 | Ringkasan log web per domain (4xx/5xx, hit ke path login, error log) | Tidak | Perkiraan (status HTTP) | 1–2 hari |
| 2 | Event login/exception dari aplikasi Laravel (ingest bertanda tangan) | Ya (kecil) | Akurat per user | 2–3 hari |
| 3 | Log shipping penuh (Vector → Loki) + Grafana untuk forensik/raw search | Tidak | — (raw) | 3–5 hari |

Prinsip: **jangan simpan raw log di PostgreSQL JagaServer** (pengecualian terbatas 48 jam: `raw_request_events`, lihat [Traffic & Attacks Fase A](traffic-attacks-fase-a.md)). Fase 1–2 menyimpan ringkasan/event terstruktur; raw log tetap di server dan hanya dikirim ke Loki pada Fase 3.

---

## 2. Arsitektur

```mermaid
flowchart LR
    subgraph HOST["Server target (5 host)"]
        NG["nginx / Caddy / Apache<br/>access + error log"]
        APP["Aplikasi Laravel PHP<br/>login & exception"]
        COL["sentinel-collector<br/>(read-only)"]
        VEC["Vector agent<br/>(Fase 3)"]
    end

    subgraph JAGA["JagaServer (43.157.203.242)"]
        DISP["monitor:dispatch<br/>tiap 5 menit"]
        ING["POST /api/ingest/events<br/>(Fase 2)"]
        DB[("PostgreSQL<br/>domain_log_summaries<br/>domain_events")]
        UI["UI /servers/{id}<br/>tab Domain"]
        ALERT["Alert engine<br/>+ Telegram"]
    end

    subgraph OBS["Observability (Fase 3)"]
        LOKI[("Loki")]
        GRAF["Grafana"]
    end

    COL -- "SSH: snapshot (web_domains)" --> DISP
    DISP --> DB
    APP -- "HTTPS + HMAC" --> ING
    ING --> DB
    DB --> UI
    DB --> ALERT
    ALERT --> TG["Telegram"]
    NG -- "tail log" --> VEC
    VEC --> LOKI
    LOKI --> GRAF
    UI -. "link Explore" .-> GRAF
```

---

## 3. Sumber data

| Data | Sumber | Fase | Catatan |
|---|---|---|---|
| Request per domain, 4xx, 5xx | access log web server | 1 | Perlu log per vhost |
| Pesan error web | error log web server | 1 | Ambil 3 teratas per window |
| Login sukses/gagal per user | aplikasi (event Laravel) | 2 | Tidak bisa dari access log |
| Exception aplikasi | `laravel.log` / handler | 2 | Kirim ringkas, bukan stack penuh |
| Raw log untuk forensik | file log | 3 | Loki, retensi 14–30 hari |

### 3.1 Kondisi nyata hari ini

- Asabisa: sebagian besar vhost menulis ke `access.log` gabungan (format combined, **tanpa** `$host`), hanya `9router` yang punya file sendiri.
- Artinya Fase 1 **wajib** menambahkan log per domain. Tanpa itu, domain tidak bisa dipisahkan.
- Syahrizaldev memakai Caddy; logging per site belum aktif.

---

## 4. FASE 1 — Ringkasan per domain

### 4.1 Perubahan web server

**nginx** — tambahkan format + file per vhost (idempotent, lewat include):

```nginx
# /etc/nginx/conf.d/00-jaga-log.conf
log_format jaga '$remote_addr - $remote_user [$time_local] '
                '"$request" $status $body_bytes_sent '
                '"$http_referer" "$http_user_agent" $request_time';
```

Di setiap `server {}`:

```nginx
access_log /var/log/nginx/jaga/<domain>.access.log jaga;
error_log  /var/log/nginx/jaga/<domain>.error.log warn;
```

**Caddy** (Syahrizaldev):

```caddy
server.izaldev.my.id {
    log {
        output file /var/log/caddy/jaga/server.izaldev.my.id.log {
            roll_size 20mb
            roll_keep 5
        }
        format json
    }
}
```

**Apache**:

```apache
CustomLog /var/log/apache2/jaga/<domain>.access.log combined
ErrorLog  /var/log/apache2/jaga/<domain>.error.log
```

Prosedur aman (per host): backup config → `nginx -t` / `caddy validate` → reload → cek file muncul → baru lanjut host berikutnya.

### 4.2 Kontrak collector (`web_domains`)

Tambahan di root JSON snapshot:

```json
"web_domains": [
  {
    "domain": "nadibursa.my.id",
    "source": "nginx",
    "window_seconds": 900,
    "requests": 1420,
    "status_2xx": 1301,
    "status_3xx": 44,
    "status_4xx": 61,
    "status_5xx": 14,
    "login_paths": [
      {"path": "/login", "total": 22, "ok": 8, "failed": 14}
    ],
    "top_errors": [
      {"message": "upstream timed out (110: Connection timed out)", "count": 9},
      {"message": "FastCGI sent in stderr: \"PHP Fatal error: Allowed memory size exhausted\"", "count": 3}
    ],
    "parse_errors": 0
  }
]
```

Aturan:
- Hanya file di `/var/log/nginx/jaga/`, `/var/log/caddy/jaga/`, `/var/log/apache2/jaga/` (allowlist).
- Baca **tail** maksimal 2 MB atau 15 menit terakhir, mana yang lebih dulu.
- Maksimal 50 domain per host; `top_errors` maksimal 3, pesan dipotong 200 karakter.
- Tidak ada query string, cookie, body, atau header Authorization di output.
- `parse_errors` > 0 ⇒ JagaServer menandai domain “data tidak lengkap”, bukan “0 error”.

### 4.3 Alur Fase 1

```mermaid
sequenceDiagram
    participant C as sentinel-collector
    participant J as JagaServer (dispatch)
    participant DB as PostgreSQL
    participant A as Alert engine
    participant T as Telegram

    J->>C: SSH snapshot
    C->>C: baca config vhost → daftar domain
    C->>C: tail access/error log 15 menit
    C->>C: hitung status, login path, top errors
    C-->>J: JSON web_domains
    J->>DB: upsert domain_log_summaries
    J->>A: evaluasi rule 5xx / login burst
    A->>DB: buat alert (dedup key)
    A->>T: kirim jika belum pernah / sudah resolve
```

### 4.4 Skema

```sql
CREATE TABLE domain_log_summaries (
    id              bigserial PRIMARY KEY,
    server_id       bigint NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    domain          varchar(255) NOT NULL,
    source          varchar(20) NOT NULL,          -- nginx|caddy|apache
    window_start    timestamptz NOT NULL,
    window_seconds  int NOT NULL,
    requests        int NOT NULL DEFAULT 0,
    status_2xx      int NOT NULL DEFAULT 0,
    status_3xx      int NOT NULL DEFAULT 0,
    status_4xx      int NOT NULL DEFAULT 0,
    status_5xx      int NOT NULL DEFAULT 0,
    login_paths     jsonb NOT NULL DEFAULT '[]'::jsonb,
    top_errors      jsonb NOT NULL DEFAULT '[]'::jsonb,
    parse_errors    int NOT NULL DEFAULT 0,
    collected_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (server_id, domain, window_start)
);

CREATE INDEX domain_log_summaries_recent
    ON domain_log_summaries (server_id, domain, collected_at DESC);
```

Retensi: 30 hari (`DELETE ... WHERE collected_at < now() - interval '30 days'` tiap jam).

### 4.5 UI

Di `/servers/{id}` tambah tab **Domain**:
- kartu per domain: request, 4xx, 5xx, login ok/gagal, sparkline 24 jam;
- daftar `top_errors` dengan waktu terakhir;
- badge “data tidak lengkap” kalau `parse_errors > 0`;
- link ke detail domain `/servers/{id}/domains/{domain}`.

### 4.6 Alert Fase 1

| Rule | Kondisi | Dedup |
|---|---|---|
| `WEB_5XX_SPIKE` | 5xx ≥ 10 dalam 5 menit ATAU rasio 5xx > 2% | 15 menit per domain |
| `WEB_ERROR_LOG` | pesan error baru muncul ≥ 3× dalam 15 menit | 30 menit per domain+pesan |
| `WEB_LOG_MISSING` | file log domain tidak ada / `parse_errors` > 0 | 1 jam |
| `LOGIN_FAILED_BURST` | login failed ≥ 20 dalam 5 menit | 15 menit per domain |

### 4.7 Acceptance Fase 1

1. Tambah log vhost di Asabisa untuk 3 domain → file muncul dan terisi.
2. `snapshot` mengembalikan `web_domains` dengan angka yang cocok dengan `grep -c`.
3. `monitor:dispatch` menyimpan 1 baris per domain per window.
4. UI menampilkan 3 domain; domain tanpa log berlabel “data tidak lengkap”.
5. Trigger 5xx buatan (endpoint rusak sementara) → tepat 1 alert, tidak berulang dalam 15 menit.
6. Tidak ada query string/cookie/token di payload maupun DB (dicek dengan grep).

---

## 5. FASE 2 — Login & exception akurat dari aplikasi

### 5.1 Endpoint ingest

```
POST /api/ingest/events
Headers:
  Content-Type: application/json
  User-Agent: JagaServer-Ingest/1.0
  X-Jaga-Server:  <server_id>
  X-Jaga-Timestamp: <unix seconds>
  X-Jaga-Signature: sha256=<hex(HMAC_SHA256(sha256(secret), timestamp + "." + body))>
Body (maks 8 KB):
{
  "domain": "aqiqahpro.my.id",
  "kind": "login_success" | "login_failed" | "exception",
  "occurred_at": "2026-12-06T13:40:00Z",
  "user_ref": "user:8123",          // opsional, user id atau salted hash
  "ip": "103.x.x.x",
  "path": "/login",
  "message": "SQLSTATE[HY000] ...", // dipotong 300 char
  "severity": "error"
}
```

Aturan:
- Tolak timestamp lebih dari 5 menit (replay).
- `occurred_at` klien divalidasi dalam rentang `[now - 24 jam, now + 5 menit]`; jika kosong/invalid/di luar rentang, fallback ke `now`.
- Signature salah → 401; server tidak terdaftar / domain bukan milik server → 403; rate limit (IP & 120 event/menit/server) → 429; payload > 8 KB → 413.
- Token harus aktif (`revoked_at IS NULL`) dan memiliki scope `events`.
- Domain harus terdaftar di `servers.public_domains` atau sudah memiliki baris di `domain_log_summaries` (jalankan Fase 1 atau isi `public_domains` terlebih dahulu sebelum mengaktifkan producer Fase 2, jika tidak akan ditolak `403`).
- Simpan `user_ref` (disarankan user ID; email di-hash dengan salt server-side).
- Idempotency: `event_hash = sha256(server_id|domain|kind|X-Jaga-Timestamp|user_ref|ip|message)` unik (`event_hash` tidak memuat `occurred_at`/`path`/`severity`, sehingga dua event identik dalam detik Unix yang sama digabung menjadi satu baris); replay persis mengembalikan `200 {"ok":true,"deduplicated":true}`, event baru `201 {"ok":true,"id":N}`.

> **Catatan Cloudflare WAF (Produksi):**
> Hostname produksi (`server.izaldev.my.id`) berada di belakang Cloudflare proxy sehingga klien non-browser default (mis. `Python-urllib` atau Guzzle tanpa User-Agent) berisiko terkena blokir **403 error 1010** (Bot/Browser Integrity Check).
> 1. Semua klien ingest **wajib** mengirim `User-Agent: JagaServer-Ingest/1.0`.
> 2. Di Cloudflare WAF tambahkan skip rule untuk IP server aplikasi:
>    `http.request.uri.path eq "/api/ingest/events" and ip.src in {<IP_SERVER_APLIKASI>}`
>    (atau gunakan hostname ingest khusus grey-cloud DNS yang dibatasi IP).

### 5.2 Sisi Laravel PHP

`config/jaga.php` + `.env`:

```php
// .env
JAGA_INGEST_URL=https://ingest.izaldev.my.id/api/ingest/events
JAGA_INGEST_SERVER_ID=3
JAGA_INGEST_SECRET=...        # disimpan di secret manager, bukan git
```

Listener (ringkas):

```php
// app/Listeners/ReportAuthEvent.php
public function handle($event): void
{
    dispatch(function () use ($event) {
        $kind = $event instanceof Failed ? 'login_failed' : 'login_success';
        Http::withHeaders(signature_headers())
            ->timeout(2)
            ->post(config('jaga.url'), [
                'domain' => config('jaga.domain'),
                'kind' => $kind,
                'occurred_at' => now()->toIso8601String(),
                'user_ref' => 'user:'.$event->user?->getAuthIdentifier(),
                'ip' => request()->ip(),
                'path' => request()->path(),
            ]);
    })->onQueue('jaga');
}
```

Exception handler (`bootstrap/app.php`):

```php
->withExceptions(function (Exceptions $exceptions) {
    $exceptions->report(function (Throwable $e) {
        if (! app()->runningInConsole()) {
            dispatch(fn () => Http::withHeaders(signature_headers())
                ->timeout(2)
                ->post(config('jaga.url'), [
                    'domain' => config('jaga.domain'),
                    'kind' => 'exception',
                    'occurred_at' => now()->toIso8601String(),
                    'message' => Str::limit($e->getMessage(), 300),
                    'severity' => 'error',
                ]));
        }
    });
})
```

Catatan: kirim lewat queue supaya request pengguna tidak melambat; kalau queue mati, event hilang — itu diterima (best effort), bukan alasan menahan request.

### 5.3 Alur Fase 2

```mermaid
sequenceDiagram
    participant U as User
    participant L as Laravel app
    participant Q as Queue worker
    participant J as JagaServer /api/ingest/events
    participant DB as PostgreSQL
    participant T as Telegram

    U->>L: POST /login
    L->>L: Auth event / exception
    L->>Q: job (async)
    Q->>J: POST /api/ingest/events + HMAC
    J->>J: validasi timestamp, signature, rate limit
    J->>DB: insert domain_events (dedup hash)
    J->>T: alert jika login_failed burst / exception baru
```

### 5.4 Skema

```sql
CREATE TABLE ingest_tokens (
    id bigserial PRIMARY KEY,
    server_id bigint NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name varchar(100) NOT NULL,
    secret_hash text NOT NULL,             -- sha256(secret), bukan secret
    scopes jsonb NOT NULL DEFAULT '["events"]'::jsonb,
    last_used_at timestamptz,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE domain_events (
    id bigserial PRIMARY KEY,
    server_id bigint NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    domain varchar(255) NOT NULL,
    kind varchar(30) NOT NULL,             -- login_success|login_failed|exception
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    user_ref varchar(120),
    ip inet,
    path varchar(255),
    message varchar(300),
    severity varchar(20),
    event_hash char(64) NOT NULL,
    UNIQUE (event_hash)
);

CREATE INDEX domain_events_lookup
    ON domain_events (server_id, domain, kind, occurred_at DESC);
```

Retensi: 90 hari untuk `login_failed`/`exception`, 30 hari untuk `login_success` (kebijakan bisa diubah).

### 5.5 Aturan alert Fase 2

| Rule | Kondisi | Dedup |
|---|---|---|
| `APP_LOGIN_FAILED_BURST` | ≥ 10 gagal / 5 menit per domain | 15 menit |
| `APP_LOGIN_NEW_IP` | sukses dari IP yang belum pernah untuk user_ref itu | 1 hari per user+IP |
| `APP_EXCEPTION_NEW` | pesan (di-normalisasi) belum pernah 7 hari | 1 jam per domain+pesan |
| `APP_EXCEPTION_SPIKE` | ≥ 5 exception / 5 menit | 15 menit |

Normalisasi pesan: buang angka, UUID, path absolut, hash → supaya “exception baru” tidak banjir.

### 5.6 Acceptance Fase 2

1. Login sukses di aplikasi uji → 1 baris `login_success`, user_ref benar, tidak ada email.
2. Login gagal 3× → 3 baris `login_failed`.
3. Lempar exception uji → 1 baris `exception`, pesan ≤ 300 char.
4. Replay body yang sama > 5 menit → 401; signature salah → 401.
5. 200 event dalam 1 menit → 429 setelah 120.
6. Alert burst muncul sekali, resolve setelah 15 menit tanpa event.
7. Tidak ada secret di log JagaServer.

---

## 6. FASE 3 — Log shipping penuh (forensik)

### 6.1 Arsitektur

```mermaid
flowchart LR
    subgraph H["Host target"]
        F1["/var/log/nginx/jaga/*.log"]
        F2["/var/log/caddy/jaga/*.log"]
        F3["/var/www/*/storage/logs/laravel.log"]
        V["Vector agent"]
    end
    V -->|"HTTP batched, label server+domain"| L[("Loki")]
    L --> G["Grafana"]
    G --> U["Operator"]
    J["JagaServer UI"] -. "deep link query" .-> G
```

### 6.2 Konfigurasi Vector (contoh)

```toml
[sources.jaga_nginx]
type = "file"
include = ["/var/log/nginx/jaga/*.access.log", "/var/log/nginx/jaga/*.error.log"]

[sources.jaga_laravel]
type = "file"
include = ["/var/www/*/storage/logs/laravel.log"]

[transforms.add_labels]
type = "remap"
inputs = ["jaga_nginx", "jaga_laravel"]
source = '''
  .server = "asabisa"
  .domain = parse_regex!(.file, r'/jaga/(?P<d>[^/]+)\.(access|error)\.log$').d
'''

[sinks.loki]
type = "loki"
inputs = ["add_labels"]
endpoint = "http://10.0.0.10:3100"
labels.server = "{{ server }}"
labels.domain = "{{ domain }}"
```

### 6.3 Retensi & kapasitas

- Loki: 14 hari default, 30 hari untuk `login`/`error` (stream terpisah).
- Estimasi Asabisa: ~15 ribu request/hari ≈ 3–5 MB/hari terkompresi; 30 hari < 200 MB.
- Jangan aktifkan Fase 3 untuk semua host sekaligus; mulai 1 host, ukur.

### 6.4 Grafana

Dashboard minimum:
- request/detik per domain,
- rasio 5xx,
- login gagal per domain,
- daftar exception terbaru (Loki query),
- panel “server” dan “domain” sebagai variabel.

JagaServer menyimpan `grafana_base_url` di `system_settings` dan menampilkan tombol **Explore logs** per domain.

### 6.5 Acceptance Fase 3

1. Vector jalan sebagai service, restart otomatis.
2. Log baru muncul di Loki < 10 detik.
3. Label `server` dan `domain` benar untuk 3 domain uji.
4. Query Grafana mengembalikan baris yang sama dengan `tail` di server.
5. Tidak ada kredensial/token di label maupun isi log (uji dengan pola `Bearer`, `password`, `token`).
6. Retensi terbukti: data > 14 hari terhapus.

---

## 7. Keamanan & privasi (semua fase)

- **Path allowlist** di collector; tolak `../`, symlink keluar direktori.
- **Redaksi**: hapus query string, cookie, header `Authorization`, email, nomor telepon; `user_ref` pakai ID/hash.
- **Batas ukuran**: 2 MB per file tail; 8 KB per event; 300 char per pesan; 50 domain/host.
- **Rate limit** ingest 120/menit/server; collector timeout 20 detik.
- **Token**: per server, disimpan hash, bisa dicabut; rotasi 90 hari.
- **Control char** dibuang dari log sebelum disimpan (cegah log injection).
- **Fail closed**: signature/timestamp gagal → tolak; jangan simpan body mentah.
- **Akses UI**: hanya owner/operator; domain detail mengikuti RBAC server.

---

## 8. Model data ringkas

```mermaid
erDiagram
    SERVERS ||--o{ DOMAIN_LOG_SUMMARIES : has
    SERVERS ||--o{ DOMAIN_EVENTS : has
    SERVERS ||--o{ INGEST_TOKENS : has
    DOMAIN_LOG_SUMMARIES {
        bigint id
        bigint server_id
        text domain
        timestamptz window_start
        int requests
        int status_5xx
    }
    DOMAIN_EVENTS {
        bigint id
        bigint server_id
        text domain
        text kind
        timestamptz occurred_at
        text event_hash
    }
    INGEST_TOKENS {
        bigint id
        bigint server_id
        text secret_hash
        timestamptz revoked_at
    }
```

---

## 9. Operasional

| Job | Frekuensi | Isi |
|---|---|---|
| `monitor:dispatch` | 5 menit | probe + `web_domains` |
| `logs:prune` | 1 jam | hapus ringkasan > 30 hari |
| `events:prune` | 1 jam | hapus event sesuai retensi per kind |
| `logs:rotate-check` | 1 hari | cek file log tumbuh, ukuran, permission |

Backup: tabel ringkasan ikut backup PostgreSQL harian; raw log tidak perlu di-backup.

---

## 10. Rencana kerja

| Fase | Langkah | Estimasi |
|---|---|---|
| 1 | Config log vhost (per host) | 0,5 hari |
| 1 | Collector `web_domains` + parser | 1 hari |
| 1 | Tabel, UI tab Domain, alert | 1 hari |
| 2 | Endpoint ingest + token + rate limit | 1 hari |
| 2 | Listener Laravel + exception handler (1 app pilot) | 1 hari |
| 2 | UI detail domain + alert | 0,5 hari |
| 3 | Vector + Loki + Grafana (1 host pilot) | 2 hari |
| 3 | Rollout + dashboard + retensi | 2 hari |

Total ± 8–9 hari kerja, bisa dipotong dengan pilot 1 host per fase.

---

## 11. Risiko & mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Config log salah → nginx gagal reload | Situs down | `nginx -t` + backup + reload, satu host per langkah |
| Log volume besar | Disk penuh | `roll_size`, rotasi harian, retensi 14 hari |
| Data sensitif masuk DB | Kebocoran | redaksi + review + uji grep pola sensitif |
| Collector membaca file di luar allowlist | Eskalasi | path allowlist + `readlink -f` + tolak symlink |
| App klien memblokir request karena ingest lambat | Latensi | kirim via queue, timeout 2 detik, best effort |
| Alert banjir | Alert fatigue | dedup + normalisasi pesan + threshold |
| Token bocor | Event palsu | hash di DB, rotasi, rate limit, audit |

---

## 12. Checklist go-live

**Fase 1**
- [ ] Log per vhost aktif di 1 host, `nginx -t` OK
- [ ] `web_domains` muncul di snapshot, angka cocok dengan grep
- [ ] Tabel + UI + alert jalan, dedup terbukti
- [ ] Tidak ada query string/token di DB

**Fase 2**
- [ ] Token ingest dibuat & disimpan hash
- [ ] Login sukses/gagal/exception tercatat benar di 1 app pilot
- [ ] Replay & signature salah ditolak
- [ ] Alert burst & exception baru terbukti

**Fase 3**
- [ ] Vector + Loki + Grafana jalan di 1 host
- [ ] Label domain benar, query cocok dengan tail
- [ ] Retensi & kapasitas terukur
- [ ] Deep link dari JagaServer berfungsi

---

## 13. Lampiran — contoh baris log

**nginx (format `jaga`)**
```
103.121.170.52 - - [06/Dec/2026:20:35:12 +0700] "POST /login HTTP/1.1" 302 412 "-" "Mozilla/5.0" 0.184
```

**nginx error**
```
2026/12/06 20:35:12 [error] 1234#1234: *5678 upstream timed out (110: Connection timed out) while reading response header from upstream, client: 103.121.170.52, server: nadibursa.my.id, request: "GET /api/flow HTTP/1.1"
```

**Laravel**
```
[2026-12-06 20:35:12] production.ERROR: SQLSTATE[08006] connection refused {"exception":"[object] (PDOException..."}
```

**Caddy (json)**
```json
{"level":"error","ts":1796553312.1,"logger":"http.log.error","msg":"dial tcp 127.0.0.1:3100: connect: connection refused","request":{"host":"nadibursa.my.id","uri":"/api/flow","method":"GET"},"status":502}
```

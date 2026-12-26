# Traffic & Attacks Monitor: Fase A

2026-12-26 · status: **rancangan disetujui, kode dan test selesai di branch, belum di-deploy**.

Scope terkunci ke versi pasif: tidak ada WAF, tidak ada badge "Blocked", dan tidak ada halaman Summary/funnel.

## 1. Keputusan

| # | Topik | Yang disetujui |
|---|---|---|
| 1 | Data mentah per request disimpan di PostgreSQL. Ini mengubah prinsip di `jagaserver-logging-3-fase.md` bagian 1 ("jangan simpan raw log di PostgreSQL JagaServer"). | Pengecualian terbatas: maksimal 200 baris/host/siklus, retensi 48 jam, tanpa query string |
| 2 | Titik di globe butuh lat/long, sedangkan GeoLite2-Country dan ASN tidak memuatnya. | Titik tengah negara, tanpa kolom koordinat |
| 3 | Rule quick-filter di bagian 6. | Sesuai daftar di bagian 6, tanpa "High score" |

## 2. Yang harus dicek di host sebelum deploy

1. **IP asli pengunjung.** Untuk domain di belakang proxy Cloudflare, `$remote_addr` berisi IP Cloudflare kecuali web server dikonfigurasi. Tanpa ini, negara dan ASN salah untuk semua domain tersebut.
   - nginx: `set_real_ip_from` untuk rentang IP Cloudflare dan `real_ip_header CF-Connecting-IP`.
   - Caddy: `trusted_proxies` dan `client_ip_headers CF-Connecting-IP`. Collector membaca `request.client_ip`, lalu `request.remote_ip` sebagai cadangan.
   - Header hanya boleh dipercaya dari rentang IP Cloudflare, karena klien bisa memalsukannya.
2. **Versi helper di host.** Aplikasi membaca `top_paths`, tetapi `sentinel-web-domains` di repo ini tidak mengirimnya. Helper di host mungkin lebih baru daripada repo. Bandingkan `sha256sum /usr/local/sbin/sentinel-web-domains` di semua host dengan repo, dan masukkan versi host ke repo dulu kalau berbeda. Kalau tidak, deploy bisa menghapus fitur yang sudah jalan.

## 3. Tabel `raw_request_events`

Migration: `database/migrations/0001_01_01_000020_create_raw_request_events_table.rs`

- Kolom sesuai task. `verdict` dibatasi check constraint ke `logged`, `checked`, `blocked`, default `logged`. Fase A tidak pernah menulis `blocked`.
- `asn_number` memakai bigint karena nomor ASN 32-bit tidak muat di integer bertanda.
- Index `(server_id, occurred_at)` sesuai task, ditambah index `received_at` untuk job prune.

Ukuran pada kasus terburuk (5 host, 200 baris setiap 5 menit, 48 jam = 576.000 baris), diukur di PostgreSQL 16 dengan data sintetis:

| Ukuran | Hasil |
|---|---|
| Tabel + index | 161 MB + 66 MB, sekitar 412 byte/baris |
| Ranking IP 24 jam | 58 ms |
| Hapus 12.000 baris lama | 4 ms |

**Retensi:** command `requests:prune` tiap jam, menghapus `received_at` yang lebih tua dari 48 jam. `received_at` dipakai supaya jam host yang salah tidak membuat baris tersimpan selamanya.

## 4. Perubahan `sentinel-web-domains`

### 4.1 Output

Setiap entri domain mendapat satu field opsional. Bentuk lama tidak berubah, jadi `sentinel-collector` tidak perlu diubah dan aplikasi versi lama mengabaikan field ini.

```json
{
  "domain": "nadibursa.my.id",
  "requests": 1420,
  "recent_requests": [
    {
      "ip": "103.121.170.52",
      "path": "/login",
      "method": "POST",
      "status": 302,
      "user_agent": "Mozilla/5.0 ...",
      "ts": 1798303000
    }
  ]
}
```

### 4.2 Aturan

- **Sumber:** baris access log yang memang sudah dibaca lewat `web-offsets.json`. Tidak ada file state baru dan tidak ada pembacaan file kedua.
- **Batas:** 200 baris terbaru per host per siklus, untuk semua domain digabung.
- **Batas byte:** total `recent_requests` maksimal 64 KB setelah menjadi JSON. Ini wajib, karena `parse_collector_output` menolak **seluruh** snapshot di atas 256 KB dan host akan tampak gagal dimonitor.
- **Path:** query string dibuang, maksimal 240 karakter. Segmen yang memuat 24 karakter alfanumerik atau lebih secara berurutan dan mengandung angka (misalnya token reset password) diganti `[redacted]`. Slug artikel dengan tanda hubung tidak terkena.
- **User agent:** maksimal 200 karakter.
- **Waktu:** `$time_local` nginx/Apache atau `ts` Caddy, dikirim sebagai detik Unix.
- **Baris rusak:** dilewati dan tidak menggagalkan ringkasan domain.
- **Tanpa state:** kalau helper jatuh ke mode `tail_lines`, `recent_requests` tidak dikirim, supaya baris yang sama tidak masuk berulang.

### 4.3 Hasil pengukuran prototipe

Diukur dengan prototipe terhadap log sintetis sebelum implementasi.

| Skenario | Output lama | Output baru | Waktu lama | Waktu baru | Baris terkirim |
|---|---|---|---|---|---|
| 10 domain, 30 request | 2,3 KB | 47,2 KB | 0,02 s | 0,03 s | 200 |
| 50 domain, 2.000 request | 10,6 KB | 57,1 KB | 0,11 s | 0,21 s | 200 |
| 50 domain, path dan user agent penuh karakter non-ASCII | 10,5 KB | 74,0 KB | 0,16 s | 0,44 s | 29 |

Batas waktu helper adalah 5 detik. Menjalankan helper kedua kali tidak mengirim baris yang sama lagi.

### 4.4 Sisi aplikasi

Kode: `src/actions/request_events.rs`, dipanggil dari `RunProbeJob`.

- Validasi ulang di Rust: IP harus valid, method masuk allowlist, status 100–599, dan `ts` antara 24 jam lalu sampai 5 menit ke depan. Teks lewat `sanitize_probe_text`. Data dari host tidak dipercaya begitu saja.
- **`recent_requests` tidak disimpan di `probe_results.metrics`.** Kolom itu disimpan 30 hari, jadi IP pengunjung akan bertahan jauh melewati retensi 48 jam dan halaman server ikut membesar. Baris dipisahkan dari snapshot sebelum `ProbeResult` dibuat.
- Simpan per batch dalam satu insert.
- `verdict`: status 403 dan 429 menjadi `checked`, selain itu `logged`. Status saja tidak membedakan penolakan oleh aplikasi dan oleh rule `deny` nginx, jadi keduanya terhitung `checked`.

### 4.5 Batasan yang harus terlihat di UI

- Data mentah adalah **sampel** ketika satu host menerima lebih dari 200 request per 5 menit. Angka "Requests in range" harus dari `domain_log_summaries`. Angka per benua, IP, dan ASN berasal dari sampel.
- Data baru datang tiap 5 menit. Polling 10–15 detik hanya memuat ulang data yang sama di antara siklus, jadi label "live" perlu menampilkan waktu data terakhir.

### 4.6 Rollout

1. Jalankan `python3 -I ops/logging/tests/test_web_domains.py`, lalu code review.
2. Deploy aplikasi dulu, baru helper.
3. Satu host percobaan selama 24 jam: pantau durasi probe, ukuran snapshot, dan `parse_errors`.
4. SHA yang sama ke semua host. Rollback cukup mengembalikan file helper lama, karena format `web-offsets.json` tidak berubah.

## 5. GeoIP

**Library:** crate [`maxminddb`](https://docs.rs/crate/maxminddb/0.30.0) (lisensi ISC, versi 0.34.1), dipakai di `src/geolite.rs`. Crate ini membaca file MMDB langsung, tanpa API eksternal.

| Database | Ukuran | Dipakai |
|---|---|---|
| GeoLite2-Country | sekitar 9 MB | Ya |
| GeoLite2-ASN | sekitar 12 MB | Ya |
| GeoLite2-City | sekitar 50 MB | Tidak |

- Angka Country dan ASN berasal dari kemasan ulang di npm (Juni 2026), jadi file resmi MaxMind bisa sedikit berbeda.
- Memuat Country dan ASN memakai sekitar 21 MB RAM. Lookup 200 IP ke kedua database selesai di bawah 1 ms.
- IP privat dan IP yang tidak ada di database disimpan dengan `country_code` null, lalu ditampilkan sebagai "Tidak diketahui".
- Benua diturunkan dari `country_code` lewat tabel statis, tanpa kolom baru.

**Jangan di-bundle ke git atau binary.** [EULA GeoLite](https://www.maxmind.com/en/geolite/eula) membatasi penyebaran ulang, mewajibkan versi lama dihapus dalam 30 hari setelah rilis baru, dan mewajibkan atribusi MaxMind di produk. File diletakkan di server JagaServer dan diperbarui dengan [`geoipupdate`](https://dev.maxmind.com/geoip/updating-databases) dua kali seminggu. Aplikasi memuat ulang file saat berubah, dan tetap menyimpan event tanpa negara kalau file belum ada.

Pemasangan di server JagaServer, setelah punya akun MaxMind gratis dan license key:

```ini
# /etc/GeoIP.conf (root:root 0600, jangan masuk git)
AccountID <ACCOUNT_ID>
LicenseKey <LICENSE_KEY>
EditionIDs GeoLite2-Country GeoLite2-ASN
DatabaseDirectory /usr/share/GeoIP
```

Folder lain bisa dipakai lewat `GEOLITE_PATH` di `.env` aplikasi.

`src/geoip.rs` yang ada memanggil `ip-api.com` lewat HTTP. Modul itu **tidak** dipakai untuk fitur ini, sesuai larangan API eksternal per request.

## 6. Rule quick-filter (dipakai di Fase B)

Semua rule tidak membedakan huruf besar dan kecil.

| Preset | Rule |
|---|---|
| `login_attempts` | Method `POST` **dan** path diawali `/login`, `/signin`, `/auth/login`, `/admin/login`, `/user/login`, `/administrator`, atau sama dengan `/wp-login.php` atau `/xmlrpc.php` |
| `harmful_content` | Path mengandung `/.git`, `/.env`, `/.aws`, `/.ssh`, `/wp-config`, `/phpmyadmin`, `/vendor/phpunit`, `/cgi-bin/`, `/etc/passwd`, `../`, `%2e%2e`; atau berakhiran `.sql`, `.bak`; atau sama dengan `/xmlrpc.php` |
| `logged_only` | `verdict = 'logged'` |
| `high_score` | **Tidak dibuat** sampai ada spek skornya |

- `login_attempts` hanya menghitung `POST`, karena `GET /login` umumnya hanya membuka halaman.
- Serangan di query string, misalnya SQL injection `?id=1' OR 1=1`, tidak terdeteksi, karena query string sengaja dibuang demi privasi.
- `harmful_content` berarti pola path mencurigakan, bukan bukti serangan berhasil.

## 7. API (Fase B)

Semua endpoint memakai sesi login dan `ServerPolicy::view`. Route-nya ada di `src/routes/web.rs`, bukan `api.rs`, karena grup `api` tidak membaca sesi. `range`: `1h`, `6h`, `24h` (default), `48h`.

| Endpoint | Isi |
|---|---|
| `GET /api/servers/{id}/traffic?range=&opened_at=&attacks_only=` | `requests_in_range`, `since_opened`, `by_continent`, `by_country`, dan 50 request terbaru dengan IP tersamar |
| `GET /api/servers/{id}/attacks-summary?range=&by=ip\|network\|country\|site\|page\|rule` | 20 teratas beserta jumlah dan persentase |
| `GET /api/servers/{id}/events?range=&filter[path\|ip\|country\|verdict\|preset]=&group=&page=&per_page=` | Event per `ip+path+verdict`, total, dan histogram per jam |
| `GET /api/servers/{id}/events/export?...` | CSV per request (tidak digabung) dengan filter yang sama, maksimal 50.000 baris |

- `requests_in_range` dan `since_opened` dihitung dari `domain_log_summaries`, jadi tidak terpotong batas 200 baris. `sampled_requests` adalah jumlah baris mentah yang menjadi dasar angka per benua dan negara.
- `since_opened` membutuhkan `opened_at` (waktu halaman dibuka, RFC 3339). Tanpa itu nilainya 0.
- "Attack" berarti `verdict = checked` atau path yang cocok dengan `harmful_content`. Untuk `by=rule`, sisanya masuk `login_attempts` atau `refused_by_status`.
- `filter[path]` mencari sebagian teks, sedangkan `filter[ip]` harus persis. Verdict atau preset yang tidak dikenal ditolak dengan 422, supaya filter yang salah ketik tidak menampilkan semua data.
- Endpoint `events` dan CSV memuat IP lengkap untuk investigasi, dan bisa dibuka oleh siapa pun yang boleh melihat server tersebut.

## 8. Halaman Traffic (Fase C)

Route: `GET /servers/{server}/traffic`, dibuka dari tombol "Traffic" di halaman detail server.

- Globe memakai `three` dan `@react-three/fiber`, dan baru diunduh saat mode 3D dibuka. `drei` tidak dipasang karena `OrbitControls` bawaan `three` sudah cukup. Tanpa WebGL, halaman otomatis memakai peta 2D.
- Titik samar menandai semua negara dalam rentang. Cincin berdenyut hanya muncul untuk negara yang punya request baru sejak polling sebelumnya (12 detik).
- Data peta berasal dari Natural Earth (domain publik) dan disimpan di `resources/js/data/`.

## 9. Halaman Attacks dan Events (Fase D)

| Route | Isi |
|---|---|
| `GET /servers/{server}/attacks` | Kartu "Top" (IP, network, negara, situs, halaman, rule) dan live events |
| `GET /servers/{server}/events` | Filter, grafik per jam, event tergabung, tampilan tersimpan, CSV, dan tab "Manual check" |
| `POST` dan `DELETE /servers/{server}/event-checks` | Menandai event dan mengeluarkannya dari "Manual check" |
| `POST` dan `DELETE /event-views` | Menyimpan dan menghapus tampilan filter |

- "Manual check" berarti event (`ip+path+verdict`) yang ditandai orang untuk diperiksa. Daftarnya dipakai bersama per server. Menandai membutuhkan izin `alerts.acknowledge` dan akses ke server tersebut.
- Event yang ditandai disalin ke `event_checks`, termasuk IP lengkapnya. Salinan ini tidak ikut terhapus setelah 48 jam, dan hilang saat "Selesai" ditekan.
- Penandaan tidak dicatat di audit log, karena setiap catatan audit dikirim ke Telegram.
- Tampilan tersimpan milik masing-masing pengguna dan berlaku di semua server.
- `filter[domain]` dan `filter[asn]` ditambahkan supaya baris situs dan network di kartu "Top" bisa dibuka.
- Tombol "High score" tidak dibuat, karena aturannya belum ditentukan.

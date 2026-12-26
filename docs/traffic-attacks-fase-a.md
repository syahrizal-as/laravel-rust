# Traffic & Attacks Monitor: Fase A (untuk direview)

**Checkpoint 1** · 2026-12-26 · status: **menunggu persetujuan**. Belum ada yang di-deploy, dan `ops/logging/sentinel-web-domains` belum diubah.

Scope terkunci ke versi pasif: tidak ada WAF, tidak ada badge "Blocked", dan tidak ada halaman Summary/funnel.

## 1. Yang perlu diputuskan

| # | Keputusan | Usulan |
|---|---|---|
| 1 | Data mentah per request disimpan di PostgreSQL. Ini mengubah prinsip di `jagaserver-logging-3-fase.md` bagian 1 ("jangan simpan raw log di PostgreSQL JagaServer"). | Setuju sebagai pengecualian terbatas: maksimal 200 baris/host/siklus, retensi 48 jam, tanpa query string |
| 2 | Titik di globe butuh lat/long, sedangkan GeoLite2-Country dan ASN tidak memuatnya. | Pakai titik tengah negara. Alternatifnya GeoLite2-City (sekitar 50 MB) plus dua kolom koordinat |
| 3 | Rule quick-filter di bagian 6. | Setujui atau koreksi daftarnya |

## 2. Yang harus dicek di host sebelum implementasi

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

**Retensi:** command `requests:prune` tiap jam, menghapus `received_at` yang lebih tua dari 48 jam. Dibuat bersama implementasi Fase A. `received_at` dipakai supaya jam host yang salah tidak membuat baris tersimpan selamanya.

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
- **Path:** query string dibuang, maksimal 255 karakter. Segmen 32 karakter atau lebih yang mirip token (misalnya link reset password) diganti `[redacted]`.
- **User agent:** maksimal 200 karakter.
- **Waktu:** `$time_local` nginx/Apache atau `ts` Caddy, dikirim sebagai detik Unix.
- **Baris rusak:** dilewati dan tidak menggagalkan ringkasan domain.
- **Tanpa state:** kalau helper jatuh ke mode `tail_lines`, `recent_requests` tidak dikirim, supaya baris yang sama tidak masuk berulang.

### 4.3 Hasil prototipe

Prototipe sekali pakai dijalankan terhadap log sintetis, tidak masuk ke repo.

| Skenario | Output lama | Output baru | Waktu lama | Waktu baru | Baris terkirim |
|---|---|---|---|---|---|
| 10 domain, 30 request | 2,3 KB | 47,2 KB | 0,02 s | 0,03 s | 200 |
| 50 domain, 2.000 request | 10,6 KB | 57,1 KB | 0,11 s | 0,21 s | 200 |
| 50 domain, path dan user agent penuh karakter non-ASCII | 10,5 KB | 74,0 KB | 0,16 s | 0,44 s | 29 |

Batas waktu helper adalah 5 detik. Menjalankan helper kedua kali tidak mengirim baris yang sama lagi.

### 4.4 Sisi aplikasi

- Validasi ulang di Rust: IP harus valid, method masuk allowlist, status 100–599, dan `ts` antara 24 jam lalu sampai 5 menit ke depan. Teks lewat `sanitize_probe_text`. Data dari host tidak dipercaya begitu saja.
- **Jangan simpan `recent_requests` di `probe_results.metrics`.** Kolom itu disimpan 30 hari, jadi IP pengunjung akan bertahan jauh melewati retensi 48 jam dan halaman server ikut membesar. Baris dipisahkan dari snapshot sebelum `ProbeResult` dibuat.
- Simpan per batch dalam satu insert.
- `verdict`: status 403 dan 429 menjadi `checked`, selain itu `logged`. Status saja tidak membedakan penolakan oleh aplikasi dan oleh rule `deny` nginx, jadi keduanya terhitung `checked`.

### 4.5 Batasan yang harus terlihat di UI

- Data mentah adalah **sampel** ketika satu host menerima lebih dari 200 request per 5 menit. Angka "Requests in range" harus dari `domain_log_summaries`. Angka per benua, IP, dan ASN berasal dari sampel.
- Data baru datang tiap 5 menit. Polling 10–15 detik hanya memuat ulang data yang sama di antara siklus, jadi label "live" perlu menampilkan waktu data terakhir.

### 4.6 Rollout

1. Unit test helper dengan fixture nginx, Apache, dan Caddy, lalu code review.
2. Deploy aplikasi dulu, baru helper.
3. Satu host percobaan selama 24 jam: pantau durasi probe, ukuran snapshot, dan `parse_errors`.
4. SHA yang sama ke semua host. Rollback cukup mengembalikan file helper lama, karena format `web-offsets.json` tidak berubah.

## 5. GeoIP

**Library:** crate [`maxminddb`](https://docs.rs/crate/maxminddb/0.30.0) (lisensi ISC, versi 0.34.1 di crates.io saat ini). Crate ini terkompilasi dengan Rust 1.100 dan membaca file MMDB langsung, tanpa API eksternal.

| Database | Ukuran | Dipakai |
|---|---|---|
| GeoLite2-Country | sekitar 9 MB | Ya |
| GeoLite2-ASN | sekitar 12 MB | Ya |
| GeoLite2-City | sekitar 50 MB | Hanya kalau keputusan 2 memilih koordinat kota |

- Angka Country dan ASN berasal dari kemasan ulang di npm (Juni 2026), jadi file resmi MaxMind bisa sedikit berbeda.
- Memuat Country dan ASN memakai sekitar 21 MB RAM. Lookup 200 IP ke kedua database selesai di bawah 1 ms.
- IP privat dan IP yang tidak ada di database disimpan dengan `country_code` null, lalu ditampilkan sebagai "Tidak diketahui".
- Benua diturunkan dari `country_code` lewat tabel statis, tanpa kolom baru.

**Jangan di-bundle ke git atau binary.** [EULA GeoLite](https://www.maxmind.com/en/geolite/eula) membatasi penyebaran ulang, mewajibkan versi lama dihapus dalam 30 hari setelah rilis baru, dan mewajibkan atribusi MaxMind di produk. File diletakkan di server JagaServer dan diperbarui dengan [`geoipupdate`](https://dev.maxmind.com/geoip/updating-databases) dua kali seminggu. Aplikasi memuat ulang file saat berubah, dan tetap menyimpan event tanpa negara kalau file belum ada.

Perlu dari pemilik: akun MaxMind gratis dan license key, disimpan di `/etc/GeoIP.conf` di server, bukan di git.

`src/geoip.rs` yang ada memanggil `ip-api.com` lewat HTTP. Modul itu **tidak** dipakai untuk fitur ini, sesuai larangan API eksternal per request.

## 6. Usulan rule quick-filter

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

## 7. Catatan untuk fase berikutnya

- **Fase B:** route `/api/*` saat ini tidak memakai autentikasi sesi. Endpoint baru harus berada di balik `Authenticate` dan `ServerPolicy`, supaya IP pengunjung tidak terbuka untuk umum.
- **Fase D:** arti "Manual check" di JagaServer masih perlu ditentukan.

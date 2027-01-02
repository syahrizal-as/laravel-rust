# Pindah File ke Google Drive (`sentinel-transfer`)

Helper untuk menjalankan `rclone move` dari server yang dipantau ke Google Drive melalui `sentinel-gateway`. Transfer hanya menyebut id. Folder dan remote berasal dari allowlist milik root di server, atau ditambahkan owner dari halaman web dalam batas `source_roots`.

> `rclone move` **menghapus file di server** setelah file berhasil terkirim. Pastikan aplikasi tidak lagi membaca file itu dari disk.

## Alur
1. **Dry-Run** langsung berjalan dan tidak mengubah file.
2. **Start Move** hanya diterima jika ada Dry-Run sukses dengan pilihan yang sama dalam 24 jam terakhir, lalu menunggu approval owner (Telegram atau Access Control, 15 menit).
3. **Stop** mengirim SIGTERM ke rclone. File yang belum selesai terkirim tetap ada di server.

## Limit (Batch File Tertua)
`start ... <dry-run|move> <limit>` memindah paling banyak `limit` file (1–999999). Kalau limit tidak diisi, perintahnya sama persis seperti sebelumnya: semua file yang cocok filter dipindah.

1. Daftar dari `rclone lsjson` (dengan filter tanggal atau daftar file yang sama) diurutkan menurut ModTime, dari yang tertua. ModTime dibaca sampai nanodetik. Kalau ModTime-nya sama, urutannya menurut path.
2. Hanya `limit` file pertama yang masuk snapshot `--files-from-raw` dan dicatat di log per file. File yang tidak bisa dipindah (`skipped`) tidak dihitung ke limit.
3. `rclone move` tetap hanya memakai `--files-from-raw`, tanpa `--max-age`/`--min-age`.

Karena file yang sudah pindah terhapus dari sumber, run berikutnya dengan limit yang sama mengambil batch tertua berikutnya. Start Move butuh Dry-Run sukses dengan limit yang sama. Limit butuh helper dan `sentinel-gateway` versi baru. Tanpa limit, helper lama tetap menerima perintahnya.

## Cek Ukuran (Preview)
`transfer preview <source> <from|-> <to|-> [limit]` menghitung file yang akan kena filter, tanpa memindah atau menyalin apa pun:

```json
{"ok": true, "file_count": 5, "total_size_bytes": 1048576, "oldest_modtime": "2024-09-23T10:00:00+07:00", "newest_modtime": "2024-11-14T08:30:00+07:00"}
```

- Daftar filenya dibuat dengan kode yang sama dengan `start` (`rclone lsjson`, filter tanggal, dan limit file tertua), sebagai user `run_as`, jadi angkanya sama dengan Dry-Run selama isi folder tidak berubah.
- Kalau tidak ada file yang cocok, `file_count` dan `total_size_bytes` bernilai 0 dan kedua modtime `null`.
- File yang tidak bisa dipindah (nama berisi karakter kontrol) tidak dihitung.
- Daftar File (`--files-from`) belum didukung.
- Preview bukan run: tidak masuk Riwayat, tidak butuh approval, dan bisa jalan saat transfer lain berlangsung.

Perintah ini butuh helper dan `sentinel-gateway` versi baru (jalankan ulang `install-target.sh`).

## Izin Hapus di Folder Sumber
`rclone move` menghapus setiap file sumber setelah tersalin. Untuk itu user `run_as` (misalnya `www-data`) butuh izin **tulis di folder yang berisi file itu**, bukan cuma izin baca file-nya. Folder milik `root:root` dengan mode 755 membuat semua file tersalin ke Drive, tetapi run tetap `failed` karena setiap penghapusan ditolak.

`transfer check-permissions <source>` mengecek hal ini dengan user dan penurunan hak yang sama seperti saat move. Caranya: helper membuat lalu menghapus file kecil `.jaga-write-check-*` di folder sumber, lalu memeriksa setiap subfolder yang berisi file (maksimal sekitar 12 detik). Hasilnya `writable`, `run_as`, `path`, dan bila gagal juga `blocked_path`, `owner`, `group`, `mode`, `fix` (perintah `chown -R` yang perlu dijalankan admin), serta `reason`. Jika user `run_as` tidak ada, helper mengembalikan error `run_as user does not exist: <nama>`.

- Halaman Transfers menjalankan cek ini untuk folder yang dipilih (hasilnya disimpan 30 detik). Selama folder belum bisa ditulis, halaman menampilkan peringatan berisi perintah `chown`, dan Start Move dinonaktifkan. Dry-Run tetap bisa.
- Permintaan Start Move dicek ulang tanpa cache, dan `start ... move` di helper mengecek sekali lagi sebelum mulai. Dengan begitu approval yang datang belakangan pun tidak menjalankan move yang pasti gagal menghapus.

Perintah ini butuh helper dan `sentinel-gateway` versi baru (jalankan ulang `install-target.sh`). Tanpa itu, halaman menampilkan "Izin folder sumber belum bisa dicek", dan Start Move tetap ditolak di sisi server karena cek tidak bisa dijalankan.

Hanya satu transfer yang bisa berjalan per server. Transfer tetap berjalan walau koneksi SSH atau halaman ditutup.

## Log per File
1. Saat `start`, helper menjalankan `rclone lsjson -R --files-only` dengan filter yang sama (rentang tanggal atau daftar file) dan mengembalikan daftarnya (`path` relatif terhadap folder sumber, `size`, `modtime`). JagaServer mencatat setiap file di tabel `transfer_files` dengan status `pending`.
2. `rclone move` dijalankan dengan daftar itu sebagai `--files-from-raw`, tanpa flag tanggal. File yang dipindah persis yang dicatat; file yang masuk di tengah jalan menunggu run berikutnya.
3. Move berjalan dengan `--use-json-log -v`. Supervisor membaca log JSON rclone, menulis versi yang mudah dibaca ke `<run-id>.log`, dan mencatat per file di `<run-id>.events.jsonl`:
   - `sent` saat rclone menghapus file dari sumber (`Deleted`, setelah `Copied (new)` atau `Copied (replaced existing)`, atau tanpa copy bila tujuan sudah punya salinan yang identik), atau memindahkannya server-side (`Moved (server-side)`).
   - `failed` untuk baris `level: error` yang menyebut file itu, dengan pesan error-nya. Retry yang kemudian sukses menimpa status ini.
4. JagaServer mengambil laporan itu lewat `transfer files <run-id> <offset>` (2000 per halaman) setiap kali status transfer disinkronkan. File yang masih `pending` saat run selesai atau dihentikan ditandai `failed` ("tidak terkirim"). Baris Dry-Run tidak pernah ditandai `sent`; saat Dry-Run selesai, barisnya menjadi `skipped`.
5. Nama file yang mengandung karakter kontrol (misalnya baris baru) tidak bisa dimasukkan ke `--files-from-raw`, jadi dicatat `skipped` dan tidak dipindah.

Perintah `transfer files` butuh `sentinel-gateway` versi baru. Jalankan ulang `install-target.sh` di host untuk memperbarui helper dan gateway sekaligus. Host dengan helper lama tetap bisa memindah file, tetapi tanpa log per file.

## Instalasi di Host Target
1. Pasang rclone dan helper. `--allow-root` adalah folder induk yang isinya boleh dipilih owner dari halaman web, dan `--run-as` adalah user non-root pemilik filenya:
   ```bash
   sudo apt install -y git rclone
   git clone --depth 1 https://github.com/syahrizal-as/laravel-rust /tmp/jagaserver-setup
   sudo bash /tmp/jagaserver-setup/ops/transfer/install-target.sh --allow-root /var/www/html --run-as www-data
   ```
   Installer juga memperbarui `sentinel-gateway` yang sudah terpasang dan menyimpan cadangannya. Jalankan lagi dengan `--allow-root` lain untuk menambah folder induk.
2. Di halaman Pindah ke GDrive, owner menambahkan folder sumber dan akun Google Drive, lalu menekan **Validasi**. Cara membuat Client ID dan token ada di panduan pada halaman itu.
3. Verifikasi dari worker JagaServer bila perlu:
   ```bash
   ssh -i <key> sentinel_ro@<host> "transfer list"
   ssh -i <key> sentinel_ro@<host> "transfer remote-check <remote>"
   ssh -i <key> sentinel_ro@<host> "transfer check-permissions <source>"
   ```

### Pengaturan lewat file
`/etc/jagaserver/transfer-allowlist.json` (`0600`) tetap bisa diisi langsung, dan entri di sini tidak bisa diubah dari web. Contohnya ada di `transfer-allowlist.example.json`.
- `source_roots`: `path` dan `run_as` untuk folder induk.
- `sources`: `id`, `path`, `run_as`, dan `remotes` yang diizinkan (kosong berarti semua).
- `remotes`: `id` dan `target`, misalnya `gdrive_panen:arsip/2025`, untuk remote yang sudah ada di `rclone.conf` milik `run_as`.
- `file_lists` (opsional): file teks untuk `--files-from`. Isinya path relatif terhadap folder sumber, satu per baris.
- `rclone_config` (opsional): lokasi `rclone.conf` jika bukan di home `run_as`.

### Lebih dari satu akun Google Drive
Satu server boleh punya beberapa akun, masing-masing dengan nama remote sendiri. Helper sudah menyimpannya sebagai daftar, jadi fitur ini tidak butuh helper atau gateway versi baru.
- Nama remote unik per server (huruf besar/kecil dianggap sama) dan tidak bisa diganti. **Tambah Akun** menolak nama yang sudah ada, dan **Ubah** hanya mengganti folder atau kredensial akun itu.
- Kalau ada lebih dari satu akun, tujuan harus dipilih sendiri saat membuat transfer. Dengan satu akun, akun itu langsung terpilih seperti sebelumnya.
- Hasil **Validasi** terakhir disimpan di cache JagaServer tanpa kredensial: 30 hari kalau berhasil, 24 jam kalau ditolak Google. Akun yang gagal tidak bisa dipilih di halaman. Akun yang belum pernah divalidasi tetap bisa dipilih.

### Penyimpanan kredensial
Client Secret dan token dari halaman web dikirim lewat stdin SSH dan disimpan di `/var/lib/jagaserver/transfer/managed.json` (`0600`, root). Keduanya tidak disimpan di database JagaServer. Selama rclone berjalan, salinannya ada di folder `0700` milik `run_as` di `/run`, lalu dihapus. Artinya proses lain milik user itu bisa membacanya selama transfer berjalan.

Di sisi JagaServer, jalankan `migrate` dan `sentinel:seed-rbac` (menambah permission `transfers.run` untuk owner dan operator).

## Catatan Filter
- Tanggal memakai **modtime** (`--max-age`/`--min-age`): tanggal terakhir isi file diubah, bukan tanggal file dibuat. Zona waktunya mengikuti server, dan kedua ujung rentang ikut terpilih.
- Rclone menolak `--files-from` digabung dengan filter lain, jadi pilih salah satu.

## Log
Setiap run punya log sendiri di `/var/lib/jagaserver/transfer/<run-id>.log`, ditambah laporan per file di `<run-id>.events.jsonl`. Keduanya tidak dihapus otomatis karena menjadi catatan file apa saja yang sudah dipindah.

## Pengujian
```bash
bash ops/transfer/tests/test-transfer.sh
```
Memakai rclone asli dengan remote lokal di folder sementara. Skrip ini memakai `touch -d`, `sed -i`, dan `stat -c` versi GNU (Linux).

## Rollback
```bash
sudo bash ops/transfer/rollback-target.sh
```

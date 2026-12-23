# Pindah File ke Google Drive (`sentinel-transfer`)

Helper untuk menjalankan `rclone move` dari server yang dipantau ke Google Drive melalui `sentinel-gateway`. Transfer hanya menyebut id. Folder dan remote berasal dari allowlist milik root di server, atau ditambahkan owner dari halaman web dalam batas `source_roots`.

> `rclone move` **menghapus file di server** setelah file berhasil terkirim. Pastikan aplikasi tidak lagi membaca file itu dari disk.

## Alur
1. **Dry-Run** langsung berjalan dan tidak mengubah file.
2. **Start Move** hanya diterima jika ada Dry-Run sukses dengan pilihan yang sama dalam 24 jam terakhir, lalu menunggu approval owner (Telegram atau Access Control, 15 menit).
3. **Stop** mengirim SIGTERM ke rclone. File yang belum selesai terkirim tetap ada di server.

Hanya satu transfer yang bisa berjalan per server. Transfer tetap berjalan walau koneksi SSH atau halaman ditutup.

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
   ```

### Pengaturan lewat file
`/etc/jagaserver/transfer-allowlist.json` (`0600`) tetap bisa diisi langsung, dan entri di sini tidak bisa diubah dari web. Contohnya ada di `transfer-allowlist.example.json`.
- `source_roots`: `path` dan `run_as` untuk folder induk.
- `sources`: `id`, `path`, `run_as`, dan `remotes` yang diizinkan (kosong berarti semua).
- `remotes`: `id` dan `target`, misalnya `gdrive_panen:arsip/2025`, untuk remote yang sudah ada di `rclone.conf` milik `run_as`.
- `file_lists` (opsional): file teks untuk `--files-from`. Isinya path relatif terhadap folder sumber, satu per baris.
- `rclone_config` (opsional): lokasi `rclone.conf` jika bukan di home `run_as`.

### Penyimpanan kredensial
Client Secret dan token dari halaman web dikirim lewat stdin SSH dan disimpan di `/var/lib/jagaserver/transfer/managed.json` (`0600`, root). Keduanya tidak disimpan di database JagaServer. Selama rclone berjalan, salinannya ada di folder `0700` milik `run_as` di `/run`, lalu dihapus. Artinya proses lain milik user itu bisa membacanya selama transfer berjalan.

Di sisi JagaServer, jalankan `migrate` dan `sentinel:seed-rbac` (menambah permission `transfers.run` untuk owner dan operator).

## Catatan Filter
- Tanggal memakai waktu modifikasi file menurut zona waktu server; kedua ujung rentang ikut terpilih.
- Rclone menolak `--files-from` digabung dengan filter lain, jadi pilih salah satu.

## Log
Setiap run punya log sendiri di `/var/lib/jagaserver/transfer/<run-id>.log`. Log tidak dihapus otomatis karena menjadi catatan file apa saja yang sudah dipindah.

## Pengujian
```bash
bash ops/transfer/tests/test-transfer.sh
```
Memakai rclone asli dengan remote lokal di folder sementara.

## Rollback
```bash
sudo bash ops/transfer/rollback-target.sh
```

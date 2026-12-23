# Pindah File ke Google Drive (`sentinel-transfer`)

Helper untuk menjalankan `rclone move` dari server yang dipantau ke Google Drive melalui `sentinel-gateway`. JagaServer hanya mengirim id; path folder, remote, dan flag rclone diambil dari allowlist milik root di server.

> `rclone move` **menghapus file di server** setelah file berhasil terkirim. Pastikan aplikasi tidak lagi membaca file itu dari disk.

## Alur
1. **Dry-Run** langsung berjalan dan tidak mengubah file.
2. **Start Move** hanya diterima jika ada Dry-Run sukses dengan pilihan yang sama dalam 24 jam terakhir, lalu menunggu approval owner (Telegram atau Access Control, 15 menit).
3. **Stop** mengirim SIGTERM ke rclone. File yang belum selesai terkirim tetap ada di server.

Hanya satu transfer yang bisa berjalan per server. Transfer tetap berjalan walau koneksi SSH atau halaman ditutup.

## Instalasi di Host Target
1. Pasang `rclone` (dan `python3`), lalu buat remote Google Drive sebagai user pemilik file:
   ```bash
   sudo -u <user> -H rclone config
   ```
2. Perbarui gateway dan pasang helper:
   ```bash
   sudo install -o root -g root -m 0755 ops/access/sentinel-gateway /usr/local/sbin/sentinel-gateway
   sudo bash ops/transfer/install-target.sh
   ```
3. Sesuaikan `/etc/jagaserver/transfer-allowlist.json` (`0600`):
   - `sources`: `id`, `path`, `run_as` (user yang boleh membaca dan menghapus file di folder itu), dan `remotes` yang diizinkan (kosong berarti semua).
   - `remotes`: `id` dan `target`, misalnya `gdrive_panen:` atau `gdrive_panen:arsip/2025`.
   - `file_lists` (opsional): file teks untuk `--files-from`. Isinya path relatif terhadap folder sumber, satu per baris.
   - `rclone_config` (opsional): lokasi `rclone.conf` jika bukan di home `run_as`. User itu harus bisa membaca dan menulisnya, karena rclone memperbarui token di sana.
4. Verifikasi dari worker JagaServer:
   ```bash
   ssh -i <key> sentinel_ro@<host> "transfer list"
   ssh -i <key> sentinel_ro@<host> "transfer status"
   ```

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

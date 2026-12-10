# JagaServer Ops Git Terbatas (`sentinel-ops`)

Helper untuk menjalankan perintah Git terbatas (`status`, `log`, `pull --ff-only`) per folder aplikasi terdaftar melalui `sentinel-gateway` tanpa shell/PTY.

## Instalasi di Host Target
1. Pastikan `ops/access/sentinel-gateway` terbaru sudah terpasang di `/usr/local/sbin/sentinel-gateway`.
2. Jalankan installer `ops/ops/`:
   ```bash
   sudo bash ops/ops/install-target.sh
   ```
3. Sesuaikan `/etc/jagaserver/ops-allowlist.json` (`0600`) untuk daftar `apps` (`id`, `path`, `service_user`, `git.branch`).
4. Pasang deploy key **read-only** di `/etc/jagaserver/git/deploy-key` (atau `deploy-key-<app-id>`, `0600`, milik `service_user`).
5. Verifikasi via SSH dari worker JagaServer:
   ```bash
   ssh -i <key> sentinel_ro@<host> "ops list"
   ssh -i <key> sentinel_ro@<host> "ops run <app-id> status"
   ```

## Rollback
```bash
sudo bash ops/ops/rollback-target.sh
```

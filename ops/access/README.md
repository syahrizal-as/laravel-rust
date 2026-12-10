# JagaServer Access Control (Fase 1 + 2) — Ops & Rollout

## Instalasi di Host Target
1. Salin `ops/access/` ke host target dan jalankan sebagai root:
   ```bash
   sudo bash ops/access/install-target.sh
   ```
2. Verifikasi:
   ```bash
   sudo -u sentinel_ro sudo -n /usr/local/sbin/sentinel-access list
   ```

## Konfigurasi Telegram Owner Allowlist (Fase 2)
Set `telegram_owner_ids` di `system_settings` (daftar Telegram user ID yang boleh menekan tombol Approve/Reject, dipisahkan koma):
```sql
INSERT INTO system_settings (setting_key, setting_value, created_at, updated_at)
VALUES ('telegram_owner_ids', '123456789', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = CURRENT_TIMESTAMP;
```
Jalankan worker polling Telegram:
```bash
mon-app access:telegram-poll
```

## Rollback
```bash
sudo bash ops/access/rollback-target.sh
```

## Ops Git Terbatas (`sentinel-ops`)
`sentinel-gateway` juga meneruskan perintah terbatas `ops list` dan `ops run <app-id> <op-id>` ke `/usr/local/sbin/sentinel-ops`. Lihat `ops/ops/README.md` untuk instalasi allowlist dan deploy key read-only di host target.

## Catatan Rollout
- [ ] Host uji: Asabisa (`149.41.192.3`) — belum dipasang (menunggu review PR)
- [ ] 4 host lain — menunggu hasil uji Asabisa

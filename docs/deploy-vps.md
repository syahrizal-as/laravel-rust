# Panduan Deploy JagaServer (`mon-app`) ke Server VPS

Panduan lengkap langkah demi langkah untuk membangun (*build*) dan men-deploy **JagaServer** (Rust binary + aset Vite/React + PostgreSQL) ke server VPS Linux (Ubuntu/Debian).

---

## 1. Prasyarat di VPS Target

Pastikan di VPS sudah terpasang:
- **PostgreSQL** (14+)
- **Nginx** atau **Caddy** (untuk reverse proxy HTTPS)
- **OpenSSH Client** (`ssh`, `ssh-keyscan`) agar worker bisa menjalankan probe SSH ke server target
- *(Opsional jika build langsung di VPS)*: **Rust** (`rust-version = 1.99`) dan **Node.js** (`>= 22.18`)

> **Tips:** Jika build dilakukan di mesin lokal/CI dengan OS/arsitektur yang sama (misal Ubuntu x86_64), Anda cukup upload binary hasil `cargo build --release` dan folder `public/build` ke VPS tanpa perlu install Rust/Node di VPS.

---

## 2. Build Produksi

Jalankan perintah berikut di direktori proyek `mon-app`:

```bash
# 1. Install dependency & build aset frontend (Vite)
npm install
npm run build

# 2. Build binary release Rust
cargo build --release
```

Hasil build utama yang dibutuhkan di VPS:
- Binary: `target/release/mon-app`
- Aset frontend: `public/`
- *(Jika menggunakan SSR)*: jalankan `npm run build:ssr` dan sertakan `bootstrap/ssr/`

---

## 3. Siapkan Direktori & Database di VPS

Login ke VPS via SSH, lalu buat direktori aplikasi dan user non-root (misal `jagaserver`):

```bash
sudo useradd --system --create-home --shell /bin/bash jagaserver
sudo mkdir -p /opt/jagaserver
sudo chown -R jagaserver:jagaserver /opt/jagaserver
```

Buat database PostgreSQL untuk JagaServer:

```bash
sudo -u postgres psql -c "CREATE USER jagaserver WITH PASSWORD 'GANTI_PASSWORD_KUAT';"
sudo -u postgres psql -c "CREATE DATABASE jagaserver OWNER jagaserver;"
```

---

## 4. Upload File ke VPS

Dari mesin lokal (atau CI), upload binary dan aset yang dibutuhkan ke `/opt/jagaserver`:

```bash
rsync -avz --progress \
  target/release/mon-app \
  public \
  .env.example \
  ubuntu@IP_VPS_ANDA:/opt/jagaserver/
```

Lalu di VPS, pastikan permission binary bisa dieksekusi:

```bash
sudo chown -R jagaserver:jagaserver /opt/jagaserver
sudo chmod +x /opt/jagaserver/mon-app
```

---

## 5. Konfigurasi `.env` Produksi

Salin `.env.example` menjadi `.env` di `/opt/jagaserver/.env`:

```bash
sudo -u jagaserver cp /opt/jagaserver/.env.example /opt/jagaserver/.env
sudo -u jagaserver nano /opt/jagaserver/.env
```

Pastikan variabel berikut terisi dengan benar:

```env
APP_NAME="JagaServer"
APP_ENV=production
APP_DEBUG=false
APP_URL=https://monitor.domainanda.com
APP_KEY=ISI_DENGAN_32_BYTE_RANDOM_KEY

DATABASE_URL=postgres://jagaserver:GANTI_PASSWORD_KUAT@127.0.0.1/jagaserver

# Opsional: notifikasi Telegram
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

> Amankan file `.env`:
> ```bash
> sudo chmod 600 /opt/jagaserver/.env
> ```

---

## 6. Migrasi & Seeder Database Awal

Jalankan migrasi dan seeder sebagai user `jagaserver`:

```bash
cd /opt/jagaserver
sudo -u jagaserver ./mon-app migrate --force
sudo -u jagaserver ./mon-app sentinel:seed-checks
sudo -u jagaserver ./mon-app sentinel:seed-rbac
```

Buat akun admin utama (dan ganti/nonaktifkan akun seeder default jika perlu):

```bash
sudo -u jagaserver ./mon-app sentinel:create-user "Admin Utama" "admin@domainanda.com" "PasswordKuat123!" "owner"
```

---

## 7. Siapkan SSH Key & `known_hosts` untuk Probe Server

Karena worker SSH berjalan sebagai user `jagaserver` dengan `StrictHostKeyChecking=yes`, siapkan keypair dan `known_hosts` di `/home/jagaserver/.ssh`:

```bash
sudo -u jagaserver mkdir -p /home/jagaserver/.ssh
sudo chmod 700 /home/jagaserver/.ssh

# Generate key khusus mesin JagaServer (tanpa passphrase)
sudo -u jagaserver ssh-keygen -t ed25519 -N "" -C "jagaserver-worker" -f /home/jagaserver/.ssh/id_ed25519_jagaserver

# Daftarkan host key tiap server target (SSH_PORT = port di form server, default 22)
sudo -u jagaserver ssh-keyscan -p SSH_PORT -H IP_SERVER_TARGET >> /home/jagaserver/.ssh/known_hosts
sudo chmod 600 /home/jagaserver/.ssh/known_hosts
```

Salin isi `/home/jagaserver/.ssh/id_ed25519_jagaserver.pub` ke `/home/sentinel_ro/.ssh/authorized_keys` di setiap server target, lalu di UI **JagaServer** isi `Secret Reference` dengan:
`file:///home/jagaserver/.ssh/id_ed25519_jagaserver`

---

## 8. Setup `systemd` (Web Server & Queue Worker)

### A. Web Server (`/etc/systemd/system/jagaserver.service`)

```ini
[Unit]
Description=JagaServer Web Application
After=network.target postgresql.service

[Service]
Type=simple
User=jagaserver
Group=jagaserver
WorkingDirectory=/opt/jagaserver
ExecStart=/opt/jagaserver/mon-app
Restart=always
RestartSec=3
Environment=RUST_LOG=info

[Install]
WantedBy=multi-user.target
```

### B. Queue Worker (`/etc/systemd/system/jagaserver-queue.service`)

```ini
[Unit]
Description=JagaServer Queue Worker
After=network.target postgresql.service jagaserver.service

[Service]
Type=simple
User=jagaserver
Group=jagaserver
WorkingDirectory=/opt/jagaserver
ExecStart=/opt/jagaserver/mon-app queue:work
Restart=always
RestartSec=3
Environment=RUST_LOG=info

[Install]
WantedBy=multi-user.target
```

Aktifkan dan jalankan kedua service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now jagaserver jagaserver-queue
sudo systemctl status jagaserver jagaserver-queue
```

### C. Scheduler (Pilih Salah Satu: `systemd` `schedule:work` atau Cron)

**Opsi 1 — Service `systemd` (`/etc/systemd/system/jagaserver-scheduler.service`):**

```ini
[Unit]
Description=JagaServer Scheduler
After=network.target postgresql.service jagaserver.service

[Service]
Type=simple
User=jagaserver
Group=jagaserver
WorkingDirectory=/opt/jagaserver
ExecStart=/opt/jagaserver/mon-app schedule:work
Restart=always
RestartSec=3
Environment=RUST_LOG=info

[Install]
WantedBy=multi-user.target
```

Aktifkan dengan: `sudo systemctl enable --now jagaserver-scheduler`

**Opsi 2 — Crontab user `jagaserver` (`sudo crontab -u jagaserver -e`):**

```cron
*/5 * * * * cd /opt/jagaserver && ./mon-app monitor:dispatch >/dev/null 2>&1
0 2 * * * cd /opt/jagaserver && ./mon-app retention:prune >/dev/null 2>&1
```

---

## 9. Reverse Proxy HTTPS (Nginx atau Caddy)

### Opsi A — Caddy (`/etc/caddy/Caddyfile`)
Caddy otomatis mengurus sertifikat SSL Let's Encrypt:

```caddy
monitor.domainanda.com {
    reverse_proxy 127.0.0.1:8000

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "SAMEORIGIN"
        Referrer-Policy "strict-origin-when-cross-origin"
    }
}
```

Reload Caddy: `sudo systemctl reload caddy`

### Opsi B — Nginx (`/etc/nginx/sites-available/jagaserver`)

```nginx
server {
    listen 80;
    server_name monitor.domainanda.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name monitor.domainanda.com;

    # Isi ssl_certificate & ssl_certificate_key dari Certbot

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location ~ /\.(?!well-known) {
        deny all;
    }

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Aktifkan config & pasang SSL Certbot:
```bash
sudo ln -s /etc/nginx/sites-available/jagaserver /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d monitor.domainanda.com
```

---

## 10. Verifikasi & Update Berikutnya

1. **Cek health endpoints**:
   - `https://monitor.domainanda.com/health/live`
   - `https://monitor.domainanda.com/health/ready`
2. **Buka halaman utama** (`/`, `/security-posture`), login di `/login`, dan cek `/admin/security-scanner` serta `/access-control`.
3. **Untuk update versi baru di kemudian hari**:
   ```bash
   # Di mesin build
   npm run build && cargo build --release
   rsync -avz target/release/mon-app public ubuntu@IP_VPS_ANDA:/opt/jagaserver/

   # Di VPS (idempotent pada setiap deploy)
   cd /opt/jagaserver
   sudo -u jagaserver ./mon-app migrate --force
   sudo -u jagaserver ./mon-app sentinel:seed-checks
   sudo -u jagaserver ./mon-app sentinel:seed-rbac
   sudo systemctl restart jagaserver jagaserver-queue jagaserver-scheduler
   ```

# JagaServer Logging Fase 1 — Konfigurasi Vhost & Collector

## 1. Nginx (per host target)

1. Pasang format log global:
   ```bash
   sudo mkdir -p /var/log/nginx/jaga
   sudo install -o root -g root -m 0644 ops/logging/nginx-00-jaga-log.conf /etc/nginx/conf.d/00-jaga-log.conf
   ```
2. Di setiap `server {}` vhost domain (mis. `nadibursa.my.id`):
   ```nginx
   access_log /var/log/nginx/jaga/nadibursa.my.id.access.log jaga;
   error_log  /var/log/nginx/jaga/nadibursa.my.id.error.log warn;
   ```
3. Validasi & reload:
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

## 2. Caddy

Di Caddyfile site block:
```caddy
<DOMAIN> {
    log {
        output file /var/log/caddy/jaga/<DOMAIN>.log {
            roll_size 20mb
            roll_keep 5
        }
        format json
    }
}
```
Lalu `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`.

## 3. Collector (`sentinel-web-domains`)

Pasang helper di `/usr/local/sbin/sentinel-web-domains` (`root:root 0755`) dan panggil dari `sentinel-collector` untuk mengisi field `"web_domains"` pada JSON snapshot.

# Panduan Menambah Server Baru ke JagaServer

Panduan ini untuk pemula. Ikuti urutannya. Semua perintah di-copy ke terminal.

Yang dibutuhkan:
- IP server baru, misal `<NEW_SERVER_IP>`
- Port SSH, biasanya `22`
- Akun admin yang bisa `sudo` (misal `ubuntu`)
- Server JagaServer: `<JAGASERVER_IP>` (domain `<JAGASERVER_DOMAIN>`)

Istilah singkat:
- **sentinel_ro** — akun khusus di server baru, hanya boleh membaca status dan menjalankan helper terbatas.
- **collector** — program yang mengumpulkan data (RAM, disk, service, Fail2ban, domain).
- **gateway** — pintu SSH yang hanya menerima perintah `snapshot` dan `access ...`.
- **access** — helper untuk unban IP dan allow IP ke port 22/3306/3456.

---

## Langkah 1 — Pastikan bisa SSH dan sudo

Dari laptop:

```bash
ssh ubuntu@<NEW_SERVER_IP>
sudo -n true && echo "SUDO OK"
```

Kalau `SUDO OK` muncul, lanjut. Kalau tidak, akun itu belum punya sudo — pakai akun lain atau minta provider.

---

## Langkah 2 — Buat user `sentinel_ro`

Di server baru:

```bash
sudo adduser --disabled-password --gecos "Hermes Sentinel read-only collector" \
  --home /home/sentinel_ro sentinel_ro
sudo passwd -l sentinel_ro
id sentinel_ro
```

Yang diharapkan: `uid=... (sentinel_ro)` dan password terkunci (tidak bisa login pakai password).

---

## Langkah 3 — Ambil kunci publik worker

Kunci privat **tidak pernah** dikirim ke mana-mana. Yang dipasang hanya kunci publik.

Di server JagaServer (`<JAGASERVER_IP>`):

```bash
sudo cat /opt/jagaserver/.ssh/id_ed25519_jagaserver.pub
```

Copy satu baris `ssh-ed25519 AAAA... jagaserver-worker` itu.

---

## Langkah 4 — Pasang kunci di server baru

Di server baru, simpan dulu kuncinya di variabel supaya tidak salah tempel:

```bash
KEY='ssh-ed25519 AAAA...isi-pubkey... jagaserver-worker'
```

Lalu:

```bash
sudo -u sentinel_ro mkdir -p /home/sentinel_ro/.ssh
sudo -u sentinel_ro chmod 700 /home/sentinel_ro/.ssh

echo "restrict,command=\"/usr/local/sbin/sentinel-gateway\" $KEY" | \
  sudo tee /home/sentinel_ro/.ssh/authorized_keys

sudo chown sentinel_ro:sentinel_ro /home/sentinel_ro/.ssh/authorized_keys
sudo chmod 600 /home/sentinel_ro/.ssh/authorized_keys
```

Catatan: `restrict` mematikan port forwarding dan terminal interaktif; perintah yang dijalankan selalu `sentinel-gateway`.

---

## Langkah 5 — Ambil file helper dari server yang sudah jadi

Cara termudah: copy dari server referensi (`<REFERENCE_SERVER_IP>`), karena semua helper di sana sudah terbukti jalan. Gunakan akun yang biasa Anda pakai untuk login ke server referensi tersebut (misal `ubuntu`); kalau tidak bisa, copy dari server lain yang sudah terpasang JagaServer — isinya sama.

Di laptop:

```bash
mkdir -p ~/sentinel-files && cd ~/sentinel-files
scp ubuntu@<REFERENCE_SERVER_IP>:/usr/local/sbin/sentinel-collector \
    ubuntu@<REFERENCE_SERVER_IP>:/usr/local/sbin/sentinel-journal-ssh \
    ubuntu@<REFERENCE_SERVER_IP>:/usr/local/sbin/sentinel-read-conf \
    ubuntu@<REFERENCE_SERVER_IP>:/usr/local/sbin/sentinel-mysql-processlist \
    ubuntu@<REFERENCE_SERVER_IP>:/usr/local/sbin/sentinel-access \
    ubuntu@<REFERENCE_SERVER_IP>:/usr/local/sbin/sentinel-gateway .
ls -l
```

Lalu kirim ke server baru:

```bash
scp ~/sentinel-files/* ubuntu@<NEW_SERVER_IP>:~/sentinel-files/
```

Di server baru:

```bash
sudo install -o root -g root -m 0755 ~/sentinel-files/sentinel-* /usr/local/sbin/
ls -l /usr/local/sbin/sentinel-*
```

Semua harus `-rwxr-xr-x root root`.

---

## Langkah 6 — Buat aturan sudo (hanya 2 file kecil)

File 1 — izin baca status:

```bash
sudo tee /etc/sudoers.d/sentinel-ro >/dev/null <<'EOF'
# Hermes Sentinel read-only collector — jangan diperlebar tanpa review.
sentinel_ro ALL=(root) NOPASSWD: /usr/sbin/ufw status, /usr/sbin/ufw status numbered, /usr/bin/fail2ban-client status sshd, /usr/local/sbin/sentinel-journal-ssh *
sentinel_ro ALL=(root) NOPASSWD: /usr/local/sbin/sentinel-read-conf *
sentinel_ro ALL=(root) NOPASSWD: /usr/local/sbin/sentinel-mysql-processlist
EOF
```

File 2 — izin aksi access (unban/allow/revoke):

```bash
sudo tee /etc/sudoers.d/sentinel-access >/dev/null <<'EOF'
sentinel_ro ALL=(root) NOPASSWD: /usr/local/sbin/sentinel-access *
EOF
```

Lalu kunci permission dan validasi:

```bash
sudo chmod 0440 /etc/sudoers.d/sentinel-ro /etc/sudoers.d/sentinel-access
sudo visudo -cf /etc/sudoers.d/sentinel-ro
sudo visudo -cf /etc/sudoers.d/sentinel-access
```

Harus muncul `parsed OK`. Kalau tidak, **jangan lanjut** — sudoers rusak bisa mengunci akses.

---

## Langkah 7 — Buka port SSH hanya untuk JagaServer

Supaya server JagaServer bisa menghubungi server baru:

```bash
sudo ufw allow from <JAGASERVER_IP> to any port 22 proto tcp comment 'JagaServer worker'
sudo ufw status | grep <JAGASERVER_IP>
```

Kalau port SSH bukan 22, ganti `22` sesuai port (misal `3456`).

Jangan buka `3306`, `5432`, atau `6379` ke internet. Database tetap lewat SSH tunnel.

---

## Langkah 8 — Daftarkan host key di JagaServer

Di server JagaServer:

```bash
sudo -u jagaserver ssh-keyscan -p <SSH_PORT> -H <NEW_SERVER_IP> >> /opt/jagaserver/.ssh/known_hosts
sudo chown jagaserver:jagaserver /opt/jagaserver/.ssh/known_hosts
sudo chmod 600 /opt/jagaserver/.ssh/known_hosts
```

Ganti `<SSH_PORT>` dengan port SSH yang diisi di form server (default `22`, misalnya `3456`).

---

## Langkah 9 — Uji dari JagaServer sebelum masuk UI

Masih di JagaServer:

```bash
sudo -u jagaserver ssh -i /opt/jagaserver/.ssh/id_ed25519_jagaserver \
  -o BatchMode=yes -o StrictHostKeyChecking=yes \
  sentinel_ro@<NEW_SERVER_IP> "access list"
```

Harus keluar JSON seperti:

```json
{"ok": true, "action": "list", "detail": "0 banned, 0 rules", "banned_ips": [], "ufw_rules": []}
```

Lalu uji data collector:

```bash
sudo -u jagaserver ssh -i /opt/jagaserver/.ssh/id_ed25519_jagaserver \
  sentinel_ro@<NEW_SERVER_IP> snapshot | head -c 120
```

Harus mulai dengan `{"schema_version": "1.0", "hostname": ...`.

Kalau dua uji ini gagal, jangan lanjut ke UI — lihat bagian Troubleshooting.

---

## Langkah 10 — Tambah server di JagaServer

1. Buka `https://<JAGASERVER_DOMAIN>/servers`.
2. Klik **Add Server**.
3. Isi:
   - **Label**: nama yang mudah dikenali, misal `Server Jakarta 2`
   - **Hostname**: IP server baru
   - **Provider**: misal `Sumopod` / `IDCloudHost`
   - **Environment**: `production`
   - **Timezone**: `Asia/Jakarta`
   - **Collector type**: `ssh`
   - **Secret reference**: `file:///opt/jagaserver/.ssh/id_ed25519_jagaserver`
4. Simpan.
5. Buka server tersebut → tab **Settings/Show** → isi **SSH Port** (22 atau 3456) → simpan.
6. Klik **Probe now**.
7. Cek Dashboard: server muncul dengan status dan metrik.

Terakhir, buka halaman **Access** dan pastikan server baru ada di daftar. Coba **Unban IP saya** atau **Izinkan IP saya** untuk memastikan helper bekerja.

---

## Troubleshooting

| Gejala | Penyebab | Perbaikan |
|---|---|---|
| `{"error":"forbidden_command"}` | `authorized_keys` masih menunjuk collector langsung | Ulangi Langkah 4, pastikan `command="/usr/local/sbin/sentinel-gateway"` |
| `Permission denied (publickey)` | Kunci belum terpasang / permission salah | Cek `authorized_keys` 600, `.ssh` 700, owner `sentinel_ro` |
| `sudo: a password is required` | File sudoers belum ada | Ulangi Langkah 6, cek `visudo -cf` |
| `Host key verification failed` / `HOST_KEY_CHANGED` | known_hosts belum ada atau server di-rebuild | Ulangi Langkah 8 |
| `Connection timed out` | Port diblokir firewall/provider | Cek UFW dan firewall provider; coba port alternatif |
| `mysql_auth_unavailable` | Client MySQL tidak ada / auth socket gagal | `sudo apt install -y default-mysql-client` atau biarkan kosong |
| Probe sukses tapi data kosong | collector lama | Pastikan file dari Langkah 5 versi terbaru |

---

## Rollback (kalau mau membatalkan)

Di server baru:

```bash
sudo rm -f /etc/sudoers.d/sentinel-ro /etc/sudoers.d/sentinel-access
sudo rm -f /usr/local/sbin/sentinel-collector /usr/local/sbin/sentinel-journal-ssh \
           /usr/local/sbin/sentinel-read-conf /usr/local/sbin/sentinel-mysql-processlist \
           /usr/local/sbin/sentinel-access /usr/local/sbin/sentinel-gateway
sudo ufw delete allow from <JAGASERVER_IP> to any port 22 proto tcp
sudo deluser --remove-home sentinel_ro
```

Lalu hapus server dari UI JagaServer.

---

## Checklist cepat

- [ ] `sentinel_ro` ada, password terkunci
- [ ] `authorized_keys` berisi `restrict,command="/usr/local/sbin/sentinel-gateway"`
- [ ] 6 helper ada di `/usr/local/sbin/`, owner root, mode 755
- [ ] 2 file sudoers valid (`visudo -cf` → parsed OK)
- [ ] UFW mengizinkan `<JAGASERVER_IP>` ke port SSH
- [ ] `access list` mengembalikan JSON `ok: true`
- [ ] `snapshot` mengembalikan JSON `schema_version`
- [ ] Server ditambahkan di UI + SSH port benar
- [ ] Probe sukses, metrik muncul
- [ ] Halaman Access bisa unban/allow

# Probe S3 / Object Storage (`s3_bucket`)

Dokumentasi operator untuk memantau S3-compatible object storage (IDCloudHost, Cloudeka Basic Box / StorageGRID, atau MinIO) di JagaServer.

## 1. Provisioning File Kredensial (Wajib di Worker)

Kredensial S3 **tidak pernah** disimpan di database. Operator membuat file JSON mode `0600` yang dimiliki oleh user `jagaserver`:

```bash
sudo install -d -m 700 -o jagaserver -g jagaserver /etc/jagaserver/secrets
sudo install -m 600 -o jagaserver -g jagaserver /tmp/s3-secret.json /etc/jagaserver/secrets/idcloud-serverekauto.json
```

Format file JSON (maksimal 8 KB, tidak boleh symlink):

```json
{
  "access_key_id": "REPLACE_ME",
  "secret_access_key": "REPLACE_ME",
  "session_token": null
}
```

Root direktori yang diizinkan:
- `/etc/jagaserver/secrets/`
- `/run/secrets/`
- `/home/jagaserver/.config/jagaserver/secrets/`

## 2. Contoh Konfigurasi

### IDCloudHost S3 (Path-Style)
- **Hostname**: `is3.cloudhost.id`
- **Collector Method**: `s3`
- **Bucket**: `serverekauto`
- **Region**: `us-east-1`
- **Prefix**: `ciputat/db/`
- **Addressing Style**: `path`
- **Port**: `443`
- **Secret Reference**: `file:///etc/jagaserver/secrets/idcloud-serverekauto.json`

### Cloudeka Basic Box / StorageGRID (Virtual-Host Style)
- **Hostname**: `basic.box.cloudeka.id`
- **Collector Method**: `s3`
- **Bucket**: `kencana`
- **Region**: `us-east-1`
- **Addressing Style**: `virtual`
- **Port**: `443`
- **Secret Reference**: `file:///etc/jagaserver/secrets/cloudeka-kencana.json`

## 3. Catatan Penting

1. **Urutan `ListObjectsV2` & Pagination**: S3 mengurutkan hasil `ListObjectsV2` berdasarkan key (leksikografis), bukan `LastModified`. Probe otomatis melakukan pagination (`continuation-token`) hingga maksimal 10 halaman (1000 objek). Jika setelah 10 halaman hasil masih `IsTruncated=true`, probe tidak menandai stale sebagai critical palsu, melainkan `warning` (`S3_FRESHNESS_UNVERIFIED`, `freshness_verified = false`). Disarankan tetap mengatur `list_limit` (maks 100) atau prefix kronologis agar efisien.
2. **Keamanan & SSRF**:
   - Hanya HTTPS secara default (`S3_ALLOW_INSECURE=true` hanya untuk MinIO privat).
   - IP metadata/loopback/IP non-standar selalu ditolak (baik sebelum maupun sesudah DNS lookup); IP privat RFC1918 hanya diizinkan jika `S3_ALLOW_PRIVATE_ENDPOINTS=true`.
3. **IAM Minimum**: `s3:ListBucket` dan `s3:GetBucketLocation`. Jika `HeadBucket` berhasil tetapi `s3:ListBucket` ditolak (`403`), probe berstatus `warning` (`S3_LIST_DENIED`) dengan `freshness_verified = false`.
4. **Channel Alert**: Alert `S3_*` (serta `TLS_INVALID` pada server collector `s3`) bersifat **dashboard-only** (`/alerts` dan halaman server) dan tidak mengirim notifikasi Telegram baik saat alert baru maupun recovery. Status `S3_RATE_LIMITED` (`429` setelah 1x retry) dicatat sebagai `warning` di probe tanpa membuat alert baru.


# JagaServer Laravel Ingest Producer (`ops/laravel-ingest`)

Paket/modul PHP Laravel untuk mengirim event `login_success`, `login_failed`, dan `exception` ke endpoint `POST /api/ingest/events` JagaServer dengan HMAC-SHA256 dan `User-Agent: JagaServer-Ingest/1.0`.

## Konfigurasi `.env`

```env
JAGA_INGEST_ENABLED=false
JAGA_INGEST_URL=https://ingest.izaldev.my.id/api/ingest/events
JAGA_INGEST_SERVER_ID=1
JAGA_INGEST_SECRET=
JAGA_INGEST_QUEUE=default
```

> **Checklist sebelum mengaktifkan (`JAGA_INGEST_ENABLED=true`):**
> 1. Rule Cloudflare WAF untuk IP server aplikasi sudah aktif.
> 2. `QUEUE_CONNECTION` **bukan `sync`** (gunakan `redis` / `database` dengan queue worker berjalan). Jika `sync`, timeout & retry (`3s` + `200ms/800ms`) dapat menahan request login hingga ~9 detik saat endpoint down.
> 3. Domain aplikasi sudah terdaftar di `servers.public_domains` atau sudah memiliki data Fase 1 (`domain_log_summaries`) di JagaServer, jika belum akan ditolak `403`.
> 4. Hook `withExceptions` di bawah **wajib** dipasang di tiap aplikasi Laravel agar event `exception` ikut terkirim (service provider hanya mendaftarkan listener `Login` & `Failed`).

## Integrasi Exception Handler (`bootstrap/app.php` Laravel 11/12)

```php
use Astacode\JagaIngest\Listeners\ReportAuthEvent;
use Illuminate\Foundation\Configuration\Exceptions;

->withExceptions(function (Exceptions $exceptions) {
    $exceptions->report(function (Throwable $e) {
        ReportAuthEvent::reportException($e, 'error');
    });
})
```

## Uji Lokal

```bash
php ops/laravel-ingest/tests/JagaIngestTest.php
```

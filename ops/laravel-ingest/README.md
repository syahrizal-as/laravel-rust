# JagaServer Laravel Ingest Producer (`ops/laravel-ingest`)

Paket/modul PHP Laravel untuk mengirim event `login_success`, `login_failed`, dan `exception` ke endpoint `POST /api/ingest/events` JagaServer dengan HMAC-SHA256 dan `User-Agent: JagaServer-Ingest/1.0`.

## Konfigurasi `.env`

```env
JAGA_INGEST_ENABLED=false
JAGA_INGEST_URL=https://server.izaldev.my.id/api/ingest/events
JAGA_INGEST_SERVER_ID=1
JAGA_INGEST_SECRET=
JAGA_INGEST_QUEUE=default
```

> Aktifkan `JAGA_INGEST_ENABLED=true` hanya setelah rule Cloudflare WAF untuk IP server aplikasi aktif.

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

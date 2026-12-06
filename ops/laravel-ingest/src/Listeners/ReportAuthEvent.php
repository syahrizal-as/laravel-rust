<?php

namespace Astacode\JagaIngest\Listeners;

use Astacode\JagaIngest\Jobs\SendJagaEvent;
use Illuminate\Auth\Events\Failed;
use Illuminate\Auth\Events\Login;
use Illuminate\Support\Facades\Log;
use Throwable;

class ReportAuthEvent
{
    public function handle(Login|Failed $event): void
    {
        if (! config('jaga.enabled', false)) {
            return;
        }

        try {
            $kind = $event instanceof Failed ? 'login_failed' : 'login_success';
            $userId = $event->user?->getAuthIdentifier();
            $domain = self::resolveDomain();

            $payload = [
                'domain' => $domain,
                'kind' => $kind,
                'occurred_at' => now()->toIso8601String(),
                'user_ref' => $userId !== null ? 'user:' . $userId : null,
                'ip' => request()?->ip(),
                'path' => '/' . ltrim((string) request()?->path(), '/'),
                'severity' => $kind === 'login_failed' ? 'warning' : 'info',
            ];

            SendJagaEvent::dispatch($payload)->onQueue((string) config('jaga.queue', 'default'));
        } catch (Throwable $e) {
            // Never block or fail user login
            Log::debug('jaga_ingest_dispatch_skipped', ['error' => $e->getMessage()]);
        }
    }

    public static function reportException(Throwable $e, string $severity = 'error'): void
    {
        if (! config('jaga.enabled', false)) {
            return;
        }

        try {
            $message = get_class($e) . ': ' . $e->getMessage();
            $payload = [
                'domain' => self::resolveDomain(),
                'kind' => 'exception',
                'occurred_at' => now()->toIso8601String(),
                'ip' => app()->runningInConsole() ? null : request()?->ip(),
                'path' => app()->runningInConsole() ? null : '/' . ltrim((string) request()?->path(), '/'),
                'message' => mb_substr($message, 0, 300),
                'severity' => $severity,
            ];

            SendJagaEvent::dispatch($payload)->onQueue((string) config('jaga.queue', 'default'));
        } catch (Throwable) {
            // Best effort only
        }
    }

    private static function resolveDomain(): string
    {
        $appUrlHost = parse_url((string) config('app.url', ''), PHP_URL_HOST);
        if (is_string($appUrlHost) && $appUrlHost !== '') {
            return strtolower($appUrlHost);
        }

        if (! app()->runningInConsole() && request() !== null) {
            return strtolower((string) request()->getHost());
        }

        return 'localhost';
    }
}

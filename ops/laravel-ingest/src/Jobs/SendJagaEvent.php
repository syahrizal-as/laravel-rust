<?php

namespace Astacode\JagaIngest\Jobs;

use Astacode\JagaIngest\JagaIngestClient;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Throwable;

class SendJagaEvent implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @param array<string, mixed> $payload
     */
    public function __construct(
        public readonly array $payload,
    ) {}

    /**
     * @return array<int, int>
     */
    public function backoff(): array
    {
        return [5, 30];
    }

    public function handle(): void
    {
        if (! config('jaga.enabled', false)) {
            return;
        }

        JagaIngestClient::fromConfig()->send($this->payload);
    }

    public function failed(Throwable $exception): void
    {
        $secret = (string) config('jaga.secret', '');
        $msg = $secret !== '' ? str_replace($secret, '[REDACTED]', $exception->getMessage()) : $exception->getMessage();

        Log::error('jaga_ingest_failed', [
            'domain' => $this->payload['domain'] ?? null,
            'kind' => $this->payload['kind'] ?? null,
            'error' => mb_substr($msg, 0, 300),
        ]);
    }
}

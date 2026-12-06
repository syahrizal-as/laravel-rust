<?php

namespace Astacode\JagaIngest;

use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

class JagaIngestClient
{
    public const USER_AGENT = 'JagaServer-Ingest/1.0';
    public const MAX_BODY_BYTES = 8192;
    public const MAX_MESSAGE_CHARS = 300;
    public const TIMEOUT_SECONDS = 3;

    public function __construct(
        private readonly string $url,
        private readonly string $serverId,
        private readonly string $secret,
    ) {}

    public static function fromConfig(): self
    {
        return new self(
            (string) config('jaga.url', ''),
            (string) config('jaga.server_id', ''),
            (string) config('jaga.secret', ''),
        );
    }

    public function isConfigured(): bool
    {
        return $this->url !== '' && $this->serverId !== '' && $this->secret !== '';
    }

    /**
     * Compute HMAC-SHA256 signature using hex(sha256(secret)) as the HMAC key.
     */
    public static function sign(string $secret, int $timestamp, string $canonicalBody): string
    {
        $key = hash('sha256', $secret);
        return hash_hmac('sha256', $timestamp . '.' . $canonicalBody, $key);
    }

    /**
     * Build canonical JSON payload (keys sorted, no extra whitespace, <= 8 KB).
     *
     * @param array<string, mixed> $payload
     */
    public static function encodePayload(array $payload): string
    {
        if (isset($payload['path']) && is_string($payload['path'])) {
            $payload['path'] = explode('?', $payload['path'], 2)[0];
        }
        if (isset($payload['message']) && is_string($payload['message'])) {
            $payload['message'] = mb_substr($payload['message'], 0, self::MAX_MESSAGE_CHARS);
        }

        $filtered = array_filter($payload, static fn ($v) => $v !== null && $v !== '');
        ksort($filtered);

        $json = json_encode($filtered, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($json === false) {
            throw new \RuntimeException('Failed to encode Jaga ingest payload');
        }

        if (strlen($json) > self::MAX_BODY_BYTES && isset($filtered['message'])) {
            $excess = strlen($json) - self::MAX_BODY_BYTES;
            $filtered['message'] = mb_substr((string) $filtered['message'], 0, max(0, mb_strlen((string) $filtered['message']) - $excess - 16));
            $json = json_encode($filtered, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        }

        return $json;
    }

    /**
     * Send event with 3s timeout and 2 retries (200ms, 800ms backoff).
     * Never leaks secret in logs or exceptions.
     *
     * @param array<string, mixed> $payload
     */
    public function send(array $payload, ?int $timestamp = null): bool
    {
        if (! $this->isConfigured()) {
            return false;
        }

        $ts = $timestamp ?? time();
        $body = self::encodePayload($payload);
        if (strlen($body) > self::MAX_BODY_BYTES) {
            Log::warning('jaga_ingest_skipped_oversized', [
                'server_id' => $this->serverId,
                'bytes' => strlen($body),
            ]);
            return false;
        }

        $sig = self::sign($this->secret, $ts, $body);
        $headers = [
            'Content-Type' => 'application/json',
            'User-Agent' => self::USER_AGENT,
            'X-Jaga-Server' => $this->serverId,
            'X-Jaga-Timestamp' => (string) $ts,
            'X-Jaga-Signature' => 'sha256=' . $sig,
        ];

        $backoffsMs = [200, 800];
        for ($attempt = 0; $attempt <= count($backoffsMs); $attempt++) {
            try {
                $response = Http::withHeaders($headers)
                    ->timeout(self::TIMEOUT_SECONDS)
                    ->withBody($body, 'application/json')
                    ->post($this->url);

                if ($response->successful()) {
                    return true;
                }

                // Do not retry 4xx client/auth errors (except 429)
                if ($response->status() >= 400 && $response->status() < 500 && $response->status() !== 429) {
                    Log::warning('jaga_ingest_rejected', [
                        'status' => $response->status(),
                        'server_id' => $this->serverId,
                        'kind' => $payload['kind'] ?? null,
                    ]);
                    return false;
                }
            } catch (Throwable $e) {
                if ($attempt === count($backoffsMs)) {
                    throw new \RuntimeException(
                        'Jaga ingest request failed: ' . $this->redact($e->getMessage()),
                        0,
                    );
                }
            }

            if ($attempt < count($backoffsMs)) {
                usleep($backoffsMs[$attempt] * 1000);
            }
        }

        throw new \RuntimeException('Jaga ingest failed after retries');
    }

    private function redact(string $message): string
    {
        if ($this->secret !== '') {
            return str_replace($this->secret, '[REDACTED]', $message);
        }
        return $message;
    }
}

<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/JagaIngestClient.php';

use Astacode\JagaIngest\JagaIngestClient;

function assertSameValue(mixed $expected, mixed $actual, string $label): void
{
    if ($expected !== $actual) {
        fwrite(STDERR, "FAIL [{$label}]: expected " . var_export($expected, true) . ', got ' . var_export($actual, true) . "\n");
        exit(1);
    }
    echo "PASS [{$label}]\n";
}

// 1. Section 8 Test Vector
$secret = 'test-secret';
$timestamp = 1796567999;
$canonicalBody = JagaIngestClient::encodePayload([
    'occurred_at' => '2026-12-06T14:00:00Z',
    'message' => 'boom 42',
    'kind' => 'login_failed',
    'domain' => 'example.test',
]);

$expectedBody = '{"domain":"example.test","kind":"login_failed","message":"boom 42","occurred_at":"2026-12-06T14:00:00Z"}';
assertSameValue($expectedBody, $canonicalBody, 'canonical_json_matches_test_vector');

$expectedKey = '9caf06bb4436cdbfa20af9121a626bc1093c4f54b31c0fa937957856135345b6';
assertSameValue($expectedKey, hash('sha256', $secret), 'sha256_secret_key_matches_test_vector');

$expectedSig = '1506b3644a8937627d6c4a02cc35dda2183f65c89aba2c628824c335ccde6b44';
assertSameValue($expectedSig, JagaIngestClient::sign($secret, $timestamp, $canonicalBody), 'hmac_signature_matches_test_vector');

// 2. User-Agent constant & payload sanitization
assertSameValue('JagaServer-Ingest/1.0', JagaIngestClient::USER_AGENT, 'user_agent_constant');

$encodedWithQuery = JagaIngestClient::encodePayload([
    'domain' => 'example.test',
    'kind' => 'exception',
    'path' => '/login?token=secret123&foo=bar',
    'message' => str_repeat('A', 350),
]);
$decoded = json_decode($encodedWithQuery, true);
assertSameValue('/login', $decoded['path'], 'query_string_stripped_from_path');
assertSameValue(300, mb_strlen($decoded['message']), 'message_truncated_to_300_chars');

// 3. Redaction helper never leaks secret
$client = new JagaIngestClient('https://example.test/api/ingest/events', '1', 'super-secret-value');
$ref = new ReflectionMethod(JagaIngestClient::class, 'redact');
$redacted = $ref->invoke($client, 'Connection failed with super-secret-value in trace');
assertSameValue(false, str_contains($redacted, 'super-secret-value'), 'secret_redacted_from_error');

echo "All PHP ingest tests passed (6/6).\n";

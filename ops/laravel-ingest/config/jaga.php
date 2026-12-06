<?php

return [
    'enabled' => env('JAGA_INGEST_ENABLED', false),
    'url' => env('JAGA_INGEST_URL', ''),
    'server_id' => env('JAGA_INGEST_SERVER_ID', ''),
    'secret' => env('JAGA_INGEST_SECRET', ''),
    'queue' => env('JAGA_INGEST_QUEUE', 'default'),
    'timeout_seconds' => 3,
];

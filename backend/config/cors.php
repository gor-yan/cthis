<?php

declare(strict_types=1);

// CORS only tells browsers which origins may read responses; it is not access control.
// Abuse protection is the rate limiter on the signup route.
return [

    'paths' => ['api/*'],

    'allowed_methods' => ['POST'],

    'allowed_origins' => array_values(array_filter(array_map(
        trim(...),
        explode(',', (string) env('CORS_ALLOWED_ORIGINS', '')),
    ))),

    'allowed_origins_patterns' => [],

    'allowed_headers' => ['Accept', 'Content-Type'],

    'exposed_headers' => ['Retry-After'],

    'max_age' => 86400,

    'supports_credentials' => false,

];

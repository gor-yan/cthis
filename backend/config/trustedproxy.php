<?php

declare(strict_types=1);

// Leave unset unless the app is reachable only through the platform's proxy; trusting
// forwarded headers from arbitrary clients would let them spoof the IP used for rate limiting.
// "*" trusts only the immediate caller (REMOTE_ADDR), not every address in X-Forwarded-For.
return [

    'proxies' => env('TRUSTED_PROXIES'),

];

<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\StoreSignupRequest;
use App\Models\Signup;
use Illuminate\Http\JsonResponse;

final class StoreSignupController
{
    public function __invoke(StoreSignupRequest $request): JsonResponse
    {
        /** @var array{name: string, email: string} $signup */
        $signup = $request->validated();

        // A single atomic statement: concurrent submissions of the same email are serialized by
        // the unique index, and only that constraint is ignored; any other failure still throws.
        // New and existing emails get the same response, so retries are safe and the endpoint
        // does not reveal who has signed up.
        Signup::query()->insertOrIgnoreReturning(
            [...$signup, 'created_at' => now()],
            returning: ['id'],
            uniqueBy: 'email',
        );

        return new JsonResponse(['status' => 'received']);
    }
}

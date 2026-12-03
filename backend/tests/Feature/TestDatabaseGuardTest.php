<?php

declare(strict_types=1);

namespace Tests\Feature;

use RuntimeException;
use Tests\TestCase;

final class TestDatabaseGuardTest extends TestCase
{
    public function test_the_application_refuses_to_boot_for_tests_against_a_non_test_database(): void
    {
        $previous = [$_SERVER['DB_DATABASE'] ?? null, $_ENV['DB_DATABASE'] ?? null];
        $_SERVER['DB_DATABASE'] = $_ENV['DB_DATABASE'] = 'versalo';

        try {
            $this->expectException(RuntimeException::class);
            $this->expectExceptionMessage('whose name ends with "_test"');

            $this->createApplication();
        } finally {
            [$_SERVER['DB_DATABASE'], $_ENV['DB_DATABASE']] = $previous;
        }
    }
}

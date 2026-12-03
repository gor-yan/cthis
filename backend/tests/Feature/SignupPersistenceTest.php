<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\Signup;
use Illuminate\Database\QueryException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

final class SignupPersistenceTest extends TestCase
{
    use RefreshDatabase;

    public function test_unique_index_rejects_duplicate_email_written_outside_the_api(): void
    {
        Signup::query()->insert(['name' => 'Ada', 'email' => 'ada@example.com']);

        $this->expectException(UniqueConstraintViolationException::class);

        Signup::query()->insert(['name' => 'Ada again', 'email' => 'ada@example.com']);
    }

    public function test_check_constraint_rejects_unnormalized_email(): void
    {
        $this->assertSqlState('23514', fn () => Signup::query()->insert(['name' => 'Ada', 'email' => 'Ada@Example.com']));
        $this->assertSqlState('23514', fn () => Signup::query()->insert(['name' => 'Ada', 'email' => ' ada@example.com']));
    }

    public function test_check_constraint_rejects_blank_name(): void
    {
        $this->assertSqlState('23514', fn () => Signup::query()->insert(['name' => '   ', 'email' => 'ada@example.com']));
    }

    /**
     * Proves that a second writer racing on the same email blocks on the unique index
     * until the first transaction resolves, rather than inserting a duplicate.
     * RefreshDatabase keeps the API's insert uncommitted, which holds that state open.
     */
    public function test_concurrent_writer_waits_on_the_unique_index_instead_of_duplicating(): void
    {
        $this->postJson('/api/signups', ['name' => 'Ada', 'email' => 'ada@example.com'])->assertOk();

        config(['database.connections.pgsql_competitor' => config('database.connections.pgsql')]);
        $competitor = DB::connection('pgsql_competitor');

        try {
            $competitor->statement("SET lock_timeout = '300ms'");

            $this->assertSqlState('55P03', fn () => $competitor->table('signups')->insertOrIgnoreReturning(
                ['name' => 'Ada', 'email' => 'ada@example.com'],
                returning: ['id'],
                uniqueBy: 'email',
            ));

            $this->assertSame(0, $competitor->table('signups')->count(), 'Uncommitted rows must not be visible to other sessions.');
        } finally {
            $competitor->disconnect();
        }
    }

    private function assertSqlState(string $expected, callable $statement): void
    {
        try {
            // A savepoint, so the failure does not abort the RefreshDatabase transaction.
            DB::transaction(fn () => $statement());
        } catch (QueryException $e) {
            $this->assertSame($expected, $e->getCode());

            return;
        }

        $this->fail("Expected SQLSTATE {$expected}, but the statement succeeded.");
    }
}

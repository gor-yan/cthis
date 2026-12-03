<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\Signup;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

final class SignupRetentionTest extends TestCase
{
    use RefreshDatabase;

    public function test_purge_deletes_signups_older_than_24_hours_and_keeps_newer_ones(): void
    {
        $this->signupCreatedHoursAgo('expired@example.com', 25);
        $this->signupCreatedHoursAgo('boundary@example.com', 24);
        $this->signupCreatedHoursAgo('recent@example.com', 23);

        $this->purge();

        $this->assertSame(['recent@example.com'], Signup::query()->pluck('email')->all());
    }

    public function test_signups_created_through_the_api_are_purged_after_the_retention_window(): void
    {
        $this->postJson('/api/signups', ['name' => 'Ada', 'email' => 'ada@example.com'])->assertOk();

        $this->travel(23)->hours();
        $this->purge();
        $this->assertDatabaseCount('signups', 1);

        $this->travel(1)->hours();
        $this->purge();
        $this->assertDatabaseCount('signups', 0);
    }

    public function test_purge_deletes_expired_cache_entries_and_locks_only(): void
    {
        $now = now()->getTimestamp();
        DB::table('cache')->insert([
            ['key' => 'expired', 'value' => 'x', 'expiration' => $now - 1],
            ['key' => 'live', 'value' => 'x', 'expiration' => $now + 60],
        ]);
        DB::table('cache_locks')->insert([
            ['key' => 'expired-lock', 'owner' => 'a', 'expiration' => $now - 1],
            ['key' => 'live-lock', 'owner' => 'b', 'expiration' => $now + 60],
        ]);

        $this->assertStringContainsString('Deleted 2 expired cache entries.', $this->purge());

        $this->assertSame(['live'], DB::table('cache')->pluck('key')->all());
        $this->assertSame(['live-lock'], DB::table('cache_locks')->pluck('key')->all());
    }

    public function test_purge_is_scheduled_every_fifteen_minutes(): void
    {
        $events = collect($this->app->make(Schedule::class)->events())
            ->filter(fn (Event $event): bool => str_contains((string) $event->command, 'signups:purge'));

        $this->assertCount(1, $events);
        $this->assertSame('*/15 * * * *', $events->first()?->expression);
    }

    private function purge(): string
    {
        $this->assertSame(0, Artisan::call('signups:purge'));

        return Artisan::output();
    }

    private function signupCreatedHoursAgo(string $email, int $hours): void
    {
        Signup::query()->insert(['name' => 'Merchant', 'email' => $email, 'created_at' => now()->subHours($hours)]);
    }
}

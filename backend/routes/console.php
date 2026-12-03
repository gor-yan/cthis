<?php

declare(strict_types=1);

use App\Models\Signup;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schedule;

Artisan::command('signups:purge', function (): int {
    $this->call('model:prune', ['--model' => [Signup::class]]);

    // The database cache store only deletes an expired row when that key is read again,
    // so per-IP rate-limit entries would otherwise accumulate indefinitely.
    $now = now()->getTimestamp();
    $expired = DB::table(Config::string('cache.stores.database.table'))->where('expiration', '<=', $now)->delete()
        + DB::table(Config::string('cache.stores.database.lock_table'))->where('expiration', '<=', $now)->delete();
    $this->info("Deleted {$expired} expired cache entries.");

    return 0;
})->purpose('Delete signups past the retention window and expired cache entries');

Schedule::command('signups:purge')->everyFifteenMinutes()->withoutOverlapping();

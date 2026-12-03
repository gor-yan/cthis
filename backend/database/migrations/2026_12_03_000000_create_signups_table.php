<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('signups', function (Blueprint $table): void {
            $table->id();
            $table->string('name', 100);
            $table->string('email', 254)->unique();
            $table->timestampTz('created_at')->useCurrent();
        });

        // Normalization happens in the application; these keep the uniqueness guarantee
        // intact if a row is ever written through another path.
        DB::statement('ALTER TABLE signups ADD CONSTRAINT signups_email_normalized CHECK (email = lower(btrim(email)))');
        DB::statement("ALTER TABLE signups ADD CONSTRAINT signups_name_not_blank CHECK (btrim(name) <> '')");
    }

    public function down(): void
    {
        Schema::dropIfExists('signups');
    }
};

<?php

declare(strict_types=1);

use App\Http\Controllers\StoreSignupController;
use Illuminate\Support\Facades\Route;

Route::post('/signups', StoreSignupController::class)->middleware('throttle:signups');

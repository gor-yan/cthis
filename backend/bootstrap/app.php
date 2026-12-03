<?php

declare(strict_types=1);

use Illuminate\Database\QueryException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

// No health route: the container health check is PHP-FPM's ping, reachable only from inside the
// container (docker/nginx/http.conf.template).
return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
    )
    ->withMiddleware(function (Middleware $middleware): void {})
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(fn (): bool => true);

        // HTTP errors carry only the standard reason phrase. Laravel's default would echo the
        // requested path ("The route … could not be found"). Headers such as Allow and
        // Retry-After are kept; validation errors are not HTTP exceptions and keep their contract.
        $exceptions->render(fn (HttpExceptionInterface $e): JsonResponse => new JsonResponse(
            ['message' => Response::$statusTexts[$e->getStatusCode()] ?? 'Error'],
            $e->getStatusCode(),
            $e->getHeaders(),
        ));

        // QueryException messages embed bound values, which here are a name and an email.
        $exceptions->report(function (QueryException $e): void {
            Log::error('Database query failed.', [
                'sqlstate' => $e->getCode(),
                'connection' => $e->getConnectionName(),
            ]);
        })->stop();
    })->create();

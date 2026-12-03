<?php

declare(strict_types=1);

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

final class HttpHardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_the_signup_route_is_registered(): void
    {
        $routes = collect($this->app->make('router')->getRoutes()->getRoutes())
            ->map(fn ($route): string => implode('|', $route->methods()).' '.$route->uri())
            ->all();

        $this->assertSame(['POST api/signups'], $routes);
    }

    /**
     * @return iterable<string, array{string}>
     */
    public static function unroutedPaths(): iterable
    {
        foreach (['/', '/up', '/health', '/api', '/api/user', '/status', '/telescope', '/horizon', '/_ignition/health-check', '/sanctum/csrf-cookie', '/storage/logs/laravel.log', '/api/does-not-exist?q=<script>alert(1)</script>'] as $path) {
            yield $path => [$path];
        }
    }

    #[DataProvider('unroutedPaths')]
    public function test_unrouted_paths_return_a_bare_not_found(string $path): void
    {
        $response = $this->getJson($path)->assertNotFound()->assertExactJson(['message' => 'Not Found']);

        $this->assertNoDisclosure($response);
    }

    public function test_wrong_method_returns_a_bare_method_not_allowed_with_allow_header(): void
    {
        foreach (['GET', 'PUT', 'PATCH', 'DELETE'] as $method) {
            $response = $this->json($method, '/api/signups')
                ->assertMethodNotAllowed()
                ->assertExactJson(['message' => 'Method Not Allowed'])
                ->assertHeader('Allow', 'POST');

            $this->assertNoDisclosure($response);
        }
    }

    public function test_oversized_body_returns_a_bare_content_too_large(): void
    {
        $this->call('POST', '/api/signups', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
            'CONTENT_LENGTH' => (string) (64 * 1024 * 1024),
        ], content: '{}')
            ->assertStatus(Response::HTTP_REQUEST_ENTITY_TOO_LARGE)
            ->assertExactJson(['message' => 'Content Too Large']);
    }

    public function test_rate_limit_response_is_bare_and_keeps_retry_headers(): void
    {
        config(['signups.rate_limit_per_minute' => 1]);
        $this->postJson('/api/signups', ['name' => 'Ada', 'email' => 'ada@example.com'])->assertOk();

        $this->postJson('/api/signups', ['name' => 'Ada', 'email' => 'ada@example.com'])
            ->assertTooManyRequests()
            ->assertExactJson(['message' => 'Too Many Requests'])
            ->assertHeader('Retry-After')
            ->assertHeader('X-RateLimit-Limit', '1');
    }

    public function test_validation_errors_keep_their_field_contract(): void
    {
        $this->postJson('/api/signups', [])
            ->assertUnprocessable()
            ->assertJsonStructure(['message', 'errors' => ['name', 'email']]);
    }

    public function test_the_api_never_sets_cookies(): void
    {
        $responses = [
            $this->postJson('/api/signups', ['name' => 'Ada', 'email' => 'ada@example.com']),
            $this->postJson('/api/signups', []),
            $this->getJson('/missing'),
            $this->getJson('/api/signups'),
        ];

        foreach ($responses as $response) {
            $this->assertSame([], $response->headers->getCookies());
            $response->assertHeaderMissing('Set-Cookie');
        }
    }

    /**
     * @param  TestResponse<Response>  $response
     */
    private function assertNoDisclosure(TestResponse $response): void
    {
        $body = strtolower((string) $response->getContent());
        foreach (['laravel', 'symfony', 'exception', 'trace', '/var/www', 'sqlstate', 'php', 'script'] as $needle) {
            $this->assertStringNotContainsString($needle, $body);
        }
    }
}

<?php

declare(strict_types=1);

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

final class SignupHttpPolicyTest extends TestCase
{
    use RefreshDatabase;

    private const int LIMIT = 5;

    protected function setUp(): void
    {
        parent::setUp();

        config(['signups.rate_limit_per_minute' => self::LIMIT]);
    }

    public function test_signups_are_rate_limited_per_client_ip(): void
    {
        for ($i = 0; $i < self::LIMIT; $i++) {
            $this->signupFrom('203.0.113.10', $i)->assertOk();
        }

        $this->signupFrom('203.0.113.10', 99)
            ->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertJsonStructure(['message']);

        $this->signupFrom('203.0.113.11', 100)->assertOk();
    }

    public function test_forwarded_headers_are_ignored_unless_proxies_are_trusted(): void
    {
        for ($i = 0; $i < self::LIMIT; $i++) {
            $this->signupFrom('203.0.113.10', $i, forwardedFor: "198.51.100.{$i}")->assertOk();
        }

        $this->signupFrom('203.0.113.10', 99, forwardedFor: '198.51.100.99')->assertTooManyRequests();
    }

    public function test_trusted_proxy_uses_the_address_it_appended_not_a_client_supplied_one(): void
    {
        config(['trustedproxy.proxies' => '*']);

        for ($i = 0; $i < self::LIMIT; $i++) {
            $this->signupFrom('10.0.0.1', $i, forwardedFor: "198.51.100.{$i}, 192.0.2.7")->assertOk();
        }

        $this->signupFrom('10.0.0.1', 99, forwardedFor: '198.51.100.99, 192.0.2.7')->assertTooManyRequests();
        $this->signupFrom('10.0.0.1', 100, forwardedFor: '192.0.2.8')->assertOk();
    }

    public function test_proxies_can_be_trusted_by_network_range(): void
    {
        config(['trustedproxy.proxies' => '10.0.0.0/8']);

        for ($i = 0; $i < self::LIMIT; $i++) {
            $this->signupFrom('10.20.30.40', $i, forwardedFor: '192.0.2.7')->assertOk();
        }
        $this->signupFrom('10.20.30.41', 99, forwardedFor: '192.0.2.7')->assertTooManyRequests();
        $this->signupFrom('10.20.30.40', 100, forwardedFor: '192.0.2.8')->assertOk();

        // A caller outside the trusted range cannot pick its own identity.
        for ($i = 0; $i < self::LIMIT; $i++) {
            $this->signupFrom('203.0.113.50', 200 + $i, forwardedFor: "198.51.100.{$i}")->assertOk();
        }
        $this->signupFrom('203.0.113.50', 299, forwardedFor: '198.51.100.250')->assertTooManyRequests();
    }

    public function test_cors_preflight_allows_only_configured_origins(): void
    {
        $this->preflight('https://versalo.test')
            ->assertNoContent()
            ->assertHeader('Access-Control-Allow-Origin', 'https://versalo.test')
            ->assertHeaderMissing('Access-Control-Allow-Credentials');

        // With a single allowed origin the CORS middleware always advertises that origin,
        // so a browser on any other origin cannot read the response.
        $this->assertNotSame(
            'https://attacker.example',
            $this->preflight('https://attacker.example')->headers->get('Access-Control-Allow-Origin'),
        );
    }

    /**
     * @return TestResponse<Response>
     */
    private function signupFrom(string $ip, int $n, ?string $forwardedFor = null): TestResponse
    {
        $server = ['REMOTE_ADDR' => $ip];
        if ($forwardedFor !== null) {
            $server['HTTP_X_FORWARDED_FOR'] = $forwardedFor;
        }

        return $this->withServerVariables($server)
            ->postJson('/api/signups', ['name' => 'Merchant', 'email' => "merchant{$n}@example.com"]);
    }

    /**
     * @return TestResponse<Response>
     */
    private function preflight(string $origin): TestResponse
    {
        return $this->call('OPTIONS', '/api/signups', server: [
            'HTTP_ORIGIN' => $origin,
            'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'POST',
            'HTTP_ACCESS_CONTROL_REQUEST_HEADERS' => 'content-type',
        ]);
    }
}

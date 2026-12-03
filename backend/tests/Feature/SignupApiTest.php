<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\Signup;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Mockery;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

final class SignupApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_valid_signup_is_persisted_and_acknowledged(): void
    {
        $this->postJson('/api/signups', ['name' => 'Ada Lovelace', 'email' => 'ada@example.com'])
            ->assertOk()
            ->assertExactJson(['status' => 'received']);

        $signup = Signup::query()->sole();
        $this->assertSame('Ada Lovelace', $signup->getAttribute('name'));
        $this->assertSame('ada@example.com', $signup->getAttribute('email'));
        $this->assertNotNull($signup->getAttribute('created_at'));
    }

    public function test_input_is_normalized_before_persisting(): void
    {
        $this->postJson('/api/signups', ['name' => "  Ada \t  Lovelace ", 'email' => '  Ada.Lovelace@Example.COM '])
            ->assertOk();

        $this->assertDatabaseHas('signups', ['name' => 'Ada Lovelace', 'email' => 'ada.lovelace@example.com']);
    }

    public function test_fields_at_maximum_length_are_accepted(): void
    {
        // egulias/email-validator 4.0.5 rejects 63-character labels after the first one, so the
        // 254-character boundary is built from labels it accepts.
        $email = str_repeat('a', 64).'@'.str_repeat('b', 63).'.'.str_repeat('c', 62).'.'.str_repeat('d', 58).'.com';
        $this->assertSame(254, strlen($email));

        $this->postJson('/api/signups', ['name' => str_repeat('n', 100), 'email' => $email])->assertOk();

        $this->assertDatabaseCount('signups', 1);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    #[DataProvider('invalidPayloads')]
    public function test_invalid_input_is_rejected_with_a_field_error(array $payload, string $field, string $message): void
    {
        $this->postJson('/api/signups', $payload)
            ->assertUnprocessable()
            ->assertJsonStructure(['message', 'errors' => [$field]])
            ->assertJsonPath("errors.{$field}.0", $message);

        $this->assertDatabaseCount('signups', 0);
    }

    /**
     * @return iterable<string, array{array<string, mixed>, string, string}>
     */
    public static function invalidPayloads(): iterable
    {
        $email = 'ada@example.com';
        $invalidEmail = 'Enter a valid email address, like name@store.com.';

        yield 'missing name' => [['email' => $email], 'name', 'Enter your name.'];
        yield 'empty name' => [['name' => '', 'email' => $email], 'name', 'Enter your name.'];
        yield 'whitespace-only name' => [['name' => " \t\n ", 'email' => $email], 'name', 'Enter your name.'];
        yield 'null name' => [['name' => null, 'email' => $email], 'name', 'Enter your name.'];
        yield 'array name' => [['name' => ['Ada'], 'email' => $email], 'name', 'Name must be text.'];
        yield 'integer name' => [['name' => 42, 'email' => $email], 'name', 'Name must be text.'];
        yield 'name too long' => [['name' => str_repeat('n', 101), 'email' => $email], 'name', 'Name must be 100 characters or fewer.'];
        yield 'control character in name' => [['name' => "Ada\u{0007}Lovelace", 'email' => $email], 'name', 'Name contains characters that are not allowed.'];
        yield 'missing email' => [['name' => 'Ada'], 'email', 'Enter your email address.'];
        yield 'whitespace-only email' => [['name' => 'Ada', 'email' => '   '], 'email', 'Enter your email address.'];
        yield 'array email' => [['name' => 'Ada', 'email' => [$email]], 'email', 'Email must be text.'];
        yield 'email without at sign' => [['name' => 'Ada', 'email' => 'ada.example.com'], 'email', $invalidEmail];
        yield 'email with two at signs' => [['name' => 'Ada', 'email' => 'ada@@example.com'], 'email', $invalidEmail];
        yield 'email without domain dot' => [['name' => 'Ada', 'email' => 'ada@localhost'], 'email', $invalidEmail];
        yield 'email with trailing dot' => [['name' => 'Ada', 'email' => 'ada@example.'], 'email', $invalidEmail];
        yield 'email with space' => [['name' => 'Ada', 'email' => 'ada lovelace@example.com'], 'email', $invalidEmail];
        yield 'email too long' => [['name' => 'Ada', 'email' => str_repeat('a', 64).'@'.str_repeat('b', 186).'.com'], 'email', 'Email must be 254 characters or fewer.'];
    }

    public function test_both_fields_are_reported_together(): void
    {
        $this->postJson('/api/signups', ['name' => ' ', 'email' => 'nope'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['name', 'email']);
    }

    public function test_malformed_json_body_is_a_validation_error(): void
    {
        $this->call('POST', '/api/signups', server: ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'], content: '{"name":')
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['name', 'email']);
    }

    public function test_repeated_submission_is_idempotent(): void
    {
        $payload = ['name' => 'Ada Lovelace', 'email' => 'ada@example.com'];

        $first = $this->postJson('/api/signups', $payload)->assertOk();
        $retry = $this->postJson('/api/signups', $payload)->assertOk();

        $this->assertSame($first->getContent(), $retry->getContent());
        $this->assertDatabaseCount('signups', 1);
    }

    public function test_existing_email_is_indistinguishable_from_a_new_signup(): void
    {
        $this->postJson('/api/signups', ['name' => 'Ada Lovelace', 'email' => 'ada@example.com'])->assertOk();

        $this->postJson('/api/signups', ['name' => 'Someone Else', 'email' => 'ADA@example.com'])
            ->assertOk()
            ->assertExactJson(['status' => 'received']);

        // First write wins: an unauthenticated request must not overwrite an existing signup.
        $this->assertDatabaseCount('signups', 1);
        $this->assertDatabaseHas('signups', ['name' => 'Ada Lovelace', 'email' => 'ada@example.com']);
    }

    public function test_database_failure_returns_a_generic_error_without_leaking_details(): void
    {
        $log = Log::spy();
        Schema::drop('signups');

        $response = $this->postJson('/api/signups', ['name' => 'Ada Lovelace', 'email' => 'ada@example.com'])
            ->assertInternalServerError()
            ->assertExactJson(['message' => 'Server Error']);

        $this->assertStringNotContainsString('ada@example.com', (string) $response->getContent());

        $log->shouldHaveReceived('error')->once()->with(
            'Database query failed.',
            Mockery::on(fn (array $context): bool => $context['sqlstate'] === '42P01'
                && ! str_contains((string) json_encode($context), 'ada@example.com')),
        );
    }

    public function test_only_post_is_routed(): void
    {
        $this->getJson('/api/signups')->assertMethodNotAllowed()->assertJsonStructure(['message']);
    }

    public function test_health_endpoint_responds(): void
    {
        $this->get('/up')->assertOk();
    }
}

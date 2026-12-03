<?php

declare(strict_types=1);

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

final class StoreSignupRequest extends FormRequest
{
    public const int NAME_MAX_LENGTH = 100;

    public const int EMAIL_MAX_LENGTH = 254;

    /**
     * @return array<string, list<string>>
     */
    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:'.self::NAME_MAX_LENGTH, 'not_regex:/\p{Cc}/u'],
            'email' => ['required', 'string', 'max:'.self::EMAIL_MAX_LENGTH, 'email:rfc,strict', 'regex:/@[^@]+\.[^@.]+$/'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'name.required' => 'Enter your name.',
            'name.string' => 'Name must be text.',
            'name.max' => 'Name must be '.self::NAME_MAX_LENGTH.' characters or fewer.',
            'name.not_regex' => 'Name contains characters that are not allowed.',
            'email.required' => 'Enter your email address.',
            'email.string' => 'Email must be text.',
            'email.max' => 'Email must be '.self::EMAIL_MAX_LENGTH.' characters or fewer.',
            'email.email' => 'Enter a valid email address, like name@store.com.',
            'email.regex' => 'Enter a valid email address, like name@store.com.',
        ];
    }

    /**
     * TrimStrings and ConvertEmptyStringsToNull have already run, so whitespace-only
     * values arrive as null and fail "required". Non-string values are left untouched
     * for the "string" rule to reject.
     */
    protected function prepareForValidation(): void
    {
        $name = $this->input('name');
        $email = $this->input('email');

        $this->merge(array_filter([
            'name' => is_string($name) ? preg_replace('/\s+/u', ' ', $name) : null,
            // Lower-casing the local part is technically lossy, but no mainstream mailbox
            // provider treats it as case-sensitive, and it makes uniqueness match user intent.
            'email' => is_string($email) ? mb_strtolower($email) : null,
        ], fn (mixed $value): bool => $value !== null));
    }
}

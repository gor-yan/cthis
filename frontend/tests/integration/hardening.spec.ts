import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';

// HTTP-level hardening of the production image (nginx + PHP-FPM + Laravel), requested from another
// container exactly as a public client would reach it.
const API_URL = process.env['PUBLIC_API_URL'] ?? '';
const NOT_FOUND = { message: 'Not Found' };
const DISCLOSURES = /laravel|symfony|illuminate|exception|stack|trace|sqlstate|\/var\/www|php|nginx|<html/i;

function expectNoDisclosure(response: APIResponse, body: string): void {
  const headers = response.headers();
  expect(headers['x-powered-by'], 'X-Powered-By').toBeUndefined();
  expect(headers['server'] ?? '', 'Server header must not carry a version').not.toMatch(/\d/);
  expect(headers['set-cookie'], 'Set-Cookie').toBeUndefined();
  expect(body).not.toMatch(DISCLOSURES);
}

const SENSITIVE_PATHS = [
  '/.env', '/.env.production', '/.git/config', '/.git/HEAD', '/.dockerignore', '/.reverhost.json',
  '/composer.json', '/composer.lock', '/artisan', '/Dockerfile', '/docker/nginx/http.conf.template',
  '/storage/', '/storage/logs/laravel.log', '/vendor/autoload.php', '/config/app.php', '/routes/api.php',
  '/bootstrap/cache/config.php', '/database/migrations/', '/backup.sql', '/dump.sql.gz', '/index.php.bak',
  '/index.php~', '/phpinfo.php', '/info.php', '/public/index.php', '/index.php/../.env', '/%2e%2e/.env',
  '/up', '/status', '/server-status', '/nginx_status', '/fpm-status', '/healthcheck',
];

for (const path of SENSITIVE_PATHS) {
  test(`${path} is not served`, async ({ request }) => {
    const response = await request.get(`${API_URL}${path}`, { maxRedirects: 0 });
    const body = await response.text();

    expect(response.status()).toBe(404);
    expect(JSON.parse(body)).toEqual(NOT_FOUND);
    expectNoDisclosure(response, body);
  });
}

test('only POST is allowed on the signup route, and TRACE is refused', async ({ request }) => {
  for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
    const response = await request.fetch(`${API_URL}/api/signups`, { method });
    const body = await response.text();
    expect(response.status(), method).toBe(405);
    expect(JSON.parse(body)).toEqual({ message: 'Method Not Allowed' });
    expectNoDisclosure(response, body);
  }

  const trace = await request.fetch(`${API_URL}/`, { method: 'TRACE' });
  expect(trace.status()).toBe(405);
  expect(JSON.parse(await trace.text())).toEqual({ message: 'Method Not Allowed' });
});

test('an oversized body is rejected by nginx with a JSON error', async ({ request }) => {
  const response = await request.post(`${API_URL}/api/signups`, {
    data: { name: 'Big', email: `big-${randomUUID()}@example.com`, padding: 'x'.repeat(20_000) },
  });
  const body = await response.text();

  expect(response.status()).toBe(413);
  expect(JSON.parse(body)).toEqual({ message: 'Content Too Large' });
  expectNoDisclosure(response, body);
});

test('responses carry security headers and no framework identification', async ({ request }) => {
  const responses = [
    await request.post(`${API_URL}/api/signups`, { data: { name: 'Headers', email: `h-${randomUUID()}@example.com` } }),
    await request.post(`${API_URL}/api/signups`, { data: {} }),
    await request.get(`${API_URL}/missing`),
    await request.get(`${API_URL}/.env`),
  ];

  for (const response of responses) {
    const headers = response.headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['content-type']).toMatch(/^application\/json/);
    expectNoDisclosure(response, await response.text());
  }
});

test('client-supplied forwarding headers cannot reset the per-IP rate limit', async ({ request }) => {
  const remaining: number[] = [];
  for (const headers of [
    {},
    { 'CF-Connecting-IP': '198.51.100.1' },
    { 'X-Forwarded-For': '198.51.100.2' },
    { 'X-Real-IP': '198.51.100.3' },
    { Forwarded: 'for=198.51.100.4' },
  ]) {
    const response = await request.post(`${API_URL}/api/signups`, {
      headers,
      data: { name: 'Spoof', email: `spoof-${randomUUID()}@example.com` },
    });
    expect(response.status()).toBe(200);
    remaining.push(Number(response.headers()['x-ratelimit-remaining']));
  }

  // One shared bucket: every request lowers the count. A spoofed identity would reset it upward.
  for (let i = 1; i < remaining.length; i++) {
    expect(remaining[i], `request ${i + 1} of ${remaining.join(', ')}`).toBeLessThan(remaining[i - 1] ?? 0);
  }
});

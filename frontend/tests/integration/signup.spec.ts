import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { LEAD_EVENT, fillSignup, leadEvents, trackCspViolations } from '../support';

// Runs against the production API image and a real PostgreSQL database (see `make test-e2e`).
const API_URL = process.env['PUBLIC_API_URL'] ?? '';
const DATABASE_URL = process.env['E2E_DATABASE_URL'] ?? '';
const uniqueEmail = (): string => `merchant-${randomUUID()}@example.com`;
const successHeading = 'Thanks, your Starter signup went through.';

async function storedSignups(email: string): Promise<{ name: string; email: string }[]> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query<{ name: string; email: string }>(
      'SELECT name, email FROM signups WHERE email = $1',
      [email.toLowerCase()],
    );
    return result.rows;
  } finally {
    await client.end();
  }
}

test('a real signup succeeds through CORS, without navigation, with one event and one stored row', async ({ page }) => {
  const email = uniqueEmail();
  const assertNoViolations = await trackCspViolations(page);
  await page.goto('/#signup');
  const responses: number[] = [];
  page.on('response', (response) => {
    if (response.url() === `${API_URL}/api/signups`) responses.push(response.status());
  });

  await fillSignup(page, '  Integration   Merchant ', email.toUpperCase());
  await page.getByRole('button', { name: 'Start with Starter' }).click();

  await expect(page.getByRole('heading', { name: successHeading })).toBeVisible();
  expect(responses).toEqual([200]);
  expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  expect(await storedSignups(email)).toEqual([{ name: 'Integration Merchant', email }]);
  await assertNoViolations();
});

test('signing up again with the same email looks identical and keeps the first row', async ({ page, request }) => {
  const email = uniqueEmail();
  const first = await request.post(`${API_URL}/api/signups`, { data: { name: 'First', email } });
  expect(first.status()).toBe(200);

  await page.goto('/#signup');
  await fillSignup(page, 'Second', email.toUpperCase());
  await page.getByRole('button', { name: 'Start with Starter' }).click();

  await expect(page.getByRole('heading', { name: successHeading })).toBeVisible();
  expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  expect(await storedSignups(email)).toEqual([{ name: 'First', email }]);
});

test('concurrent identical submissions all succeed and store exactly one row', async ({ request }) => {
  const email = uniqueEmail();
  const responses = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      request.post(`${API_URL}/api/signups`, { data: { name: `Racer ${i}`, email: i % 2 ? email.toUpperCase() : email } }),
    ),
  );

  expect(responses.map((response) => response.status())).toEqual(Array(12).fill(200));
  const bodies = await Promise.all(responses.map((response) => response.text()));
  expect(new Set(bodies)).toEqual(new Set(['{"status":"received"}']));
  expect(await storedSignups(email)).toHaveLength(1);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('native validation blocks an empty submission', async ({ page }) => {
    await page.goto('/#signup');
    await page.getByRole('button', { name: 'Start with Starter' }).click();

    await expect(page).toHaveURL(/localhost:4321/);
    expect(await page.locator('[data-signup-form]').evaluate((form: HTMLFormElement) => form.checkValidity())).toBe(false);
  });

  test('the form still posts to the API and the signup is stored, with no conversion event', async ({ page }) => {
    const email = uniqueEmail();
    await page.goto('/#signup');
    await fillSignup(page, 'No Script', email);
    await page.getByRole('button', { name: 'Start with Starter' }).click();

    await expect(page).toHaveURL(`${API_URL}/api/signups`);
    expect(JSON.parse((await page.locator('body').textContent()) ?? '')).toEqual({ status: 'received' });
    expect(await storedSignups(email)).toEqual([{ name: 'No Script', email }]);
  });
});

test('the API returns a field-level validation contract', async ({ request }) => {
  const response = await request.post(`${API_URL}/api/signups`, {
    data: { name: '   ', email: 'not-an-email' },
    headers: { Accept: 'application/json' },
  });

  expect(response.status()).toBe(422);
  expect(await response.json()).toMatchObject({
    message: expect.any(String),
    errors: {
      name: ['Enter your name.'],
      email: ['Enter a valid email address, like name@store.com.'],
    },
  });
});

test('the API rejects request bodies over 16 KB before they reach PHP', async ({ request }) => {
  const email = uniqueEmail();
  const response = await request.post(`${API_URL}/api/signups`, {
    data: { name: 'Big', email, padding: 'x'.repeat(20_000) },
  });

  expect(response.status()).toBe(413);
  expect(await storedSignups(email)).toEqual([]);
});

test('the API never echoes an unknown origin in CORS headers', async ({ request }) => {
  const response = await request.fetch(`${API_URL}/api/signups`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://attacker.example', 'Access-Control-Request-Method': 'POST' },
  });

  expect(response.headers()['access-control-allow-origin']).not.toBe('https://attacker.example');
  expect(response.headers()['access-control-allow-origin']).not.toBe('*');
});

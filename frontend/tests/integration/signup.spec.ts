import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { LEAD_EVENT, fillSignup, leadEvents, trackCspViolations } from '../support';

// Runs against the production API image and a real PostgreSQL database (see `make test-e2e`).
const API_URL = process.env['PUBLIC_API_URL'] ?? '';
const uniqueEmail = (): string => `merchant-${randomUUID()}@example.com`;

test('a real signup succeeds through CORS, without navigation, with one lead event', async ({ page }) => {
  const assertNoViolations = await trackCspViolations(page);
  await page.goto('/#signup');
  const responses: number[] = [];
  page.on('response', (response) => {
    if (response.url() === `${API_URL}/api/signups`) responses.push(response.status());
  });

  await fillSignup(page, 'Integration Merchant', uniqueEmail());
  await page.getByRole('button', { name: 'Start with Starter' }).click();

  await expect(page.getByRole('heading', { name: 'You’re on the list for Starter.' })).toBeVisible();
  expect(responses).toEqual([200]);
  expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  await assertNoViolations();
});

test('signing up again with the same email looks identical to the first time', async ({ page, request }) => {
  const email = uniqueEmail();
  const first = await request.post(`${API_URL}/api/signups`, { data: { name: 'First', email } });
  expect(first.status()).toBe(200);

  await page.goto('/#signup');
  await fillSignup(page, 'Second', email.toUpperCase());
  await page.getByRole('button', { name: 'Start with Starter' }).click();

  await expect(page.getByRole('heading', { name: 'You’re on the list for Starter.' })).toBeVisible();
  expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
});

test('concurrent identical submissions all receive the same response', async ({ request }) => {
  const email = uniqueEmail();
  const responses = await Promise.all(
    Array.from({ length: 8 }, () => request.post(`${API_URL}/api/signups`, { data: { name: 'Racer', email } })),
  );

  expect(responses.map((response) => response.status())).toEqual(Array(8).fill(200));
  const bodies = await Promise.all(responses.map((response) => response.json()));
  expect(new Set(bodies.map((body) => JSON.stringify(body)))).toEqual(new Set(['{"status":"received"}']));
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

test('the API rejects cross-origin reads from unknown origins', async ({ request }) => {
  const response = await request.fetch(`${API_URL}/api/signups`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://attacker.example', 'Access-Control-Request-Method': 'POST' },
  });

  expect(response.headers()['access-control-allow-origin']).not.toBe('https://attacker.example');
  expect(response.headers()['access-control-allow-origin']).not.toBe('*');
});

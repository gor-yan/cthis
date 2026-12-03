import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { LEAD_EVENT, fillSignup, leadEvents, trackCspViolations } from '../support';

// Post-deployment checks against the public URLs: `make smoke SITE=https://… API=https://…`.
// The signup test creates one real row, which the retention job deletes after 24 hours.
const SITE_URL = (process.env['SMOKE_SITE_URL'] ?? '').replace(/\/$/, '');
const API_URL = (process.env['SMOKE_API_URL'] ?? '').replace(/\/$/, '');

test('the page is served over HTTPS with production metadata', async ({ page, request }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  expect(SITE_URL).toMatch(/^https:\/\//);

  await expect(page.locator('h1')).toHaveText('Sell in 30 languages by Friday', { useInnerText: true });
  expect(await page.locator('link[rel="canonical"]').getAttribute('href')).toBe(`${SITE_URL}/`);
  expect(await page.locator('meta[property="og:url"]').getAttribute('content')).toBe(`${SITE_URL}/`);

  const ogImage = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(ogImage).toBe(`${SITE_URL}/og.png`);
  const image = await request.get(ogImage ?? '');
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toBe('image/png');
  const png = await image.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
});

test('the API answers over HTTPS without public diagnostics, and allows the site origin only', async ({ request }) => {
  expect(API_URL).toMatch(/^https:\/\//);
  // There is no public health endpoint; the signup route's 405 contract proves the app is serving.
  const probe = await request.get(`${API_URL}/api/signups`);
  expect(probe.status()).toBe(405);
  expect(await probe.json()).toEqual({ message: 'Method Not Allowed' });
  expect(probe.headers()['x-powered-by']).toBeUndefined();
  for (const path of ['/up', '/healthcheck', '/.env', '/composer.json']) {
    const response = await request.get(`${API_URL}${path}`);
    expect(response.status(), path).toBe(404);
    expect(await response.json(), path).toEqual({ message: 'Not Found' });
  }

  const preflight = (origin: string) =>
    request.fetch(`${API_URL}/api/signups`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    });
  expect((await preflight(SITE_URL)).headers()['access-control-allow-origin']).toBe(SITE_URL);
  expect((await preflight('https://attacker.example')).headers()['access-control-allow-origin']).not.toBe('https://attacker.example');
});

test('a visitor can sign up on the live site and exactly one lead event is pushed', async ({ page }) => {
  const assertNoViolations = await trackCspViolations(page);
  await page.goto('/#signup');
  await fillSignup(page, 'Smoke Test', `smoke-${randomUUID()}@example.com`);
  await page.getByRole('button', { name: 'Start with Starter' }).click();

  // The first request after idle includes the API's cold start; the form retries for up to 20 s.
  await expect(page.getByRole('heading', { name: 'Thanks, your Starter signup went through.' })).toBeVisible({ timeout: 25_000 });
  expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  await assertNoViolations();
});

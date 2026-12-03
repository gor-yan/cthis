import { expect, test } from '@playwright/test';
import { trackCspViolations } from '../support';

const SITE_URL = process.env['SITE_URL'] ?? '';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('shows the exact headline as the only h1', async ({ page }) => {
  const h1 = page.locator('h1');
  await expect(h1).toHaveCount(1);
  await expect(h1).toHaveText('Sell in 30 languages by Friday', { useInnerText: true });
  expect(await h1.evaluate((element) => element.textContent)).toBe('Sell in 30 languages by Friday');
});

test('presents three benefit blocks, each with a heading and copy', async ({ page }) => {
  const benefits = page.getByRole('region', { name: /Everything a new market needs/ }).locator('[data-benefit]');
  await expect(benefits).toHaveCount(3);
  for (const benefit of await benefits.all()) {
    await expect(benefit.getByRole('heading', { level: 3 })).not.toBeEmpty();
    await expect(benefit.locator('p')).not.toBeEmpty();
  }
});

test('shows the Starter plan at $19/month', async ({ page }) => {
  const plan = page.getByRole('article', { name: 'Starter' });
  await expect(plan.getByRole('heading', { name: 'Starter' })).toBeVisible();
  await expect(plan.locator('[data-plan-price]')).toHaveText('$19/month');
});

test('discloses that this is a demo, at the top of the page and beside the form', async ({ page }) => {
  await expect(page.locator('.demo-banner')).toContainText('Versalo is a fictional product');
  await expect(page.locator('.demo-banner')).toBeInViewport();

  const form = page.locator('[data-signup-form]');
  await expect(form).toHaveAccessibleDescription(/This is a demo\./);
  for (const promise of ['creates no account', 'charges nothing', 'sends no email', 'deleted automatically after 24 hours']) {
    await expect(page.locator('#signup-demo-notice')).toContainText(promise);
  }
});

test('signup form has labelled name and email fields', async ({ page }) => {
  const form = page.locator('[data-signup-form]');
  await expect(form.getByLabel('Your name')).toHaveAttribute('type', 'text');
  await expect(form.getByLabel('Email')).toHaveAttribute('type', 'email');
  await expect(form.getByRole('button', { name: 'Start with Starter' })).toBeVisible();
});

test('publishes complete SEO and Open Graph metadata with absolute URLs', async ({ page }) => {
  const meta = (selector: string) => page.locator(selector).getAttribute('content');
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');

  await expect(page).toHaveTitle('Versalo — Translate your Shopify store into 30 languages');
  expect(await meta('meta[name="description"]')).toMatch(/30 languages/);
  expect(canonical).toBe(`${SITE_URL}/`);
  expect(await meta('meta[property="og:url"]')).toBe(canonical);
  expect(await meta('meta[property="og:title"]')).toBe(await page.title());
  expect(await meta('meta[property="og:description"]')).toBe(await meta('meta[name="description"]'));
  expect(await meta('meta[property="og:image"]')).toBe(`${SITE_URL}/og.png`);
  expect(await meta('meta[name="twitter:card"]')).toBe('summary_large_image');
  expect(await page.locator('html').getAttribute('lang')).toBe('en');
});

test('serves a 1200x630 PNG Open Graph image', async ({ request }) => {
  const response = await request.get('/og.png');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');

  const png = await response.body();
  expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
  expect(png.readUInt32BE(16)).toBe(1200);
  expect(png.readUInt32BE(20)).toBe(630);
});

test('loads with no CSP violations, console errors or failed requests', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('requestfailed', (request) => errors.push(`${request.url()} ${request.failure()?.errorText}`));
  const assertNoViolations = await trackCspViolations(page);

  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);

  await assertNoViolations();
  expect(errors).toEqual([]);
});

test('storefront demo switches language with keyboard-operable radios', async ({ page }) => {
  const demo = page.locator('.demo');
  const title = (locale: string) => demo.locator(`[data-locale="${locale}"] .store__title`);

  await expect(title('en')).toBeVisible();
  await expect(title('de')).toBeHidden();

  await page.getByRole('radio', { name: 'English' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Deutsch' })).toBeChecked();
  await expect(title('de')).toHaveText('Handgedrehter Becher aus Steinzeug');
  await expect(title('en')).toBeHidden();

  await page.getByRole('radio', { name: 'العربية' }).check();
  await expect(title('ar')).toBeVisible();
  await expect(demo.locator('.store')).toHaveCSS('direction', 'rtl');
});

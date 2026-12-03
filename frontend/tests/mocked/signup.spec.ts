import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { LEAD_EVENT, fillSignup, gate, json, leadEvents } from '../support';

const API = '**/api/signups';

async function trackRequests(page: Page): Promise<Request[]> {
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/signups') && request.method() === 'POST') requests.push(request);
  });
  return requests;
}

/** Counts main-frame navigations after the initial load; a reload or form post would increment it. */
function trackNavigations(page: Page): () => number {
  let count = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) count += 1;
  });
  return () => count;
}

const nameInput = (page: Page) => page.getByLabel('Your name');
const emailInput = (page: Page) => page.getByLabel('Email');
const submit = (page: Page) => page.getByRole('button', { name: /Start with Starter|Submitting/ });
const success = (page: Page) => page.getByRole('heading', { name: 'Thanks, your Starter signup went through.' });

test.beforeEach(async ({ page }) => {
  await page.goto('/#signup');
});

test.describe('validation', () => {
  test('empty submission shows both field errors, focuses name and sends nothing', async ({ page }) => {
    const requests = await trackRequests(page);
    await submit(page).click();

    await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(nameInput(page)).toHaveAccessibleDescription('Enter your name.');
    await expect(emailInput(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(emailInput(page)).toHaveAccessibleDescription('Enter your email address.');
    await expect(nameInput(page)).toBeFocused();
    expect(requests).toHaveLength(0);
    expect(await leadEvents(page)).toHaveLength(0);
  });

  test('whitespace-only name is rejected', async ({ page }) => {
    await fillSignup(page, '    ', 'ada@example.com');
    await submit(page).click();

    await expect(page.locator('#signup-name-error')).toHaveText('Enter your name.');
    await expect(nameInput(page)).toBeFocused();
    await expect(emailInput(page)).toHaveAttribute('aria-invalid', 'false');
  });

  for (const email of ['ada', 'ada@', 'ada@example', 'ada@@example.com', 'ada lovelace@example.com', 'ada@example.']) {
    test(`invalid email "${email}" is rejected inline`, async ({ page }) => {
      const requests = await trackRequests(page);
      await fillSignup(page, 'Ada Lovelace', email);
      await submit(page).click();

      await expect(page.locator('#signup-email-error')).toHaveText('Enter a valid email address, like name@store.com.');
      await expect(emailInput(page)).toBeFocused();
      expect(requests).toHaveLength(0);
    });
  }

  test('an error clears once the field is corrected', async ({ page }) => {
    await fillSignup(page, 'Ada', 'nope');
    await submit(page).click();
    await expect(emailInput(page)).toHaveAttribute('aria-invalid', 'true');

    await emailInput(page).fill('ada@example.com');
    await expect(emailInput(page)).toHaveAttribute('aria-invalid', 'false');
    await expect(page.locator('#signup-email-error')).toBeHidden();
  });

  test('server-side field errors are shown on the matching field', async ({ page }) => {
    await page.route(API, (route) =>
      json(route, 422, { message: 'Invalid.', errors: { email: ['Enter a valid email address, like name@store.com.'] } }),
    );
    await fillSignup(page, 'Ada', 'a..b@example.com');
    await submit(page).click();

    await expect(page.locator('#signup-email-error')).toHaveText('Enter a valid email address, like name@store.com.');
    await expect(emailInput(page)).toBeFocused();
    expect(await leadEvents(page)).toHaveLength(0);
  });
});

test.describe('successful signup', () => {
  test('shows success without navigation and pushes exactly one lead event', async ({ page }) => {
    const navigations = trackNavigations(page);
    const requests = await trackRequests(page);
    await page.route(API, (route) => json(route, 200, { status: 'received' }));
    await page.evaluate(() => {
      (window as unknown as { __marker: string }).__marker = 'same-document';
    });

    await fillSignup(page, '  Ada Lovelace  ', ' ada@example.com ');
    await submit(page).click();

    await expect(success(page)).toBeVisible();
    await expect(page.locator('[data-signup-success]')).toBeFocused();
    await expect(page.locator('[data-signup-form]')).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { __marker?: string }).__marker)).toBe('same-document');
    expect(navigations()).toBe(0);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.postDataJSON()).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com' });

    expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
    const dataLayer = await page.evaluate(() => JSON.stringify(window.dataLayer));
    expect(dataLayer).not.toContain('ada@example.com');
    expect(dataLayer).not.toContain('Ada Lovelace');
  });

  test('keeps existing dataLayer entries', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { dataLayer: unknown[] }).dataLayer = [{ event: 'existing', source: 'tag-manager' }];
    });
    await page.reload();
    await page.route(API, (route) => json(route, 200, { status: 'received' }));

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).click();
    await expect(success(page)).toBeVisible();

    expect(await page.evaluate(() => window.dataLayer)).toEqual([{ event: 'existing', source: 'tag-manager' }, LEAD_EVENT]);
  });

  test('can be completed with the keyboard alone', async ({ page }) => {
    await page.route(API, (route) => json(route, 200, { status: 'received' }));

    await nameInput(page).focus();
    await page.keyboard.type('Ada Lovelace');
    await page.keyboard.press('Tab');
    await expect(emailInput(page)).toBeFocused();
    await page.keyboard.type('ada@example.com');
    await page.keyboard.press('Enter');

    await expect(success(page)).toBeVisible();
    expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  });
});

test.describe('duplicate protection', () => {
  test('rapid clicks and Enter presses send one request and one event', async ({ page }) => {
    const requests = await trackRequests(page);
    const response = gate();
    await page.route(API, async (route) => {
      await response.wait;
      await json(route, 200, { status: 'received' });
    });

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).dblclick();
    // force: Playwright refuses to click aria-disabled buttons; a person can, which is what is under test.
    await submit(page).click({ force: true });
    await emailInput(page).press('Enter');
    await emailInput(page).press('Enter');
    response.release();

    await expect(success(page)).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  });

  test('slow API shows a busy state, then succeeds once', async ({ page }) => {
    const response = gate();
    await page.route(API, async (route) => {
      await response.wait;
      await json(route, 200, { status: 'received' });
    });

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).click();

    await expect(submit(page)).toHaveText('Submitting…');
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('[data-signup-form]')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('status')).toHaveText('Submitting your signup…');
    expect(await leadEvents(page)).toHaveLength(0);

    response.release();
    await expect(success(page)).toBeVisible();
    expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  });
});

/** Freezes the page clock so only runFor() advances time; real seconds never count toward timers. */
async function freezeClock(page: Page): Promise<void> {
  await page.clock.install();
  await page.reload();
  await page.clock.pauseAt(Date.now() + 60_000);
}

/** Answers successive signup requests with the given handlers; the last one repeats. */
async function respondInSequence(page: Page, handlers: ((route: Route) => Promise<void>)[]): Promise<void> {
  let call = 0;
  await page.route(API, (route) => {
    const handler = handlers[Math.min(call, handlers.length - 1)];
    call += 1;
    return handler ? handler(route) : route.abort();
  });
}

const unavailable = (retryAfter?: string) => (route: Route) =>
  route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: '{"message":"Service Unavailable"}',
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Retry-After',
      ...(retryAfter === undefined ? {} : { 'Retry-After': retryAfter }),
    },
  });
const networkError = (route: Route) => route.abort('connectionreset');
const received = (route: Route) => json(route, 200, { status: 'received' });

// Retry timing (backoff, Retry-After, the 20 s budget) is unit-tested in tests/unit/retry.test.ts.
// These tests cover the browser behaviour on the real clock; each recovery waits one 1 s backoff.
test.describe('cold start retries', () => {
  for (const [label, firstAttempt] of [
    ['a 503 while the API wakes', unavailable()],
    ['a network error (a 503 page without CORS headers)', networkError],
  ] as const) {
    test(`${label} is retried automatically and then succeeds with one event`, async ({ page }) => {
      const requests = await trackRequests(page);
      await respondInSequence(page, [firstAttempt, received]);

      await fillSignup(page, 'Ada', 'ada@example.com');
      await submit(page).click();

      await expect(page.getByRole('status')).toHaveText('The service is starting up. Still trying…');
      await expect(submit(page)).toHaveAttribute('aria-disabled', 'true');
      await expect(success(page)).toBeVisible();
      expect(requests).toHaveLength(2);
      expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
      await expect(page.getByRole('alert')).toBeHidden();
    });
  }

  test('a Retry-After beyond the 20 s budget gives up at once, with no event', async ({ page }) => {
    const requests = await trackRequests(page);
    await respondInSequence(page, [unavailable('60')]);

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).click();

    await expect(page.getByRole('alert')).toHaveText('Versalo is temporarily unavailable. Please try again in a moment.');
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'false');
    expect(requests).toHaveLength(1);
    expect(await leadEvents(page)).toHaveLength(0);
  });

  test('clicks and Enter presses during a backoff wait do not start a second submission', async ({ page }) => {
    const requests = await trackRequests(page);
    await respondInSequence(page, [unavailable(), received]);

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).click();
    await expect(page.getByRole('status')).toHaveText('The service is starting up. Still trying…');

    await submit(page).click({ force: true });
    await emailInput(page).press('Enter');

    await expect(success(page)).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  });
});

test.describe('failures', () => {
  for (const [status, message] of [
    [400, 'Something went wrong on our side. Please try again.'],
    [500, 'Something went wrong on our side. Please try again.'],
    [429, 'Too many attempts. Please wait a minute, then try again.'],
  ] as const) {
    test(`HTTP ${status} is not retried, shows an error and fires no event`, async ({ page }) => {
      const requests = await trackRequests(page);
      await page.route(API, (route) => json(route, status, { message: 'Error' }));

      await fillSignup(page, 'Ada', 'ada@example.com');
      await submit(page).click();

      await expect(page.getByRole('alert')).toHaveText(message);
      await expect(page.locator('[data-signup-form]')).toBeVisible();
      await expect(page.locator('[data-signup-form]')).toHaveAttribute('aria-busy', 'false');
      expect(requests).toHaveLength(1);
      expect(await leadEvents(page)).toHaveLength(0);
    });
  }

  test('a request that never answers times out at the 20 s budget, fires no event, and can be retried', async ({ page }) => {
    await freezeClock(page);
    const requests = await trackRequests(page);
    await page.route(API, () => gate().wait, { times: 1 });

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).click();
    await expect(submit(page)).toHaveText('Submitting…');

    await page.clock.runFor(19_999);
    await expect(submit(page)).toHaveText('Submitting…');
    await page.clock.runFor(1);

    await expect(page.getByRole('alert')).toHaveText('The request took too long. Please try again.');
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'false');
    expect(requests).toHaveLength(1);
    expect(await leadEvents(page)).toHaveLength(0);

    await page.route(API, received);
    await submit(page).click();

    await expect(success(page)).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(await leadEvents(page)).toEqual([LEAD_EVENT]);
  });

  for (const [label, body, contentType] of [
    ['an empty JSON object', '{}', 'application/json'],
    ['a different status value', '{"status":"ok"}', 'application/json'],
    ['an HTML page', '<!doctype html><title>Welcome</title>', 'text/html'],
  ] as const) {
    test(`HTTP 200 with ${label} is not treated as a signup`, async ({ page }) => {
      await page.route(API, (route) =>
        route.fulfill({ status: 200, contentType, body, headers: { 'Access-Control-Allow-Origin': '*' } }),
      );

      await fillSignup(page, 'Ada', 'ada@example.com');
      await submit(page).click();

      await expect(page.getByRole('alert')).toHaveText('Something went wrong on our side. Please try again.');
      await expect(page.locator('[data-signup-form]')).toBeVisible();
      await expect(success(page)).toBeHidden();
      expect(await leadEvents(page)).toHaveLength(0);
    });
  }

  test('an oversized-request rejection (413 HTML from nginx) shows a generic error', async ({ page }) => {
    await page.route(API, (route) =>
      route.fulfill({ status: 413, contentType: 'text/html', body: '<html><body>413 Request Entity Too Large</body></html>', headers: { 'Access-Control-Allow-Origin': '*' } }),
    );

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).click();

    await expect(page.getByRole('alert')).toHaveText('Something went wrong on our side. Please try again.');
    expect(await leadEvents(page)).toHaveLength(0);
  });

  test('malformed 422 body falls back to a generic error', async ({ page }) => {
    await page.route(API, (route) => route.fulfill({ status: 422, body: 'not json', headers: { 'Access-Control-Allow-Origin': '*' } }));

    await fillSignup(page, 'Ada', 'ada@example.com');
    await submit(page).click();

    await expect(page.getByRole('alert')).toHaveText('Something went wrong on our side. Please try again.');
    expect(await leadEvents(page)).toHaveLength(0);
  });
});

import { expect, type Page, type Route } from '@playwright/test';

export const LEAD_EVENT = { event: 'generate_lead', plan: 'starter' };

export function leadEvents(page: Page): Promise<unknown[]> {
  return page.evaluate(() =>
    window.dataLayer.filter(
      (entry) => typeof entry === 'object' && entry !== null && (entry as { event?: unknown }).event === 'generate_lead',
    ),
  );
}

/** Fails the test if any CSP violation is reported, e.g. an inline block missing its hash. */
export async function trackCspViolations(page: Page): Promise<() => Promise<void>> {
  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as { __cspViolations: string[] }).__cspViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(`${event.effectiveDirective}: ${event.blockedURI || 'inline'}`);
    });
  });
  return async () => {
    const violations = await page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations);
    expect(violations).toEqual([]);
  };
}

export async function fillSignup(page: Page, name: string, email: string): Promise<void> {
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
}

export function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body),
  });
}

/** A response the test releases explicitly, so "while the request is in flight" never depends on timing. */
export function gate(): { wait: Promise<void>; release: () => void } {
  let release = (): void => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

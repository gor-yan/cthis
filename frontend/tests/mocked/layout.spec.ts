import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: 'small phone', width: 320, height: 640 },
  { name: 'assessment phone', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'laptop', width: 1280, height: 800 },
  { name: 'desktop', width: 1680, height: 1050 },
];

for (const viewport of VIEWPORTS) {
  test(`no horizontal overflow at ${viewport.width}px (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);

    // Every locale variant of the demo is measured, not only the visible one.
    for (const locale of ['en', 'de', 'fr', 'ja', 'ar']) {
      await page.locator(`.demo input[value="${locale}"]`).check({ force: true });

      const overflow = await page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        const offenders = [...document.querySelectorAll<HTMLElement>('body *')]
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && (rect.right > width + 0.5 || rect.left < -0.5);
          })
          .filter((element) => !element.closest('.visually-hidden, .skip-link'))
          .map((element) => `${element.tagName.toLowerCase()}.${element.className}`);
        return { scrollWidth: document.documentElement.scrollWidth, width, offenders };
      });

      expect(overflow.offenders, `elements outside the viewport (${locale})`).toEqual([]);
      expect(overflow.scrollWidth, `document scroll width (${locale})`).toBeLessThanOrEqual(overflow.width);
    }
  });
}

const TAB_ORDER_MOBILE = [
  'Skip to content',
  'Versalo home',
  'Get started',
  'Start for $19/month',
  'See how the week goes',
  'English',
  'Choose Starter',
  'Your name',
  'Email',
  'Start with Starter',
];
// The two secondary nav links are hidden below 40rem.
const TAB_ORDER_DESKTOP = [...TAB_ORDER_MOBILE.slice(0, 2), 'How it works', 'Pricing', ...TAB_ORDER_MOBILE.slice(2)];

for (const [width, expected] of [
  [390, TAB_ORDER_MOBILE],
  [1280, TAB_ORDER_DESKTOP],
] as const) {
  test(`keyboard reaches every control in order with a visible focus outline at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');

    const visited: string[] = [];
    for (let step = 0; step < expected.length; step++) {
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        if (!element || element === document.body) return null;
        const label = element instanceof HTMLInputElement ? element.labels?.[0]?.textContent : null;
        const name = (element.getAttribute('aria-label') ?? label ?? element.textContent ?? '').trim().replace(/\s+/g, ' ');
        // Demo radios are visually replaced by their sibling chip, which carries the focus style.
        const styled = element.matches('.demo__option input') ? element.nextElementSibling ?? element : element;
        const style = getComputedStyle(styled);
        return { name, outlineStyle: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth) };
      });

      expect(focus, `Tab ${step + 1} left focus on the page body`).not.toBeNull();
      if (!focus) return;
      expect(focus.outlineStyle, `focus outline on "${focus.name}"`).not.toBe('none');
      expect(focus.outlineWidth, `focus outline on "${focus.name}"`).toBeGreaterThanOrEqual(2);
      visited.push(focus.name);
    }

    expect(visited).toEqual(expected);
  });
}

// Guards the test environment itself: without real Arabic and Japanese fonts, screenshots and
// overflow checks of the demo would measure a fallback font no visitor ever sees.
for (const [locale, family] of [
  ['ar', 'Noto Sans Arabic'],
  ['ja', 'Noto Sans CJK JP'],
] as const) {
  test(`demo ${locale} text is rendered with ${family}, not a fallback font`, async ({ page }) => {
    await page.goto('/');
    await page.locator(`.demo input[value="${locale}"]`).check({ force: true });

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    for (const selector of [`.store__copy[data-locale="${locale}"] .store__title`, `.store__copy[data-locale="${locale}"] .store__stock`]) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      const families = fonts.map((font) => font.familyName);
      expect(families, selector).toContain(family);
      expect(families.filter((name) => /FreeMono|FreeSerif|Unifont|IPA/.test(name)), selector).toEqual([]);
    }
  });
}

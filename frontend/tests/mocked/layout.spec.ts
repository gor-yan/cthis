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

test('focus is always visible while tabbing through the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  for (let step = 0; step < 14; step++) {
    await page.keyboard.press('Tab');
    const outline = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      const target = element.matches('.demo__option input') ? element.nextElementSibling ?? element : element;
      const style = getComputedStyle(target);
      return { tag: element.tagName, style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
    });
    if (outline === null) continue;
    expect(outline.style, `focus outline on ${outline.tag}`).not.toBe('none');
    expect(outline.width, `focus outline on ${outline.tag}`).toBeGreaterThanOrEqual(2);
  }
});

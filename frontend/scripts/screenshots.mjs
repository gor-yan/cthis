// Captures review screenshots of the production build: run via `make screenshots`.
import { chromium } from '@playwright/test';

const baseUrl = process.argv[2] ?? 'http://localhost:4321/';
const viewports = [
  { name: 'desktop', width: 1440, height: 900, scale: 1 },
  { name: 'mobile-390', width: 390, height: 844, scale: 2 },
];

const browser = await chromium.launch();
try {
  for (const { name, width, height, scale } of viewports) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    await page.goto(baseUrl);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `test-results/screenshots/${name}-full.png`, fullPage: true });
    await page.screenshot({ path: `test-results/screenshots/${name}-fold.png` });
    await page.close();
  }
} finally {
  await browser.close();
}

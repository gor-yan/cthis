// Captures review screenshots of the production build in dist/: run via `make screenshots`.
import { chromium } from '@playwright/test';
import { preview } from 'astro';

const viewports = [
  { name: 'desktop', width: 1440, height: 900, scale: 1 },
  { name: 'mobile-390', width: 390, height: 844, scale: 2 },
];

// Resolves only once the server is listening, so no readiness polling or sleep is needed.
const server = await preview({ logLevel: 'error', server: { host: '127.0.0.1', port: 4322 } });
const browser = await chromium.launch();
try {
  for (const { name, width, height, scale } of viewports) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `test-results/screenshots/${name}-full.png`, fullPage: true });
    await page.screenshot({ path: `test-results/screenshots/${name}-fold.png` });
    for (const locale of ['ar', 'ja']) {
      await page.locator(`.demo input[value="${locale}"]`).check({ force: true });
      await page.locator('.demo').screenshot({ path: `test-results/screenshots/${name}-demo-${locale}.png` });
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.stop();
}

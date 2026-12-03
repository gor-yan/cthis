// Renders the committed social image and touch icon: `node scripts/render-images.mjs`.
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(new URL('./og-image.html', import.meta.url).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'public/og.png' });

  const icon = await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8');
  await page.setViewportSize({ width: 180, height: 180 });
  await page.setContent(`<body style="margin:0">${icon.replace('<svg ', '<svg width="180" height="180" ')}</body>`);
  await page.screenshot({ path: 'public/apple-touch-icon.png' });
} finally {
  await browser.close();
}

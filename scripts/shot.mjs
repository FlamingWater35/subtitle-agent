import { firefox } from 'playwright';
import { mkdir } from 'node:fs/promises';

const outDir = 'docs/screenshots';
await mkdir(outDir, { recursive: true });

const browser = await firefox.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

await page.addInitScript(() => window.localStorage.clear());
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/launcher.png` });

await page.getByRole('button', { name: /Open the demo project/i }).click();
await page.waitForSelector('canvas.stage__jassub');
await page.waitForTimeout(900);
await page.screenshot({ path: `${outDir}/workspace.png` });

await page.locator('.topbar .icon-btn[aria-label="Settings"]').click();
await page.waitForSelector('.modal');
await page.waitForTimeout(250);
await page.screenshot({ path: `${outDir}/settings.png` });

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
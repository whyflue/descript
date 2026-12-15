import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';

const URL = process.env.DESCRIPT_DEMO_URL ?? 'http://127.0.0.1:4173/';
await mkdir('demo/qa', { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
for (const [width, height] of [[1024, 800], [820, 700], [640, 700], [480, 700]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForSelector('.cm-editor .cm-line');
  await page.waitForTimeout(500);
  const metrics = await page.evaluate(() => {
    const bar = document.querySelector('.descript-toolbar').getBoundingClientRect();
    return {
      bar: { x: Math.round(bar.x), width: Math.round(bar.width), right: Math.round(bar.right) },
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
  console.log(width, metrics);
  await page.screenshot({ path: `demo/qa/responsive-${width}.png` });
  await page.close();
}
await browser.close();

import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';

const URL = process.env.DESCRIPT_DEMO_URL ?? 'http://127.0.0.1:4173/';
await mkdir('demo/qa', { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(URL, { waitUntil: 'load' });
await page.waitForSelector('.cm-editor .cm-line');
await page.waitForTimeout(400);

// select annotation 0 then draw a rectangle
await page.keyboard.press('r');
const stage = await page.locator('.stage').boundingBox();
await page.mouse.move(stage.x + 460, stage.y + 300);
await page.mouse.down();
await page.mouse.move(stage.x + 640, stage.y + 390, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(250);

// draw text
await page.keyboard.press('t');
await page.mouse.click(stage.x + 300, stage.y + 500);
await page.waitForTimeout(250);
await page.locator('.inline-text-editor').fill('QA text annotation');
await page.locator('.inline-text-editor').press('Control+Enter');
await page.waitForTimeout(350);

console.log(await page.evaluate(() => {
  const app = window.__descriptDemo;
  const selected = app.annotations.find((a) => a.id === app.selectedId);
  const overlay = app.overlay;
  const rect = selected ? overlay.rectFor(selected) : null;
  const handles = [...document.querySelectorAll('.selection-handle')].map((el) => {
    const r = el.getBoundingClientRect();
    return { cls: el.getAttribute('class'), x: Math.round(r.x), y: Math.round(r.y) };
  });
  return {
    selectedId: app.selectedId,
    selectedKind: selected?.kind,
    selectedText: selected?.text,
    rect,
    handles,
    annotations: app.annotations.map((a) => ({ kind: a.kind, id: a.id, text: a.text, x: a.x, y: a.y, w: a.width, h: a.height, line: a.anchor.line })),
    editorRect: app.editor.view.contentDOM.getBoundingClientRect().toJSON(),
  };
}));
await page.screenshot({ path: 'demo/qa/inspect.png' });
await browser.close();

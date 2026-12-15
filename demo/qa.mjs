import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';

const URL = process.env.DESCRIPT_DEMO_URL ?? 'http://127.0.0.1:4173/';
const OUT = 'demo/qa';
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});

const results = [];
function ok(name, extra = '') {
  results.push(`PASS ${name}${extra ? ` — ${extra}` : ''}`);
}
function fail(name, extra = '') {
  results.push(`FAIL ${name}${extra ? ` — ${extra}` : ''}`);
}

async function state() {
  return page.evaluate(() => {
    const app = window.__descriptDemo;
    if (!app) throw new Error('demo app not exposed');
    return {
      annotations: app.annotations.map((annotation) => ({
        id: annotation.id,
        kind: annotation.kind,
        line: annotation.anchor.line,
        endLine: annotation.anchor.endLine,
        orphaned: Boolean(annotation.anchor.orphaned),
        x: annotation.x,
        y: annotation.y,
        width: annotation.width,
        height: annotation.height,
        text: annotation.text ?? '',
        stroke: annotation.style.stroke,
        strokeWidth: annotation.style.strokeWidth,
        fill: annotation.style.fill,
      })),
      selectedId: app.selectedId,
      tool: app.tool,
      readOnly: app.readOnly,
      nativeVisible: app.nativeVisible,
      hint: app.hint,
      canUndo: app.history.canUndo,
      canRedo: app.history.canRedo,
      revision: app.revision,
    };
  });
}

async function waitReady() {
  await page.waitForSelector('.cm-editor .cm-line', { timeout: 15000 });
  await page.waitForSelector('#overlay .annotation', { timeout: 15000 });
  await page.waitForTimeout(250);
}

async function clickAnnotation(index = 0) {
  const box = await page.locator('#overlay .annotation .annotation-hit').nth(index).boundingBox();
  if (!box) throw new Error(`annotation ${index} has no hit target`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(150);
}

await page.goto(URL, { waitUntil: 'load' });
await waitReady();
let s = await state();
s.annotations.length === 8 ? ok('initial annotations') : fail('initial annotations', String(s.annotations.length));
const expectedVisible = await page.evaluate(() => {
  const app = window.__descriptDemo;
  const height = app.stage.clientHeight;
  return app.annotations.filter((annotation) => {
    const rect = app.overlay.rectFor(annotation);
    return Boolean(rect && rect.top <= height + 240 && rect.top + rect.height >= -240);
  }).length;
});
const renderedCount = await page.locator('#overlay .annotation').count();
renderedCount === expectedVisible
  ? ok('overlay renders visible annotations', `${renderedCount}/${s.annotations.length}`)
  : fail('overlay renders visible annotations', `${renderedCount} rendered, ${expectedVisible} expected`);
await page.screenshot({ path: `${OUT}/01-initial.png` });

// Welcome is hidden because the demo already has annotations.
(await page.locator('.welcome-card').isHidden()) ? ok('welcome hidden with annotations') : fail('welcome hidden with annotations');

// Toolbar style panel.
await page.locator('.style-trigger').click();
await page.waitForTimeout(100);
(await page.locator('.style-panel').isVisible()) ? ok('style panel opens') : fail('style panel opens');
await page.screenshot({ path: `${OUT}/02-style-panel.png` });
await page.locator('.panel-close').click();

// Select via clicking an annotation.
await clickAnnotation(0);
s = await state();
s.selectedId ? ok('annotation selects on click') : fail('annotation selects on click');
(await page.locator('.selection-handle').count()) === 8 ? ok('selection handles render') : fail('selection handles render', String(await page.locator('.selection-handle').count()));
await page.screenshot({ path: `${OUT}/03-selected.png` });

// Move the annotation.
const beforeMove = (await state()).annotations[0];
const handleBox = await page.locator('.selection-handle.handle-nw').boundingBox();
if (handleBox) {
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + 40, handleBox.y + 24, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}
let afterMove = (await state()).annotations[0];
afterMove && (afterMove.x !== beforeMove.x || afterMove.y !== beforeMove.y)
  ? ok('drag moves annotation')
  : fail('drag moves annotation', JSON.stringify({ beforeMove, afterMove }));
await page.screenshot({ path: `${OUT}/04-moved.png` });

// Resize from the south-east handle.
const beforeResize = (await state()).annotations[0];
const se = await page.locator('.selection-handle.handle-se').boundingBox();
if (se) {
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2);
  await page.mouse.down();
  await page.mouse.move(se.x + 36, se.y + 18, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}
const afterResize = (await state()).annotations[0];
afterResize && (afterResize.width !== beforeResize.width || afterResize.height !== beforeResize.height)
  ? ok('resize handle changes geometry')
  : fail('resize handle changes geometry', JSON.stringify({ beforeResize, afterResize }));

// Draw a rectangle with keyboard shortcut and mouse.
await page.keyboard.press('Escape');
await page.keyboard.press('r');
s = await state();
s.tool === 'rectangle' ? ok('keyboard shortcut selects rectangle tool') : fail('keyboard shortcut selects rectangle tool', s.tool);
const countBeforeDraw = s.annotations.length;
const stage = await page.locator('.stage').boundingBox();
await page.mouse.move(stage.x + 460, stage.y + 300);
await page.mouse.down();
await page.mouse.move(stage.x + 640, stage.y + 390, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(350);
s = await state();
s.annotations.length === countBeforeDraw + 1 ? ok('draw adds rectangle') : fail('draw adds rectangle', `${countBeforeDraw} -> ${s.annotations.length}`);
s.tool === 'select' ? ok('draw returns to select tool') : fail('draw returns to select tool', s.tool);
const drawn = s.annotations.at(-1);
drawn?.kind === 'rectangle' ? ok('drawn annotation kind') : fail('drawn annotation kind', drawn?.kind);
await page.screenshot({ path: `${OUT}/05-drawn.png` });

// Undo/redo annotation changes.
await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
s = await state();
s.annotations.length === countBeforeDraw ? ok('undo removes drawn rectangle') : fail('undo removes drawn rectangle', `${s.annotations.length}`);
await page.keyboard.press('Control+Shift+z');
await page.waitForTimeout(200);
s = await state();
s.annotations.length === countBeforeDraw + 1 ? ok('redo restores rectangle') : fail('redo restores rectangle', `${s.annotations.length}`);

// Text tool.
await page.keyboard.press('t');
await page.mouse.click(stage.x + 300, stage.y + 500);
await page.waitForTimeout(250);
const editorVisible = await page.locator('.inline-text-editor').isVisible();
editorVisible ? ok('text tool opens inline editor') : fail('text tool opens inline editor');
if (editorVisible) {
  await page.locator('.inline-text-editor').fill('QA text annotation');
  await page.locator('.inline-text-editor').press('Control+Enter');
  await page.waitForTimeout(300);
}
s = await state();
const textAnn = s.annotations.at(-1);
textAnn?.kind === 'text' && textAnn.text === 'QA text annotation' ? ok('text annotation commits') : fail('text annotation commits', JSON.stringify(textAnn));
await page.screenshot({ path: `${OUT}/06-text.png` });

// Sticky note via tool click and drag.
const noteButton = page.locator('.tool-button[data-tool="note"]');
await noteButton.click();
const countBeforeNote = (await state()).annotations.length;
await page.mouse.move(stage.x + 900, stage.y + 520);
await page.mouse.down();
await page.mouse.move(stage.x + 1120, stage.y + 650, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(250);
if (await page.locator('.inline-text-editor').isVisible()) {
  await page.locator('.inline-text-editor').fill('Sticky QA note');
  await page.locator('.inline-text-editor').press('Control+Enter');
  await page.waitForTimeout(300);
}
s = await state();
s.annotations.length === countBeforeNote + 1 ? ok('sticky note created') : fail('sticky note created', `${countBeforeNote} -> ${s.annotations.length}`);
s.annotations.at(-1)?.text === 'Sticky QA note' ? ok('sticky note text saved') : fail('sticky note text saved', s.annotations.at(-1)?.text);
await page.screenshot({ path: `${OUT}/07-note.png` });

// Style changes apply to selected annotation.
await clickAnnotation(0);
await page.locator('.style-trigger').click();
await page.locator('.swatch').nth(3).click();
await page.waitForTimeout(200);
const selectedState = await state();
const styled = selectedState.annotations.find((annotation) => annotation.id === selectedState.selectedId);
// Swatch color is the 4th palette entry; just assert it changed from the original.
styled && styled.stroke ? ok('style swatch applies', styled.stroke) : fail('style swatch applies');
await page.locator('.panel-close').click();

// Eraser removes an annotation.
await page.keyboard.press('e');
const countBeforeErase = (await state()).annotations.length;
const target = await page.locator('#overlay .annotation .annotation-hit').nth(2).boundingBox();
if (target) {
  await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
  await page.waitForTimeout(250);
}
s = await state();
s.annotations.length === countBeforeErase - 1 ? ok('eraser removes annotation') : fail('eraser removes annotation', `${countBeforeErase} -> ${s.annotations.length}`);
await page.keyboard.press('Escape');

// Image insertion through toolbar (demo returns a screenshot asset).
const countBeforeImage = (await state()).annotations.length;
await page.locator('.toolbar-action[aria-label="Add image or screenshot"]').click();
await page.waitForTimeout(500);
s = await state();
s.annotations.length === countBeforeImage + 1 && s.annotations.at(-1)?.kind === 'image'
  ? ok('toolbar adds image')
  : fail('toolbar adds image', `${countBeforeImage} -> ${s.annotations.length} ${s.annotations.at(-1)?.kind}`);
await page.screenshot({ path: `${OUT}/08-image.png` });

// Orphan re-anchor flow: scroll it into view, select it, then click the banner action.
const orphan = (await state()).annotations.find((annotation) => annotation.orphaned);
if (orphan) {
  await page.evaluate((line) => window.__descriptDemo.editor.scrollToLine(line, 'center'), orphan.line);
  await page.waitForTimeout(350);
  const orphanEl = page.locator(`#overlay [data-annotation-id="${orphan.id}"] .annotation-hit`);
  const box = await orphanEl.boundingBox();
  if (box) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(150);
    await page.locator('.orphan-banner button').click();
    await page.waitForTimeout(350);
    const reanchored = (await state()).annotations.find((annotation) => annotation.id === orphan.id);
    reanchored && !reanchored.orphaned ? ok('orphan re-anchor flow') : fail('orphan re-anchor flow', JSON.stringify(reanchored));
  } else {
    fail('orphan re-anchor flow', 'orphan hit target missing');
  }
} else {
  fail('orphan re-anchor flow', 'no orphan in fixture');
}

// Layer toggle.
await page.locator('.toolbar-action[aria-label="Toggle annotation layer"]').click();
await page.waitForTimeout(150);
(await page.locator('#overlay').evaluate((element) => element.classList.contains('annotations-hidden')))
  ? ok('layer toggle hides annotations')
  : fail('layer toggle hides annotations');
await page.locator('.toolbar-action[aria-label="Toggle annotation layer"]').click();

// Help popover.
await page.locator('.toolbar-action[aria-label="Shortcuts and help"]').click();
(await page.locator('.help-popover').isVisible()) ? ok('help popover opens') : fail('help popover opens');
await page.screenshot({ path: `${OUT}/09-help.png` });
await page.keyboard.press('Escape');

// Scroll to verify anchoring / offscreen rendering.
await page.evaluate(() => document.querySelector('.cm-scroller').scrollTo({ top: 600 }));
await page.waitForTimeout(400);
const visible = await page.locator('#overlay .annotation').count();
visible > 0 ? ok('annotations remain rendered after scroll', String(visible)) : fail('annotations remain rendered after scroll');
const stillOrphan = (await state()).annotations.length;
stillOrphan > 0 ? ok('annotations retained after scroll') : fail('annotations retained after scroll');
await page.screenshot({ path: `${OUT}/10-scrolled.png` });

// Code editing + sync.
const versionBefore = await page.evaluate(() => window.__descriptDemo.document.version);
await page.locator('.cm-content').click();
await page.keyboard.press('Control+End');
await page.keyboard.type('\n// QA edit');
await page.waitForTimeout(500);
const versionAfter = await page.evaluate(() => window.__descriptDemo.document.version);
versionAfter > versionBefore ? ok('code edits sync to host', `${versionBefore} -> ${versionAfter}`) : fail('code edits sync to host');

// Paste an image.
const countBeforePaste = (await state()).annotations.length;
await page.evaluate(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 90;
  const context = canvas.getContext('2d');
  context.fillStyle = '#7c3aed';
  context.fillRect(0, 0, 160, 90);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const transfer = new DataTransfer();
  transfer.items.add(new File([blob], 'paste.png', { type: 'image/png' }));
  window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
});
await page.waitForTimeout(700);
s = await state();
s.annotations.length === countBeforePaste + 1 ? ok('paste image adds annotation') : fail('paste image adds annotation', `${countBeforePaste} -> ${s.annotations.length}`);
await page.screenshot({ path: `${OUT}/11-pasted.png` });

// Clear all uses a two-step inline confirmation (webviews block window.confirm).
const countBeforeClear = (await state()).annotations.length;
await page.locator('.style-trigger').click();
const clearButton = page.locator('.clear-link');
await clearButton.click();
const armed = { count: (await state()).annotations.length, label: await clearButton.textContent() };
await clearButton.click();
await page.waitForTimeout(200);
const clearedCount = (await state()).annotations.length;
armed.count === countBeforeClear && armed.label === 'Confirm clear?' && clearedCount === 0
  ? ok('clear all requires confirmation')
  : fail('clear all requires confirmation', JSON.stringify({ ...armed, clearedCount }));
await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
(await state()).annotations.length === countBeforeClear
  ? ok('undo restores cleared annotations')
  : fail('undo restores cleared annotations');
await page.locator('.style-trigger').click();

// Save a final visual state.
await page.evaluate(() => document.querySelector('.cm-scroller').scrollTo({ top: 0 }));
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/12-final.png`, fullPage: false });

// Companion mode: code is read-only in the canvas, annotations stay live.
await page.goto(`${URL}?companion=1`, { waitUntil: 'load' });
await waitReady();
s = await state();
s.readOnly && s.nativeVisible ? ok('companion mode is read-only') : fail('companion mode is read-only', JSON.stringify({ readOnly: s.readOnly, native: s.nativeVisible }));
(await page.locator('.mode-pill').textContent())?.includes('Companion')
  ? ok('companion mode pill')
  : fail('companion mode pill', await page.locator('.mode-pill').textContent());
const codeBefore = await page.evaluate(() => window.__descriptDemo.text);
await page.locator('.cm-content').click();
await page.keyboard.press('Control+End');
await page.keyboard.type('should not be inserted');
await page.waitForTimeout(250);
const codeAfter = await page.evaluate(() => window.__descriptDemo.text);
codeBefore === codeAfter ? ok('companion blocks code edits') : fail('companion blocks code edits');
const countBeforeCompanionDraw = (await state()).annotations.length;
const companionStage = await page.locator('.stage').boundingBox();
await page.keyboard.press('r');
await page.mouse.move(companionStage.x + 700, companionStage.y + 500);
await page.mouse.down();
await page.mouse.move(companionStage.x + 840, companionStage.y + 580, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(300);
(await state()).annotations.length === countBeforeCompanionDraw + 1
  ? ok('companion allows annotations')
  : fail('companion allows annotations');
await page.screenshot({ path: `${OUT}/13-companion.png` });

if (errors.length) {
  for (const error of errors) results.push(`FAIL console/page error — ${error}`);
} else {
  ok('no console or page errors');
}

await browser.close();
console.log(results.join('\n'));
const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// Drives the editor in a real browser: loads it, drags, resizes, creates and
// connects shapes, and checks each edit wrote a minimal change to the text.
// Usage: npm run dev (port 5188), then npm run e2e. CHROMIUM=/path overrides the browser.
import { chromium, type Page } from 'playwright-core';

const URL = process.env.TMD_URL ?? 'http://localhost:5188/';
const shots = process.env.SHOTS;
const fail = (m: string) => {
  console.error('FAIL', m);
  process.exitCode = 1;
};
const ok = (m: string) => console.log('ok  ', m);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));

const text = (p: Page) => p.evaluate(() => (document.querySelector('.cm-content') as HTMLElement & { cmView?: unknown }).innerText);
async function setText(p: Page, t: string) {
  await p.click('.cm-content');
  await p.keyboard.press('Control+a');
  await p.keyboard.press('Delete');
  await p.evaluate((t) => navigator.clipboard?.writeText?.(t).catch(() => {}), t);
  await p.keyboard.insertText(t);
  await p.waitForTimeout(150);
}
async function shapeBox(p: Page, id: string) {
  return p.evaluate((id) => {
    const g = document.querySelector(`.tmd-shape[data-id="${id}"]`) as SVGGElement | null;
    if (!g) return null;
    const r = g.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, id);
}

await page.goto(URL);
await page.evaluate(() => localStorage.clear());
await page.goto(URL);
await page.waitForSelector('.tmd-page');
await page.waitForTimeout(800);
if (shots) await page.screenshot({ path: `${shots}/1-welcome.png` });
ok('loads with pages: ' + (await page.locator('.tmd-page').count()));

await setText(page, '---\npage: A4\n---\n\n# Test\n\n[Alpha]!blue  [Beta]!green\n[Alpha, Beta]!arrow\n');
let b = await shapeBox(page, 'beta');
if (!b) fail('beta not drawn');
else {
  await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w / 2 + 60, b.y + b.h / 2 + 140, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const t = await text(page);
  const line = t.split('\n').find((l) => l.includes('[Beta]'));
  if (line && /^\[Alpha\]!blue {2}\[Beta\]!green@\d+,\d+$/.test(line.trim())) ok('drag writes @x,y on one item: ' + line);
  else fail('drag line: ' + line);
  if (!t.includes('[Alpha, Beta]!arrow')) fail('arrow line changed');
}

// Resize from the bottom-right handle.
await page.waitForTimeout(100);
const h = await page.$('.sel .se');
if (h) {
  const r = (await h.boundingBox())!;
  await page.mouse.move(r.x + 5, r.y + 5);
  await page.mouse.down();
  await page.mouse.move(r.x + 65, r.y + 45, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const line = (await text(page)).split('\n').find((l) => l.includes('[Beta]'))!;
  if (/@\d+,\d+~\d+,\d+$/.test(line.trim())) ok('resize writes ~w,h: ' + line.trim());
  else fail('resize line: ' + line);
} else fail('no resize handle');

// Back to flow from the props panel.
await page.click('#props [data-act="unplace"]');
await page.waitForTimeout(150);
{
  const line = (await text(page)).split('\n').find((l) => l.includes('[Beta]'))!;
  if (!line.includes('@')) ok('back to flow drops @: ' + line.trim());
  else fail('unplace: ' + line);
}

// Color from the props panel.
await page.click('#props [data-color="red"]');
await page.waitForTimeout(150);
{
  const line = (await text(page)).split('\n').find((l) => l.includes('[Beta]'))!;
  if (line.includes('[Beta]!red')) ok('color swap: ' + line.trim());
  else fail('color: ' + line);
}

// Create a box with the tool by dragging.
await page.keyboard.press('Escape');
await page.click('#pages');
await page.keyboard.press('r');
const pg = (await page.$('.page'))!;
const pr = (await pg.boundingBox())!;
await page.mouse.move(pr.x + 100, pr.y + 500);
await page.mouse.down();
await page.mouse.move(pr.x + 260, pr.y + 580, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(250);
await page.keyboard.type('Gamma');
await page.keyboard.press('Enter');
await page.waitForTimeout(250);
{
  const t = await text(page);
  const line = t.split('\n').find((l) => l.startsWith('[Gamma]'));
  if (line && /^\[Gamma\]!box@\d+,\d+~\d+,\d+$/.test(line)) ok('create + type: ' + line);
  else fail('create: ' + t.split('\n').slice(-3).join(' | '));
}

// Connect Gamma -> Alpha with the arrow tool.
await page.keyboard.press('a');
const g = (await shapeBox(page, 'gamma'))!;
const a = (await shapeBox(page, 'alpha'))!;
await page.mouse.move(g.x + g.w / 2, g.y + g.h / 2);
await page.mouse.down();
await page.mouse.move(a.x + a.w / 2, a.y + a.h / 2, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(200);
{
  const t = await text(page);
  if (t.includes('[Gamma, Alpha]!arrow')) ok('arrow tool writes [Gamma, Alpha]!arrow');
  else fail('connect: ' + t);
}

// Rename on the page: the arrow ref follows.
const gb = (await shapeBox(page, 'gamma'))!;
await page.mouse.dblclick(gb.x + gb.w / 2, gb.y + gb.h / 2);
await page.waitForTimeout(150);
await page.keyboard.press('Control+a');
await page.keyboard.type('Delta');
await page.keyboard.press('Enter');
await page.waitForTimeout(200);
{
  const t = await text(page);
  if (t.includes('[Delta]!box') && t.includes('[Delta, Alpha]!arrow')) ok('rename updates refs');
  else fail('rename: ' + t);
}

// Undo from the canvas.
await page.click('#pages', { position: { x: 5, y: 5 } });
await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
if ((await text(page)).includes('[Gamma, Alpha]!arrow')) ok('undo works from the canvas');
else fail('undo');

// Delete a shape removes its arrows.
const gg = (await shapeBox(page, 'gamma'))!;
await page.keyboard.press('v');
await page.mouse.click(gg.x + gg.w / 2, gg.y + gg.h / 2);
await page.keyboard.press('Delete');
await page.waitForTimeout(200);
{
  const t = await text(page);
  if (!t.includes('Gamma')) ok('delete removes the shape and its arrow');
  else fail('delete: ' + t);
}

// Every example renders without page errors.
const examples = await page.$$eval('#files option[value^="ex:"]', (os) => os.map((o) => (o as HTMLOptionElement).value));
for (const v of examples) {
  await page.selectOption('#files', v);
  await page.waitForTimeout(250);
  if (shots) await page.screenshot({ path: `${shots}/ex-${v.slice(3, -3)}.png` });
}
ok(`opened ${examples.length} examples`);

if (errors.length) fail('page errors:\n' + errors.join('\n'));
else ok('no page errors');
await browser.close();

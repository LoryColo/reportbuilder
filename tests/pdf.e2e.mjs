// End-to-end test of the builder's PDF button (no emulators needed). Run from tests/:
//   node pdf.e2e.mjs fixtures/example-report.zip
// It imports the report, clicks PDF, catches the print() call and checks the page that would be printed.
// With SHOTS set, it also saves that page as report.pdf and the first page as pdf-page1.png.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };
const site = await new Promise(r => { const s = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!p.startsWith(ROOT)) { res.writeHead(404); return res.end(); }
  try { const d = readFileSync(p); res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); res.end(d); }
  catch { res.writeHead(404); res.end(); }
}); s.listen(8813, '127.0.0.1', () => r(s)); });

const browser = await chromium.launch();
let passed = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  // Runs in every frame, the print iframe included: record what print() would print.
  await ctx.addInitScript(() => { window.print = () => { const d = document; top.__printed = { html: d.documentElement.outerHTML, title: d.title,
    hiddenPanels: d.querySelectorAll('[role=tabpanel][hidden]').length, panels: d.querySelectorAll('[role=tabpanel]').length,
    labels: [...d.querySelectorAll('.pr-tab')].map(x => x.textContent), iframes: d.querySelectorAll('iframe').length,
    links: [...d.querySelectorAll('.vlink a')].map(a => a.href), closed: d.querySelectorAll('details:not([open])').length,
    brokenImgs: [...d.images].filter(i => /^(blob|data):/.test(i.src) && (!i.complete || !i.naturalWidth)).map(i => i.src.slice(0, 60)), scripts: d.querySelectorAll('script').length }; }; });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto('http://localhost:8813/');
  await page.locator('#fimp').setInputFiles(path.resolve(process.argv[2] || 'fixtures/example-report.zip'));
  await page.locator('#toast', { hasText: 'Report imported' }).waitFor();
  // The fixture has YouTube videos only: give one round a Twitch VOD too.
  await page.evaluate(() => { const i = [...document.querySelectorAll('input[data-k$=".video"]')].pop(); i.value = 'https://www.twitch.tv/videos/2345678901'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('#bpdf');
  await page.waitForFunction(() => top.__printed, null, { timeout: 20000 });
  const p = await page.evaluate(() => top.__printed);

  assert.ok(p.panels > 1, 'has round panels'); assert.equal(p.hiddenPanels, 0, 'every round is shown'); passed++; console.log('ok - all round tabs are printed');
  assert.equal(p.labels.length, p.panels, 'each round is labelled'); passed++; console.log('ok - each round has its tab name as a label');
  assert.equal(p.iframes, 0); assert.ok(p.links.some(u => u.startsWith('https://www.twitch.tv/videos/'))); assert.ok(p.links.some(u => u.startsWith('https://youtu.be/')));
  passed++; console.log('ok - videos become links');
  assert.equal(p.closed, 0); assert.equal(p.scripts, 0); passed++; console.log('ok - sections open, no scripts');
  assert.deepEqual(p.brokenImgs, []); passed++; console.log('ok - all report images (sprites, badges, cover) loaded; external ones are blocked in this test');
  assert.match(p.title, /^[a-z0-9-]+$/); passed++; console.log('ok - title is the file name: ' + p.title);
  assert.equal(await page.locator('#printframe').count() <= 1, true);
  assert.deepEqual(errors, []); passed++; console.log('ok - no page errors');

  if (process.env.SHOTS) {
    // Same rendering as "Save as PDF": print media, A4. Images are blob URLs of the builder, so print from a builder-origin page.
    const out = process.env.SHOTS;
    const pdfPage = await ctx.newPage(); await pdfPage.addInitScript(() => { window.print = () => {}; });
    await pdfPage.goto('http://localhost:8813/'); await pdfPage.locator('#fimp').setInputFiles(path.resolve(process.argv[2] || 'fixtures/example-report.zip'));
    await pdfPage.locator('#toast', { hasText: 'Report imported' }).waitFor();
    await pdfPage.click('#bpdf'); await pdfPage.waitForFunction(() => document.getElementById('printframe'));
    await pdfPage.waitForFunction(() => document.getElementById('bpdf').textContent === 'PDF');
    const html = await pdfPage.evaluate(() => document.getElementById('printframe').contentDocument.documentElement.outerHTML);
    await pdfPage.evaluate(h => { document.open(); document.write(h); document.close(); }, html);
    await pdfPage.waitForLoadState('load');
    writeFileSync(`${out}/report.pdf`, await pdfPage.pdf({ format: 'A4', preferCSSPageSize: true }));
    execFileSync('pdftoppm', ['-png', '-r', '80', '-f', '1', '-l', '2', `${out}/report.pdf`, `${out}/pdf-page`]);
    console.log('saved', `${out}/report.pdf`);
  }
} finally { await browser.close(); site.close(); }
console.log(`${passed} passed`);

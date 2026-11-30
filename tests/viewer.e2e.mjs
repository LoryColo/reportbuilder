// End-to-end test of view/ against the Firebase emulators and a local stand-in for the
// Worker's /frame. Run from tests/:
//   npx firebase emulators:exec --only firestore,auth --project reportbuilder-b6498 "node viewer.e2e.mjs <report.zip>"
// The zip is one exported with "Download for GitHub (.zip)".
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const PROJECT = 'reportbuilder-b6498';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const OUT = process.env.SHOTS || '/tmp';

// --- tiny zip reader (stored + deflate) ---
function unzip(buf) {
  let e = buf.length - 22; while (buf.readUInt32LE(e) !== 0x06054b50) e--;
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = {};
  for (let i = 0; i < n; i++) {
    const m = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nl).toString(); p += 46 + nl + xl + cl;
    const st = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), raw = buf.subarray(st, st + cs);
    out[name] = m === 8 ? inflateRawSync(raw) : raw;
  }
  return out;
}

// --- Firestore emulator REST helpers (Bearer owner bypasses rules) ---
const val = v => typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { integerValue: String(v) } : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { nullValue: null };
async function put(docPath, obj) {
  const r = await fetch(`${FS}/${docPath}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, val(v)])) }) });
  assert.ok(r.ok, await r.text());
}
async function publish(slug, card, report) {
  const json = JSON.stringify(report), size = 800000, chunks = [];
  for (let i = 0; i < json.length; i += size) chunks.push(json.slice(i, i + size));
  await put(`published/${slug}`, { owner: 'alice', title: card.title, subtitle: card.subtitle || '', access: card.access, campaignId: card.campaignId || null, campaignName: card.campaignName || null, tierName: card.tierName || null, minCents: card.minCents ?? 0, chunks: chunks.length, updatedAt: 1 });
  for (let i = 0; i < chunks.length; i++) await put(`published/${slug}/content/${i}`, { data: chunks[i] });
}

// Unsigned custom token: accepted by the Auth emulator only.
function customToken(uid, claims) {
  const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b({ alg: 'none', typ: 'JWT' })}.${b({ iss: 'x@x', sub: 'x@x', aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid, claims })}.`;
}

// --- static servers: the site (viewer) and the stand-in frame on another origin ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };
function serve(port, handler) { return new Promise(r => { const s = http.createServer(handler); s.listen(port, '127.0.0.1', () => r(s)); }); }
const site = await serve(8811, (req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!p.startsWith(ROOT)) { res.writeHead(404); return res.end(); }
  try { const d = readFileSync(p); res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); res.end(d); }
  catch { res.writeHead(404); res.end(); }
});
const { framePage } = await import(path.join(process.env.WORKER_SRC || path.join(ROOT, 'worker', 'src'), 'index.js'));
const frame = await serve(8812, (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': 'frame-ancestors http://localhost:8811' }); res.end(framePage(['http://localhost:8811'])); });

// Rules from the repo.
{
  const r = await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') }] } }) });
  assert.ok(r.ok, await r.text());
}

const files = unzip(readFileSync(process.argv[2]));
const images = {};
for (const [n, d] of Object.entries(files)) if (n.startsWith('images/')) images[n] = `data:image/${n.endsWith('.webp') ? 'webp' : 'png'};base64,${d.toString('base64')}`;
const report = { v: 1, html: files['index.html'].toString(), images };
const title = /<title>([^<]*)<\/title>/.exec(report.html)[1];
await publish('pub', { title, access: 'public' }, report);
await publish('pat', { title, access: 'patreon', campaignId: 'c9', campaignName: 'NeilVGC', tierName: 'Gold', minCents: 500 }, report);
await publish('inv', { title, access: 'emails' }, report);

const browser = await chromium.launch();
let passed = 0;
async function check(name, fn) { const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } }); const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  if (process.env.DEBUG) { page.on('console', m => console.log('  console:', m.type(), m.text().slice(0, 300))); page.on('requestfailed', r => console.log('  failed:', r.url().slice(0, 120), r.failure()?.errorText)); }
  await page.addInitScript(() => { window.REPORTS_AUTH_URL = 'http://127.0.0.1:8812'; });
  // Offline runs: FIREBASE_SHIM points to local builds of the gstatic SDK files.
  if (process.env.FIREBASE_SHIM) await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(process.env.FIREBASE_SHIM, path.basename(new URL(r.request().url()).pathname))) }));
  try { await fn(page); assert.deepEqual(errors, []); passed++; console.log(`ok - ${name}`); } catch (e) { if (process.env.DEBUG) console.log('  gate:', await page.locator('#gate').innerText().catch(() => '')); throw e; } finally { await ctx.close(); } }
const url = (s, hash = '') => `http://localhost:8811/view/?r=${s}&emu=1${hash}`;
const inFrame = page => page.frameLocator('#frame');

await check('public report renders in the cross-origin frame, no protections', async page => {
  await page.goto(url('pub'));
  await inFrame(page).locator('h1').first().waitFor({ timeout: 20000 });
  assert.equal(await page.title(), title);
  assert.equal(await inFrame(page).locator('#wm-overlay').count(), 0);
  assert.ok(await inFrame(page).locator('pre').count() > 0, 'pokepaste stays text when public');
  const imgs = await inFrame(page).locator('img[src^="data:image"]').count();
  assert.ok(imgs > 5, `images inlined (${imgs})`);
  await page.screenshot({ path: `${OUT}/viewer-public.png` });
});

await check('patron-only report: gate for anonymous visitors, no content leaked', async page => {
  const contentRequests = [];
  page.on('request', r => { if (r.url().includes('content')) contentRequests.push(r.url()); });
  await page.goto(url('pat'));
  await page.getByText('Log in with Patreon').waitFor();
  assert.match(await page.locator('#gate').innerText(), /patrons of NeilVGC \(tier “Gold” or higher\)/);
  const href = await page.getByText('Log in with Patreon').getAttribute('href');
  assert.ok(href.startsWith('http://127.0.0.1:8812/patreon/login?return='), href);
  assert.equal(await page.locator('#frame').count(), 0);
  await page.screenshot({ path: `${OUT}/viewer-gate.png` });
});

await check('patron below the tier is refused with a clear message', async page => {
  await page.goto(url('pat', '#ct=' + customToken('patreon:7', { patreon: { c9: 300 }, patreon_name: 'Low Tier' })));
  await page.getByText('is not an active patron').waitFor();
  assert.ok(!(await page.evaluate(() => location.hash)), 'token removed from the address bar');
});

await check('active patron sees the report: team as images, invisible marks, no visible watermark', async page => {
  await page.goto(url('pat', '#ct=' + customToken('patreon:42', { patreon: { c9: 500 }, patreon_name: 'Test Patron' })));
  const f = inFrame(page);
  await f.locator('h1').first().waitFor({ timeout: 20000 });
  await f.locator('canvas').first().waitFor({ state: 'attached' });
  assert.equal(await f.locator('pre').count(), 0, 'pokepastes replaced');
  assert.ok(await f.locator('canvas').count() >= 1);
  assert.equal(await f.locator('#wm-overlay').count(), 0, 'no visible watermark');
  const text = await f.locator('body').evaluate(b => b.textContent);
  assert.match(text, /‍[​‌]{32}‍/, 'zero-width mark present');
  const sel = await f.locator('body').evaluate(b => getComputedStyle(b).userSelect);
  assert.equal(sel, 'none');
  const ctx = await f.locator('body').evaluate(b => { const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); b.dispatchEvent(ev); return ev.defaultPrevented; });
  assert.equal(ctx, true, 'right click blocked');
  const canReachParent = await f.locator('body').evaluate(() => { try { return !!parent.document; } catch { return false; } });
  assert.equal(canReachParent, false, 'report cannot touch the viewer page');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/viewer-patron.png` });
  const c = f.locator('canvas').first();
  await c.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/viewer-patron-team.png` });
});

await check('invite-only report asks for Google sign-in', async page => {
  await page.goto(url('inv'));
  await page.getByText('Sign in with Google').waitFor();
});

await check('unknown or malformed link', async page => {
  await page.goto(url('nope'));
  await page.getByText('Report not found').waitFor();
  await page.goto('http://localhost:8811/view/?r=Bad_Slug&emu=1');
  await page.getByText('Report not found').waitFor();
});

await browser.close(); site.close(); frame.close();
console.log(`\n${passed} passed`);

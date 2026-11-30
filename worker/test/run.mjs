// Prova il Worker in Node con fetch di Patreon simulato. Uso: node test/run.mjs
import assert from 'node:assert/strict';
import worker, { summarize } from '../src/index.js';

const env = { PATREON_CLIENT_ID: 'cid', PATREON_CLIENT_SECRET: 'csecret', STATE_SECRET: 'state-secret-123' };
const identity = {
  data: { id: 'u1', type: 'user', attributes: { full_name: 'Test Patron' }, relationships: { memberships: { data: [{ id: 'm1', type: 'member' }, { id: 'm2', type: 'member' }] } } },
  included: [
    { id: 'm1', type: 'member', attributes: { patron_status: 'active_patron', currently_entitled_amount_cents: 500 }, relationships: { campaign: { data: { id: 'c9', type: 'campaign' } }, currently_entitled_tiers: { data: [{ id: 't5', type: 'tier' }] } } },
    { id: 'm2', type: 'member', attributes: { patron_status: 'former_patron', currently_entitled_amount_cents: 0 }, relationships: { campaign: { data: { id: 'c7', type: 'campaign' } }, currently_entitled_tiers: { data: [] } } },
    { id: 'c9', type: 'campaign', attributes: { vanity: 'someoneelse' } },
    { id: 'c7', type: 'campaign', attributes: { url: 'https://www.patreon.com/other' } },
    { id: 't5', type: 'tier', attributes: { title: 'Gold <b>' } },
  ],
};
let seen = [];
globalThis.fetch = async (u, init = {}) => {
  const s = String(u); seen.push(s);
  if (s === 'https://www.patreon.com/api/oauth2/token') {
    const b = new URLSearchParams(init.body);
    assert.equal(b.get('client_secret'), 'csecret'); assert.equal(b.get('code'), 'abc');
    assert.equal(b.get('redirect_uri'), 'https://w.example/patreon/callback');
    return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
  }
  if (s.startsWith('https://www.patreon.com/api/oauth2/v2/identity?')) {
    assert.equal(init.headers.Authorization, 'Bearer at');
    assert.match(s, /include=memberships%2Cmemberships.campaign/);
    return new Response(JSON.stringify(identity), { status: 200 });
  }
  throw new Error('unexpected fetch ' + s);
};
const call = (path, headers = {}) => worker.fetch(new Request('https://w.example' + path, { headers }), env);

// summarize
const s = summarize(identity);
assert.deepEqual(s.memberships[0], { campaignId: 'c9', campaign: 'someoneelse', status: 'active_patron', cents: 500, tiers: [{ id: 't5', title: 'Gold <b>' }] });
assert.equal(s.memberships[1].campaign, 'https://www.patreon.com/other');

// login redirect
const r1 = await call('/patreon/login');
assert.equal(r1.status, 302);
const loc = new URL(r1.headers.get('Location'));
assert.equal(loc.origin + loc.pathname, 'https://www.patreon.com/oauth2/authorize');
assert.equal(loc.searchParams.get('scope'), 'identity identity.memberships');
const state = loc.searchParams.get('state');
const nonce = /pa_nonce=([^;]+)/.exec(r1.headers.get('Set-Cookie'))[1];
assert.ok(r1.headers.get('Set-Cookie').includes('HttpOnly; Secure'));

// callback without matching cookie -> refused, no Patreon call
seen = [];
assert.equal((await call(`/patreon/callback?code=abc&state=${state}`)).status, 400);
assert.equal((await call(`/patreon/callback?code=abc&state=${state}`, { Cookie: 'pa_nonce=other' })).status, 400);
assert.equal((await call(`/patreon/callback?code=abc&state=${state.slice(0, -2)}xx`, { Cookie: `pa_nonce=${nonce}` })).status, 400);
assert.equal(seen.length, 0);

// good callback
const r2 = await call(`/patreon/callback?code=abc&state=${state}`, { Cookie: `pa_nonce=${nonce}` });
const html = await r2.text();
assert.equal(r2.status, 200, html);
assert.match(html, /Test Patron/); assert.match(html, /someoneelse/); assert.match(html, /active_patron/);
assert.match(html, /Gold &lt;b&gt;/); assert.ok(!html.includes('Gold <b>'));
assert.match(html, /<strong>2<\/strong>/);

// missing secrets
assert.equal((await worker.fetch(new Request('https://w.example/'), {})).status, 500);
console.log('ok - 6 checks passed');

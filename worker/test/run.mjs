// Tests the Worker in Node with a simulated Patreon. Run: node test/run.mjs
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import worker, { summarize, safeReturn, patronClaims, customToken, framePage } from '../src/index.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const sa = { client_email: 'reports-auth@p.iam.gserviceaccount.com', private_key_id: 'kid1', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
const VIEW = 'https://lorycolo.github.io/reportbuilder/view/?r=abc';
const env = { PATREON_CLIENT_ID: 'cid', PATREON_CLIENT_SECRET: 'csecret', STATE_SECRET: 'state-secret-123', FIREBASE_SA_KEY: JSON.stringify(sa) };
const identity = {
  data: { id: 'u1', type: 'user', attributes: { full_name: 'Test Patron' }, relationships: { memberships: { data: [{ id: 'm1', type: 'member' }, { id: 'm2', type: 'member' }] } } },
  included: [
    { id: 'm1', type: 'member', attributes: { patron_status: 'active_patron', currently_entitled_amount_cents: 500 }, relationships: { campaign: { data: { id: 'c9', type: 'campaign' } }, currently_entitled_tiers: { data: [{ id: 't5', type: 'tier' }] } } },
    { id: 'm2', type: 'member', attributes: { patron_status: 'former_patron', currently_entitled_amount_cents: 0 }, relationships: { campaign: { data: { id: 'c7', type: 'campaign' } }, currently_entitled_tiers: { data: [] } } },
    { id: 'c9', type: 'campaign', attributes: { vanity: 'someoneelse' } },
    { id: 'c7', type: 'campaign', attributes: { url: 'https://www.patreon.com/other' } },
    { id: 't5', type: 'tier', attributes: { title: 'Gold' } },
  ],
};
let seen = [], tokenOk = true;
globalThis.fetch = async (u, init = {}) => {
  const s = String(u); seen.push(s);
  if (s === 'https://www.patreon.com/api/oauth2/token') {
    const b = new URLSearchParams(init.body);
    assert.equal(b.get('client_secret'), 'csecret'); assert.equal(b.get('code'), 'abc');
    assert.equal(b.get('redirect_uri'), 'https://w.example/patreon/callback');
    return new Response(JSON.stringify({ access_token: 'at' }), { status: tokenOk ? 200 : 401 });
  }
  if (s.startsWith('https://www.patreon.com/api/oauth2/v2/identity?')) {
    assert.equal(init.headers.Authorization, 'Bearer at');
    assert.match(s, /include=memberships%2Cmemberships.campaign/);
    return new Response(JSON.stringify(identity), { status: 200 });
  }
  throw new Error('unexpected fetch ' + s);
};
const call = (path, headers = {}, e = env) => worker.fetch(new Request('https://w.example' + path, { headers }), e);
const decode = p => JSON.parse(Buffer.from(p, 'base64url').toString());
let n = 0; const ok = name => { n++; console.log(`ok - ${name}`); };

// summarize / patronClaims
const s = summarize(identity);
assert.deepEqual(s.memberships[0], { campaignId: 'c9', campaign: 'someoneelse', status: 'active_patron', cents: 500, tiers: [{ id: 't5', title: 'Gold' }] });
assert.deepEqual(patronClaims(s), { patreon: { c9: 500 }, patreon_name: 'Test Patron' });
ok('only active memberships become claims');

// safeReturn
const origins = ['https://lorycolo.github.io'];
assert.equal(safeReturn(VIEW + '#x', origins), VIEW);
assert.equal(safeReturn('https://evil.example/view/', origins), null);
assert.equal(safeReturn('https://lorycolo.github.io.evil.example/', origins), null);
assert.equal(safeReturn('javascript:alert(1)', origins), null);
assert.equal(safeReturn(null, origins), null);
ok('return url limited to allowed origins');

// customToken: verifiable RS256 JWT with the claims Firebase expects
{
  const t = await customToken(env.FIREBASE_SA_KEY, 'patreon:u1', { patreon: { c9: 500 } }, 1000);
  const [h, b, sig] = t.split('.');
  assert.deepEqual(decode(h), { alg: 'RS256', typ: 'JWT', kid: 'kid1' });
  const body = decode(b);
  assert.equal(body.iss, sa.client_email); assert.equal(body.sub, sa.client_email);
  assert.equal(body.aud, 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit');
  assert.equal(body.exp - body.iat, 3600); assert.equal(body.uid, 'patreon:u1');
  assert.deepEqual(body.claims, { patreon: { c9: 500 } });
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(sig, 'base64url')));
}
ok('custom token signed with the service account key');

// login: refuses foreign return urls, redirects to Patreon otherwise
assert.equal((await call('/patreon/login')).status, 400);
assert.equal((await call('/patreon/login?return=' + encodeURIComponent('https://evil.example/'))).status, 400);
const r1 = await call('/patreon/login?return=' + encodeURIComponent(VIEW));
assert.equal(r1.status, 302);
const loc = new URL(r1.headers.get('Location'));
assert.equal(loc.origin + loc.pathname, 'https://www.patreon.com/oauth2/authorize');
assert.equal(loc.searchParams.get('scope'), 'identity identity.memberships');
const state = loc.searchParams.get('state');
const nonce = /pa_nonce=([^;]+)/.exec(r1.headers.get('Set-Cookie'))[1];
assert.ok(r1.headers.get('Set-Cookie').includes('HttpOnly; Secure'));
ok('login redirects to Patreon with a signed state');

// callback without matching cookie or with a tampered state -> refused, no Patreon call
seen = [];
assert.equal((await call(`/patreon/callback?code=abc&state=${state}`)).status, 400);
assert.equal((await call(`/patreon/callback?code=abc&state=${state}`, { Cookie: 'pa_nonce=other' })).status, 400);
assert.equal((await call(`/patreon/callback?code=abc&state=${state.slice(0, -2)}xx`, { Cookie: `pa_nonce=${nonce}` })).status, 400);
{ // swap in another return url, keep the signature
  const [a, b, , d] = state.split('.');
  const forged = [a, b, Buffer.from('https://lorycolo.github.io/other/').toString('base64url'), d].join('.');
  assert.equal((await call(`/patreon/callback?code=abc&state=${forged}`, { Cookie: `pa_nonce=${nonce}` })).status, 400);
}
assert.equal(seen.length, 0);
ok('callback refuses foreign or tampered logins');

// good callback -> back to the viewer with a token in the fragment
const r2 = await call(`/patreon/callback?code=abc&state=${state}`, { Cookie: `pa_nonce=${nonce}` });
assert.equal(r2.status, 302);
const back = r2.headers.get('Location');
assert.ok(back.startsWith(VIEW + '#ct='), back);
assert.match(r2.headers.get('Set-Cookie'), /pa_nonce=; Max-Age=0/);
const body = decode(decodeURIComponent(back.split('#ct=')[1]).split('.')[1]);
assert.equal(body.uid, 'patreon:u1');
assert.deepEqual(body.claims, { patreon: { c9: 500 }, patreon_name: 'Test Patron' });
ok('callback returns a token for the active memberships');

// cancelled / failed logins go back with a readable error
assert.ok((await call(`/patreon/callback?error=access_denied&state=${state}`, { Cookie: `pa_nonce=${nonce}` })).headers.get('Location').startsWith(VIEW + '#err='));
tokenOk = false;
assert.match((await call(`/patreon/callback?code=abc&state=${state}`, { Cookie: `pa_nonce=${nonce}` })).headers.get('Location'), /#err=Patreon%20did%20not%20accept/);
tokenOk = true;
ok('errors return to the viewer');

// /frame: embeddable only by allowed origins, accepts content only from them
{
  const r = await call('/frame', {}, {});
  assert.equal(r.headers.get('Content-Security-Policy'), 'frame-ancestors https://lorycolo.github.io');
  const r2 = await call('/frame', {}, { ALLOWED_ORIGINS: 'https://a.example, https://b.example' });
  assert.equal(r2.headers.get('Content-Security-Policy'), 'frame-ancestors https://a.example https://b.example');
  assert.match(framePage(['https://a.example']), /var ok=\["https:\/\/a.example"\]/);
}
ok('frame locked to the viewer origins');

// missing secrets
assert.equal((await call('/', {}, {})).status, 200);
assert.equal((await call('/patreon/login?return=' + encodeURIComponent(VIEW), {}, { ...env, FIREBASE_SA_KEY: '' })).status, 500);
ok('login refused until every secret is set');

console.log(`\n${n} passed`);

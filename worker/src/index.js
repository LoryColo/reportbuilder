// Login Worker for the report viewer.
//   /patreon/login?return=<viewer url>  -> Patreon OAuth
//   /patreon/callback                    -> reads the patron's active memberships, signs a Firebase
//                                           custom token {patreon: {campaignId: cents}} and sends the
//                                           browser back to <viewer url>#ct=<token>
//   /patreon/campaigns?return=<builder>  -> creator login for the builder: sends back the creator's
//                                           campaigns and tiers as <builder>#pc=<base64url JSON>
//   /frame                               -> isolated frame the viewer renders reports into
// Stores nothing. Secrets: PATREON_CLIENT_ID, PATREON_CLIENT_SECRET, STATE_SECRET, FIREBASE_SA_KEY.

const AUTHORIZE = 'https://www.patreon.com/oauth2/authorize';
const TOKEN = 'https://www.patreon.com/api/oauth2/token';
const IDENTITY = 'https://www.patreon.com/api/oauth2/v2/identity';
const SCOPES = { p: 'identity identity.memberships', c: 'identity campaigns' };
const CAMPAIGNS = 'https://www.patreon.com/api/oauth2/v2/campaigns';
const STATE_TTL = 600; // secondi

const enc = new TextEncoder();
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

// state = <nonce>.<expiry>.<return url, base64url>.<mode>.<signature>
// mode p: patron login for the viewer; mode c: creator login for the builder.
async function makeState(secret, now, ret, mode = 'p') {
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const body = `${nonce}.${now + STATE_TTL}.${b64url(enc.encode(ret))}.${mode}`;
  return { nonce, state: `${body}.${await hmac(secret, body)}` };
}

// Returns { ret, mode } when the state is valid, else null.
async function checkState(secret, state, cookieNonce, now) {
  const [nonce, exp, ret, mode, sig] = String(state || '').split('.');
  if (!nonce || !exp || !ret || !SCOPES[mode] || !sig || nonce !== cookieNonce) return null;
  if (Number(exp) < now) return null;
  const good = await hmac(secret, `${nonce}.${exp}.${ret}.${mode}`);
  if (good.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff !== 0) return null;
  return { ret: new TextDecoder().decode(Uint8Array.from(atob(ret.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))), mode };
}

// Only viewer pages on an allowed origin may receive a token.
export function safeReturn(raw, origins) {
  try {
    const u = new URL(raw);
    if (!origins.includes(u.origin)) return null;
    u.hash = '';
    return u.toString();
  } catch { return null; }
}

// Claims for Firebase: only active patrons, amount currently entitled per campaign.
export function patronClaims(summary) {
  const patreon = {};
  for (const m of summary.memberships) {
    if (m.status === 'active_patron' && m.campaignId) patreon[m.campaignId] = Number(m.cents) || 0;
  }
  return { patreon, patreon_name: String(summary.user.name || '').slice(0, 60) };
}

const pemToDer = pem => Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), c => c.charCodeAt(0));

// Firebase custom token, signed with the service account key (RS256).
export async function customToken(saJson, uid, claims, now) {
  const sa = typeof saJson === 'string' ? JSON.parse(saJson) : saJson;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const part = o => b64url(enc.encode(JSON.stringify(o)));
  const head = part({ alg: 'RS256', typ: 'JWT', kid: sa.private_key_id });
  const body = part({
    iss: sa.client_email, sub: sa.client_email,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: now, exp: now + 3600, uid, claims,
  });
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

const cookie = (req, name) => {
  const m = (req.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
};

function page(title, body, status = 200, extra = {}) {
  return new Response(`<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:32px auto;padding:0 16px;color:#1b1b1f}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px 8px;text-align:left;font-size:14px}a.btn{display:inline-block;background:#c8102e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none}code{background:#f2f2f5;padding:1px 4px;border-radius:4px}</style>
</head><body>${body}</body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...extra } });
}

// Estrae dalla risposta JSON:API di /identity le iscrizioni con campagna e tier.
export function summarize(identity) {
  const inc = identity.included || [];
  const find = (type, id) => inc.find(x => x.type === type && x.id === id);
  const memberRefs = identity.data?.relationships?.memberships?.data || [];
  return {
    user: { id: identity.data?.id, name: identity.data?.attributes?.full_name || '' },
    memberships: memberRefs.map(ref => {
      const m = find('member', ref.id) || { attributes: {}, relationships: {} };
      const campRef = m.relationships?.campaign?.data;
      const camp = campRef ? find('campaign', campRef.id) : null;
      const tiers = (m.relationships?.currently_entitled_tiers?.data || []).map(t => {
        const tier = find('tier', t.id);
        return { id: t.id, title: tier?.attributes?.title || '' };
      });
      return {
        campaignId: campRef?.id || null,
        campaign: camp?.attributes?.vanity || camp?.attributes?.url || '',
        status: m.attributes?.patron_status ?? null,
        cents: m.attributes?.currently_entitled_amount_cents ?? null,
        tiers,
      };
    }),
  };
}

// The creator's campaigns with their published tiers, cheapest first.
export function campaignList(json) {
  const inc = json.included || [];
  return (json.data || []).map(c => ({
    id: c.id,
    name: String(c.attributes?.vanity || c.attributes?.creation_name || c.attributes?.url || c.id).slice(0, 80),
    tiers: (c.relationships?.tiers?.data || [])
      .map(t => inc.find(x => x.type === 'tier' && x.id === t.id))
      .filter(t => t && t.attributes?.published !== false && Number(t.attributes?.amount_cents) > 0)
      .map(t => ({ id: t.id, title: String(t.attributes.title || '').slice(0, 80), cents: Number(t.attributes.amount_cents) }))
      .sort((a, b) => a.cents - b.cents),
  }));
}

// Frame that renders a report sent by the viewer with postMessage. It lives on this
// origin, not on the viewer's, so a report's own scripts can never reach the viewer's
// login. Only the viewer origins listed in ALLOWED_ORIGINS may send it content or embed it.
export function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || 'https://lorycolo.github.io').split(',').map(s => s.trim()).filter(Boolean);
}

export function framePage(origins) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><script>
(function(){var ok=${JSON.stringify(origins)},done=false;
addEventListener('message',function(e){if(done||ok.indexOf(e.origin)<0||!e.data||e.data.type!=='render'||typeof e.data.html!=='string')return;done=true;document.open();document.write(e.data.html);document.close();});
parent.postMessage({type:'frame-ready'},'*');})();
<\/script></body></html>`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/frame') {
      const origins = allowedOrigins(env);
      return new Response(framePage(origins), { headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': `frame-ancestors ${origins.join(' ')}`,
        'X-Content-Type-Options': 'nosniff',
      } });
    }
    const now = Math.floor(Date.now() / 1000);
    const redirectUri = `${url.origin}/patreon/callback`;
    const origins = allowedOrigins(env);

    if (url.pathname === '/') {
      return page('Team Reports', '<h1>Team Reports</h1><p>Login service for the report viewer.</p>');
    }
    if (!env.PATREON_CLIENT_ID || !env.PATREON_CLIENT_SECRET || !env.STATE_SECRET || !env.FIREBASE_SA_KEY) {
      return page('Configuration', '<h1>Login is not configured yet</h1>', 500);
    }

    if (url.pathname === '/patreon/login' || url.pathname === '/patreon/campaigns') {
      const mode = url.pathname === '/patreon/login' ? 'p' : 'c';
      const ret = safeReturn(url.searchParams.get('return'), origins);
      if (!ret) return page('Error', '<h1>Invalid link</h1>', 400);
      const { nonce, state } = await makeState(env.STATE_SECRET, now, ret, mode);
      const to = new URL(AUTHORIZE);
      to.search = new URLSearchParams({ response_type: 'code', client_id: env.PATREON_CLIENT_ID, redirect_uri: redirectUri, scope: SCOPES[mode], state }).toString();
      return new Response(null, { status: 302, headers: {
        Location: to.toString(),
        'Set-Cookie': `pa_nonce=${nonce}; Max-Age=${STATE_TTL}; Path=/patreon; HttpOnly; Secure; SameSite=Lax`,
        'Cache-Control': 'no-store',
      } });
    }

    if (url.pathname === '/patreon/callback') {
      const st = await checkState(env.STATE_SECRET, url.searchParams.get('state'), cookie(req, 'pa_nonce'), now);
      if (!st || !safeReturn(st.ret, origins)) return page('Error', '<h1>Login expired</h1><p>Go back to the report and try again.</p>', 400);
      const { ret, mode } = st;
      const clear = 'pa_nonce=; Max-Age=0; Path=/patreon; HttpOnly; Secure; SameSite=Lax';
      const back = frag => new Response(null, { status: 302, headers: { Location: `${ret}#${frag}`, 'Set-Cookie': clear, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      const fail = msg => back(`${mode === 'c' ? 'pcerr' : 'err'}=${encodeURIComponent(msg)}`);
      if (url.searchParams.get('error')) return fail('Patreon login was cancelled.');

      const tok = await fetch(TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', client_id: env.PATREON_CLIENT_ID, client_secret: env.PATREON_CLIENT_SECRET, redirect_uri: redirectUri }),
      });
      if (!tok.ok) return fail('Patreon did not accept the login. Please try again.');
      const { access_token } = await tok.json();

      if (mode === 'c') {
        const q = new URL(CAMPAIGNS);
        q.search = new URLSearchParams({
          include: 'tiers',
          'fields[campaign]': 'vanity,creation_name,url',
          'fields[tier]': 'title,amount_cents,published',
        }).toString();
        const cr = await fetch(q, { headers: { Authorization: `Bearer ${access_token}`, 'User-Agent': 'reports-auth' } });
        if (!cr.ok) return fail('Could not read your Patreon campaigns. Please try again.');
        const list = campaignList(await cr.json());
        if (!list.length) return fail('This Patreon account has no campaign. Log in with the creator account.');
        return back(`pc=${b64url(enc.encode(JSON.stringify(list)))}`);
      }

      const q = new URL(IDENTITY);
      q.search = new URLSearchParams({
        include: 'memberships,memberships.campaign',
        'fields[user]': 'full_name',
        'fields[member]': 'patron_status,currently_entitled_amount_cents',
        'fields[campaign]': 'vanity,url',
      }).toString();
      const idr = await fetch(q, { headers: { Authorization: `Bearer ${access_token}`, 'User-Agent': 'reports-auth' } });
      if (!idr.ok) return fail('Could not read your Patreon memberships. Please try again.');
      const summary = summarize(await idr.json());
      if (!summary.user.id) return fail('Could not read your Patreon account.');

      const token = await customToken(env.FIREBASE_SA_KEY, `patreon:${summary.user.id}`, patronClaims(summary), now);
      return back(`ct=${encodeURIComponent(token)}`);
    }

    return page('Not found', '<h1>Not found</h1>', 404);
  },
};

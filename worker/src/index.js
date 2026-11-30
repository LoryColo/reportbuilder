// Prova di fattibilità: login con Patreon e elenco degli abbonamenti dell'utente.
// Serve a verificare che una sola app Patreon veda gli abbonamenti a campagne di altri autori.
// Non salva niente: mostra la risposta e basta.

const AUTHORIZE = 'https://www.patreon.com/oauth2/authorize';
const TOKEN = 'https://www.patreon.com/api/oauth2/token';
const IDENTITY = 'https://www.patreon.com/api/oauth2/v2/identity';
const SCOPES = 'identity identity.memberships';
const STATE_TTL = 600; // secondi

const enc = new TextEncoder();
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

// state = <nonce>.<scadenza>.<firma>; il nonce va anche in un cookie, così il callback
// accetta solo un login partito da questo stesso browser.
async function makeState(secret, now) {
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const exp = now + STATE_TTL;
  return { nonce, state: `${nonce}.${exp}.${await hmac(secret, `${nonce}.${exp}`)}` };
}

async function checkState(secret, state, cookieNonce, now) {
  const [nonce, exp, sig] = String(state || '').split('.');
  if (!nonce || !exp || !sig || nonce !== cookieNonce) return false;
  if (Number(exp) < now) return false;
  const good = await hmac(secret, `${nonce}.${exp}`);
  if (good.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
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
    if (!env.PATREON_CLIENT_ID || !env.PATREON_CLIENT_SECRET || !env.STATE_SECRET) {
      return page('Configurazione', '<h1>Mancano i segreti</h1><p>Imposta PATREON_CLIENT_ID, PATREON_CLIENT_SECRET e STATE_SECRET con <code>wrangler secret put</code>.</p>', 500);
    }

    if (url.pathname === '/') {
      return page('Prova Patreon', '<h1>Prova login Patreon</h1><p>Mostra a quali campagne sei iscritto, come le vede questa app.</p><p><a class="btn" href="/patreon/login">Login with Patreon</a></p>');
    }

    if (url.pathname === '/patreon/login') {
      const { nonce, state } = await makeState(env.STATE_SECRET, now);
      const to = new URL(AUTHORIZE);
      to.search = new URLSearchParams({ response_type: 'code', client_id: env.PATREON_CLIENT_ID, redirect_uri: redirectUri, scope: SCOPES, state }).toString();
      return new Response(null, { status: 302, headers: {
        Location: to.toString(),
        'Set-Cookie': `pa_nonce=${nonce}; Max-Age=${STATE_TTL}; Path=/patreon; HttpOnly; Secure; SameSite=Lax`,
      } });
    }

    if (url.pathname === '/patreon/callback') {
      if (url.searchParams.get('error')) return page('Annullato', `<h1>Login annullato</h1><p>${esc(url.searchParams.get('error'))}</p>`, 400);
      if (!(await checkState(env.STATE_SECRET, url.searchParams.get('state'), cookie(req, 'pa_nonce'), now))) {
        return page('Errore', '<h1>Login scaduto o non valido</h1><p><a href="/">Riprova</a></p>', 400);
      }
      const tok = await fetch(TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', client_id: env.PATREON_CLIENT_ID, client_secret: env.PATREON_CLIENT_SECRET, redirect_uri: redirectUri }),
      });
      if (!tok.ok) return page('Errore', `<h1>Patreon ha rifiutato il codice</h1><p>HTTP ${tok.status}</p>`, 502);
      const { access_token } = await tok.json();

      const q = new URL(IDENTITY);
      q.search = new URLSearchParams({
        include: 'memberships,memberships.campaign,memberships.currently_entitled_tiers',
        'fields[user]': 'full_name',
        'fields[member]': 'patron_status,currently_entitled_amount_cents',
        'fields[campaign]': 'vanity,url',
        'fields[tier]': 'title',
      }).toString();
      const idr = await fetch(q, { headers: { Authorization: `Bearer ${access_token}`, 'User-Agent': 'reports-auth' } });
      const raw = await idr.text();
      if (!idr.ok) return page('Errore', `<h1>Errore da /identity</h1><p>HTTP ${idr.status}</p><pre>${esc(raw.slice(0, 2000))}</pre>`, 502);
      const s = summarize(JSON.parse(raw));
      const rows = s.memberships.map(m => `<tr><td>${esc(m.campaign)} <small>(${esc(m.campaignId)})</small></td><td>${esc(m.status)}</td><td>${m.cents == null ? '' : (m.cents / 100).toFixed(2)}</td><td>${m.tiers.map(t => `${esc(t.title)} <small>(${esc(t.id)})</small>`).join('<br>')}</td></tr>`).join('');
      return page('Abbonamenti', `<h1>Ciao ${esc(s.user.name)}</h1><p>ID Patreon <code>${esc(s.user.id)}</code>. Iscrizioni viste da questa app: <strong>${s.memberships.length}</strong>.</p>
<table><tr><th>Campagna</th><th>Stato</th><th>Importo</th><th>Tier</th></tr>${rows || '<tr><td colspan="4">Nessuna</td></tr>'}</table>
<p>Se compaiono campagne che non appartengono al proprietario dell'app, il piano regge con una sola app.</p>`, 200, { 'Set-Cookie': 'pa_nonce=; Max-Age=0; Path=/patreon; HttpOnly; Secure; SameSite=Lax' });
    }

    return page('Non trovato', '<h1>Non trovato</h1>', 404);
  },
};

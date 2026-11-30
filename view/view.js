// Viewer for published reports: view/?r=<slug>.
// Public reports open directly. Patron-only reports need "Log in with Patreon" (through the
// login Worker); invite-only reports need Google sign-in. Firestore rules decide who reads.
import { protect } from './protect.js';

const FBV = '10.12.2';
const AUTH_URL = (window.REPORTS_AUTH_URL || 'https://reports-auth.teamreports.workers.dev').replace(/\/+$/, '');
const AUTH_ORIGIN = new URL(AUTH_URL).origin;
const EMU = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('emu');

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gate = html => { $('gate').hidden = false; $('gate').innerHTML = html; };

const slug = new URLSearchParams(location.search).get('r') || '';

async function main() {
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug)) return gate('<h1>Report not found</h1><p class="note">The link is incomplete.</p>');

  const u = `https://www.gstatic.com/firebasejs/${FBV}/`;
  const [{ initializeApp }, A, F] = await Promise.all([import(u + 'firebase-app.js'), import(u + 'firebase-auth.js'), import(u + 'firebase-firestore.js')]);
  // Own app name, so its sign-in is stored apart from the builder's on the same site:
  // a Patreon login here never replaces the author's Google login there.
  const app = initializeApp(window.FIREBASE_CONFIG, 'viewer');
  const auth = A.getAuth(app), db = F.getFirestore(app);
  if (EMU) { A.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); F.connectFirestoreEmulator(db, '127.0.0.1', 8080); window.__viewfb = { auth, A }; }

  // Back from the Patreon login: the Worker hands over a Firebase token in the fragment.
  const ct = /(?:^#|&)ct=([^&]+)/.exec(location.hash);
  if (ct) {
    history.replaceState(null, '', location.pathname + location.search);
    try { await A.signInWithCustomToken(auth, decodeURIComponent(ct[1])); }
    catch (e) { console.error(e); }
  }
  const loginError = /(?:^#|&)err=([^&]+)/.exec(location.hash);
  if (loginError) history.replaceState(null, '', location.pathname + location.search);
  await auth.authStateReady();

  const snap = await F.getDoc(F.doc(db, 'published', slug));
  if (!snap.exists()) return gate('<h1>Report not found</h1><p class="note">It may have been removed by its author.</p>');
  const card = snap.data();
  document.title = card.title || 'Team report';

  async function loadRaw() {
    const parts = await Promise.all(Array.from({ length: card.chunks }, (_, i) => F.getDoc(F.doc(db, 'published', slug, 'content', String(i)))));
    return parts.map(p => p.data().data).join('');
  }
  const load = async () => JSON.parse(await loadRaw());

  // Password report: the content is encrypted; anyone may download it, the password opens it.
  if (card.access === 'password') {
    let raw;
    try { raw = await loadRaw(); }
    catch (e) { console.error(e); return gate('<h1>Something went wrong</h1><p class="note">Reload the page to try again.</p>'); }
    return passwordGate(card, raw);
  }

  let report;
  try { report = await load(); }
  catch (e) {
    if (e.code !== 'permission-denied') { console.error(e); return gate('<h1>Something went wrong</h1><p class="note">Reload the page to try again.</p>'); }
    return showGate(card, auth, A, loginError && decodeURIComponent(loginError[1]));
  }
  render(card, report, await viewerLabel(card, auth.currentUser));
}

const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function decrypt(card, raw, password) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(card.salt), iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(card.iv) }, key, unb64(raw));
  return JSON.parse(new TextDecoder().decode(plain));
}

function passwordGate(card, raw) {
  const KEY = `report-pw:${slug}`;
  const open = async (password, quiet) => {
    let report;
    try { report = await decrypt(card, raw, password); }
    catch { if (!quiet) { $('pwerr').textContent = 'Wrong password.'; $('pw').select(); } return false; }
    try { sessionStorage.setItem(KEY, password); } catch { /* not kept */ }
    render(card, report, `Password · ${new Date().toISOString().slice(0, 10)}`);
    return true;
  };
  gate(`<h1>${esc(card.title)}</h1>${card.subtitle ? `<p class="sub">${esc(card.subtitle)}</p>` : '<p class="sub"></p>'}
<p>This report is protected by a password.</p>
<form id="pwf"><p><input id="pw" type="password" autocomplete="current-password" aria-label="Password" placeholder="Password"></p>
<p class="err" id="pwerr"></p><p><button class="btn patreon" type="submit">Open</button></p></form>`);
  $('pwf').onsubmit = async e => {
    e.preventDefault();
    const b = $('pwf').querySelector('button'); b.disabled = true; b.textContent = 'Opening…'; $('pwerr').textContent = '';
    if (!(await open($('pw').value))) { b.disabled = false; b.textContent = 'Open'; }
  };
  let saved = null; try { saved = sessionStorage.getItem(KEY); } catch { /* none */ }
  if (saved) open(saved, true); else $('pw').focus();
}

async function viewerLabel(card, user) {
  if (card.access === 'public' || !user) return null;
  const day = new Date().toISOString().slice(0, 10);
  if (user.uid === card.owner) return `Preview · ${user.email || user.uid} · ${day}`;
  if (user.uid.startsWith('patreon:')) {
    const { claims } = await user.getIdTokenResult();
    return `${claims.patreon_name || 'Patron'} · ${user.uid.slice(8)} · ${day}`;
  }
  return `${user.email} · ${day}`;
}

function showGate(card, auth, A, loginError) {
  const user = auth.currentUser;
  const title = `<h1>${esc(card.title)}</h1>${card.subtitle ? `<p class="sub">${esc(card.subtitle)}</p>` : '<p class="sub"></p>'}`;
  const signOut = user ? '<p><button class="btn link" id="out">Sign out</button></p>' : '';
  if (card.access === 'patreon') {
    const who = esc(card.campaignName || 'this creator');
    const tier = card.tierName ? ` (tier “${esc(card.tierName)}” or higher)` : '';
    const denied = user && user.uid.startsWith('patreon:')
      ? `<p class="err">Your Patreon account is not an active patron of ${who}${tier}.</p>` : '';
    const err = loginError ? `<p class="err">${esc(loginError)}</p>` : '';
    // The author is not a patron of their own campaign: they open it with the Google
    // account they published with.
    const author = user && user.email ? `<p class="err">${esc(user.email)} did not publish this report.</p>` : '';
    gate(`${title}<p>For patrons of <strong>${who}</strong>${tier}.</p>${denied}${err}${author}
<p><a class="btn patreon" href="${AUTH_URL}/patreon/login?return=${encodeURIComponent(location.href.split('#')[0])}">Log in with Patreon</a></p>
<p class="note">Are you the author? <button class="btn link" id="google">Sign in with Google</button> with the account you published from.</p>${signOut}`);
  } else {
    const denied = user && user.email ? `<p class="err">${esc(user.email)} is not on the list of invited readers.</p>` : '';
    gate(`${title}<p>This report is shared with invited readers only.</p>${denied}
<p><button class="btn google" id="google">Sign in with Google</button></p>${signOut}`);
  }
  $('google').onclick = async () => {
    try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); location.reload(); }
    catch (e) { if (e.code !== 'auth/popup-closed-by-user') console.error(e); }
  };
  if ($('out')) $('out').onclick = async () => { await A.signOut(auth); location.reload(); };
}

// report: { html, images: { "images/x.png": "data:..." } }
function render(card, report, label) {
  let html = String(report.html || '');
  for (const [path, url] of Object.entries(report.images || {})) {
    if (/^images\/[A-Za-z0-9._-]+$/.test(path) && /^data:image\/(png|webp|jpeg|gif);base64,/.test(url)) {
      html = html.split(`src="${path}"`).join(`src="${url}"`);
    }
  }
  // Twitch embeds must list every page they are nested in.
  html = html.split("'&parent='+(location.hostname||'localhost')").join(`'&parent=${location.hostname}&parent='+(location.hostname||'localhost')`);
  if (label) html = protect(html, label);

  $('gate').hidden = true;
  const frame = document.createElement('iframe');
  frame.id = 'frame';
  frame.title = card.title || 'Team report';
  frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  // The report runs on the Worker's origin, never on this one, so its scripts cannot
  // reach this page's login. The frame only accepts content from this origin.
  addEventListener('message', function ready(e) {
    if (e.origin !== AUTH_ORIGIN || e.source !== frame.contentWindow || !e.data || e.data.type !== 'frame-ready') return;
    removeEventListener('message', ready);
    frame.contentWindow.postMessage({ type: 'render', html }, AUTH_ORIGIN);
  });
  frame.src = `${AUTH_URL}/frame`;
  document.body.appendChild(frame);
}

main().catch(e => { console.error(e); gate('<h1>Something went wrong</h1><p class="note">Reload the page to try again.</p>'); });

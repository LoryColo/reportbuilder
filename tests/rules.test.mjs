// Firestore rules tests, run against the emulator: npm run test:rules (from tests/).
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';

let env;
const now = () => Math.floor(Date.now() / 1000);
const google = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true }).firestore();
const patron = (claim, authTime = now()) => env.authenticatedContext('patreon:42', { patreon: claim, auth_time: authTime }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

const card = (over = {}) => ({ owner: 'alice', title: 'Team', subtitle: '', access: 'public', chunks: 1, updatedAt: 1, ...over });

async function seed(slug, c, readers) {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, `published/${slug}`), c);
    await setDoc(doc(db, `published/${slug}/content/0`), { data: 'secret team' });
    if (readers) await setDoc(doc(db, `published/${slug}/private/acl`), { readers });
  });
}

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-reportbuilder', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') } });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

test('public report: anyone reads card and content', async () => {
  await seed('pub', card());
  await assertSucceeds(getDoc(doc(anon(), 'published/pub')));
  await assertSucceeds(getDoc(doc(anon(), 'published/pub/content/0')));
});

test('patreon report: card is public, content only for patrons of that campaign at the tier', async () => {
  await seed('pat', card({ access: 'patreon', campaignId: 'c9', minCents: 500 }));
  await assertSucceeds(getDoc(doc(anon(), 'published/pat')));
  await assertFails(getDoc(doc(anon(), 'published/pat/content/0')));
  await assertFails(getDoc(doc(google('bob', 'bob@x.com'), 'published/pat/content/0')));
  await assertSucceeds(getDoc(doc(patron({ c9: 500 }), 'published/pat/content/0')));
  await assertSucceeds(getDoc(doc(patron({ c9: 1000, c1: 300 }), 'published/pat/content/0')));
  await assertFails(getDoc(doc(patron({ c9: 300 }), 'published/pat/content/0')), 'tier too low');
  await assertFails(getDoc(doc(patron({ c7: 9999 }), 'published/pat/content/0')), 'other campaign');
  await assertFails(getDoc(doc(patron({ c9: 500 }, now() - 90000), 'published/pat/content/0')), 'login older than 24h');
});

test('emails report: only invited verified Google accounts, case-insensitive', async () => {
  await seed('em', card({ access: 'emails' }), ['bob@x.com']);
  await assertSucceeds(getDoc(doc(google('bob', 'Bob@X.com'), 'published/em/content/0')));
  await assertFails(getDoc(doc(google('eve', 'eve@x.com'), 'published/em/content/0')));
  await assertFails(getDoc(doc(env.authenticatedContext('bob2', { email: 'bob@x.com', email_verified: false }).firestore(), 'published/em/content/0')), 'unverified email');
  await assertFails(getDoc(doc(patron({ c9: 99999 }), 'published/em/content/0')));
  await assertFails(getDoc(doc(google('bob', 'bob@x.com'), 'published/em/private/acl')), 'acl is owner-only');
});

test('password report: encrypted content downloadable by anyone, password owner-only', async () => {
  await seed('pw', card({ access: 'password', salt: 's', iv: 'i' }));
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'published/pw/private/key'), { password: 'hunter22' }));
  await assertSucceeds(getDoc(doc(anon(), 'published/pw/content/0')));
  await assertFails(getDoc(doc(anon(), 'published/pw/private/key')));
  await assertFails(getDoc(doc(google('bob', 'bob@x.com'), 'published/pw/private/key')));
  await assertSucceeds(getDoc(doc(google('alice', 'alice@x.com'), 'published/pw/private/key')));
  const a = google('alice', 'alice@x.com');
  await assertFails(setDoc(doc(a, 'published/pw2'), card({ access: 'password' })), 'password needs salt and iv');
  await assertSucceeds(setDoc(doc(a, 'published/pw2'), card({ access: 'password', salt: 'abc', iv: 'def' })));
  await assertSucceeds(setDoc(doc(a, 'published/pw2/private/key'), { password: 'secret1' }));
  await assertFails(setDoc(doc(a, 'published/pw2/private/key'), { password: 'x', other: 1 }), 'key holds only the password');
  await assertFails(setDoc(doc(google('bob', 'bob@x.com'), 'published/pw2/private/key'), { password: 'mine' }), 'only the owner sets it');
});

test('owner reads everything of their own report', async () => {
  await seed('own', card({ access: 'emails' }), ['bob@x.com']);
  const a = google('alice', 'alice@x.com');
  await assertSucceeds(getDoc(doc(a, 'published/own/content/0')));
  await assertSucceeds(getDoc(doc(a, 'published/own/private/acl')));
});

test('publishing: only as yourself, valid card, then chunks and acl', async () => {
  const a = google('alice', 'alice@x.com');
  await assertSucceeds(setDoc(doc(a, 'published/new-report'), card({ access: 'patreon', campaignId: 'c9', minCents: 0 })));
  await assertSucceeds(setDoc(doc(a, 'published/new-report/content/0'), { data: 'x' }));
  await assertSucceeds(setDoc(doc(a, 'published/new-report/private/acl'), { readers: [] }));
  await assertFails(setDoc(doc(a, 'published/other'), card({ owner: 'bob' })), 'cannot publish as someone else');
  await assertFails(setDoc(doc(a, 'published/Bad_Slug'), card()), 'invalid slug');
  await assertFails(setDoc(doc(a, 'published/x2'), card({ access: 'patreon' })), 'patreon needs campaign');
  await assertFails(setDoc(doc(a, 'published/x3'), card({ extra: 1 })), 'unknown field');
  await assertFails(setDoc(doc(a, 'published/new-report/content/1'), { data: 'x'.repeat(900001) }), 'chunk too big');
  await assertFails(setDoc(doc(a, 'published/new-report/private/other'), { readers: [] }), 'only acl');
  await assertFails(setDoc(doc(anon(), 'published/anon-report'), card()), 'needs login');
  await assertFails(setDoc(doc(patron({ c9: 1 }), 'published/p-report'), card({ owner: 'patreon:42' })), 'patreon logins cannot publish');
});

test('others cannot change, take over or delete a report', async () => {
  await seed('mine', card());
  const b = google('bob', 'bob@x.com');
  await assertFails(setDoc(doc(b, 'published/mine'), card({ owner: 'bob' })), 'takeover');
  await assertFails(setDoc(doc(b, 'published/mine/content/0'), { data: 'defaced' }));
  await assertFails(deleteDoc(doc(b, 'published/mine')));
  await assertFails(deleteDoc(doc(b, 'published/mine/content/0')));
  const a = google('alice', 'alice@x.com');
  await assertFails(setDoc(doc(a, 'published/mine'), card({ owner: 'bob' })), 'owner cannot hand over by rewriting owner');
  await assertSucceeds(deleteDoc(doc(a, 'published/mine/content/0')));
  await assertSucceeds(deleteDoc(doc(a, 'published/mine')));
});

test('drafts (reports) rules unchanged', async () => {
  const a = google('alice', 'alice@x.com');
  await assertSucceeds(setDoc(doc(a, 'reports/r1'), { owner: 'alice', ownerEmail: 'alice@x.com', editors: ['bob@x.com'] }));
  await assertSucceeds(getDoc(doc(google('bob', 'bob@x.com'), 'reports/r1')));
  await assertFails(getDoc(doc(google('eve', 'eve@x.com'), 'reports/r1')));
});

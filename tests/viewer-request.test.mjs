// Run with: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

const TOKEN = 'a-test-token';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const source = readFileSync(new URL('../terraform/viewer-request.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '');

// Loads the function the way CloudFront does, with a stand-in key value store.
function load(stored, now = Date.now()) {
  const cf = { kvs: () => ({ get: async () => { if (stored === undefined) throw new Error('missing'); return stored; } }) };
  const FakeDate = { now: () => now };
  const handler = new Function('cf', 'crypto', 'Date', `${source}\nreturn handler;`)(cf, crypto, FakeDate);
  return (uri, { cookie, auth } = {}) => handler({
    request: {
      uri,
      headers: auth === undefined ? {} : { authorization: { value: auth } },
      cookies: cookie === undefined ? {} : { '__Host-session': { value: cookie } },
    },
  });
}

const passed = (r) => r.statusCode === undefined;
const go = load(sha(TOKEN));
const signIn = async (f = go) => (await f('/auth', { auth: `Bearer ${TOKEN}` })).cookies['__Host-session'].value;

test('public pages need no session', async () => {
  for (const p of ['/', '/index.html', '/login.html', '/favicon.svg', '/slides/aws-notes-pipeline.pptx']) assert.ok(passed(await go(p)), p);
});

test('private paths are refused without a session, however they are spelled', async () => {
  for (const p of ['/transcripts/index.json', '/transcripts/general/a.txt', '/%74ranscripts/index.json',
    '/transcripts%2Findex.json', '/transcripts/admin.html', '/transcripts/index.html', '/transcripts/', '/transcripts',
    '//transcripts/index.json', '/Transcripts/index.json', '/x/../transcripts/index.json', '/%2574ranscripts/index.json', '/%']) {
    assert.ok(!passed(await go(p)), p);
  }
});

test('private pages redirect to sign-in and remember the page', async () => {
  const r = await go('/transcripts/admin.html');
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.location.value, '/login.html?next=%2Ftranscripts%2Fadmin.html');
  assert.equal((await go('/transcripts/index.json')).statusCode, 401);
});

test('unlisted paths are 404', async () => {
  for (const p of ['/wp-login.php', '/test/', '/index.htm', '/slides/', '/slides/other.pptx']) assert.equal((await go(p)).statusCode, 404, p);
});

test('the right token gives a session that opens private paths', async () => {
  const cookie = await signIn();
  assert.ok(passed(await go('/transcripts/index.json', { cookie })));
  assert.ok(passed(await go('/transcripts/admin.html', { cookie })));
});

test('wrong or missing tokens give no session', async () => {
  for (const auth of [undefined, '', 'Bearer ', 'Bearer nope', TOKEN, `Bearer ${sha(TOKEN)}`]) {
    const r = await go('/auth', { auth });
    assert.equal(r.statusCode, 401, auth);
    assert.equal(r.cookies, undefined);
  }
});

test('forged, altered and expired sessions are refused', async () => {
  const [exp, sig] = (await signIn()).split('.');
  for (const cookie of ['', 'x', `${exp}.`, `${Number(exp) + 1}.${sig}`, `${exp}.${'0'.repeat(64)}`, `${exp}.${sig}.x`]) {
    assert.equal((await go('/transcripts/index.json', { cookie })).statusCode, 401, cookie);
  }
  const later = load(sha(TOKEN), Date.now() + 8 * 24 * 3600 * 1000);
  assert.equal((await later('/transcripts/index.json', { cookie: `${exp}.${sig}` })).statusCode, 401);
});

test('changing the token ends existing sessions', async () => {
  const cookie = await signIn();
  assert.equal((await load(sha('new'))('/transcripts/index.json', { cookie })).statusCode, 401);
});

test('no stored token means no access', async () => {
  for (const stored of [undefined, '', 'short']) {
    const f = load(stored);
    assert.equal((await f('/auth', { auth: 'Bearer ' })).statusCode, 503);
    assert.equal((await f('/transcripts/index.json', { cookie: `9999999999.${'0'.repeat(64)}` })).statusCode, 401);
  }
});

test('signing out clears the cookie', async () => {
  const r = await go('/logout');
  assert.equal(r.statusCode, 302);
  assert.match(r.cookies['__Host-session'].attributes, /Max-Age=0/);
});

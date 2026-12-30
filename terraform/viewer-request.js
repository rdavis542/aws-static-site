// Runs on every request, before the CloudFront cache.
//   PUBLIC paths    are served to anyone.
//   PRIVATE paths   need a session cookie, which /auth issues for a valid token.
//   anything else   is a 404, so a new file stays hidden until it is listed here.
import cf from 'cloudfront';
import crypto from 'crypto';

const PUBLIC = ['/', '/index.html', '/login.html', '/favicon.svg', '/slides/aws-notes-pipeline.pptx'];
const PRIVATE = ['/transcripts/'];
const LOGIN = '/login.html';
const COOKIE = '__Host-session';
const SESSION_SECONDS = 7 * 24 * 3600;

const kvs = cf.kvs();

async function handler(event) {
  const request = event.request;
  let path;
  try {
    path = decodeURIComponent(request.uri);
  } catch (e) {
    return reply(404, 'Not Found');
  }

  if (PUBLIC.includes(path)) return request;
  if (path === '/auth') return signIn(request);
  if (path === '/logout') return signOut();

  // "/transcripts" and "/transcripts/" both mean the folder's index page.
  const folder = PRIVATE.find((p) => path === p || path + '/' === p);
  if (folder) return redirect(folder + 'index.html');

  if (!PRIVATE.some((p) => path.startsWith(p))) return reply(404, 'Not Found');
  if (await hasSession(request)) return request;
  if (path.endsWith('.html')) return redirect(LOGIN + '?next=' + encodeURIComponent(path));
  return reply(401, 'Unauthorized');
}

// The store holds only the token's SHA-256. The same value signs sessions, so
// changing the token also signs everyone out. A missing key means no access.
async function tokenHash() {
  try {
    const hash = await kvs.get('token_sha256');
    return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
  } catch (e) {
    return null;
  }
}

async function signIn(request) {
  const header = request.headers.authorization ? request.headers.authorization.value : '';
  const expected = await tokenHash();
  if (!expected) return reply(503, 'Service Unavailable');
  if (!header.startsWith('Bearer ')) return reply(401, 'Unauthorized');

  const given = crypto.createHash('sha256').update(header.slice(7)).digest('hex');
  if (!same(given, expected)) return reply(401, 'Unauthorized');

  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return withCookie(reply(204, 'No Content'), expires + '.' + sign(expires, expected), SESSION_SECONDS);
}

function signOut() {
  return withCookie(redirect(LOGIN + '?signedout=1'), '', 0);
}

async function hasSession(request) {
  const cookie = request.cookies[COOKIE];
  if (!cookie) return false;
  const parts = cookie.value.split('.');
  if (parts.length !== 2 || !/^\d{1,12}$/.test(parts[0])) return false;
  if (Number(parts[0]) <= Date.now() / 1000) return false;
  const key = await tokenHash();
  return key !== null && same(parts[1], sign(parts[0], key));
}

function sign(expires, key) {
  return crypto.createHmac('sha256', key).update('session:' + expires).digest('hex');
}

// Compares every character, so timing doesn't show how much matched.
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function reply(statusCode, statusDescription) {
  return { statusCode, statusDescription, headers: { 'cache-control': { value: 'no-store' } } };
}

function redirect(location) {
  const response = reply(302, 'Found');
  response.headers.location = { value: location };
  return response;
}

function withCookie(response, value, maxAge) {
  response.cookies = {
    [COOKIE]: { value, attributes: 'Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + maxAge },
  };
  return response;
}

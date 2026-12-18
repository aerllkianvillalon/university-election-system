// node --test tests/csrf.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { postJson, forgetCsrfToken } from '../src/lib/api/csrf.ts';

type Call = { url: string; token?: string };
function fakeServer(valid: () => string) {
  const calls: Call[] = []; let n = 0, current = '';
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, token: init?.headers?.['X-CSRF-Token'] });
    if (url === '/api/csrf') { current = valid() + (++n); return new Response(JSON.stringify({ token: current })); }
    return init?.headers?.['X-CSRF-Token'] === current ? new Response(JSON.stringify({ ok: true })) : new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Invalid request.' } }), { status: 403 });
  };
  return { calls, rotate: () => { current = 'rotated'; } };
}

test('the token is fetched once and reused for later writes', async () => {
  forgetCsrfToken(); const s = fakeServer(() => 't');
  for (let i = 0; i < 4; i++) assert.equal((await postJson('/api/x', {})).status, 200);
  assert.equal(s.calls.filter((c) => c.url === '/api/csrf').length, 1);
  assert.equal(s.calls.length, 5);
});
test('a stale token (another tab rotated it) is renewed and the write is sent again, once', async () => {
  forgetCsrfToken(); const s = fakeServer(() => 't');
  await postJson('/api/x', {}); s.rotate();
  assert.equal((await postJson('/api/x', {})).status, 200);
  assert.equal(s.calls.filter((c) => c.url === '/api/csrf').length, 2);
});
test('any other 403 is returned as it is and is not sent again', async () => {
  forgetCsrfToken(); let posts = 0;
  (globalThis as { fetch: unknown }).fetch = async (url: string) => { if (url === '/api/csrf') return new Response(JSON.stringify({ token: 'a' })); posts++; return new Response(JSON.stringify({ error: { code: 'NOT_ALLOWED', message: 'No.' } }), { status: 403 }); };
  assert.equal((await postJson('/api/x', {})).status, 403); assert.equal(posts, 1);
});

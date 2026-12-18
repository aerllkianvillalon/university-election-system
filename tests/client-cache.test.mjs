// node --test tests/client-cache.test.mjs   (uses esbuild, which comes with Vite, to load the TypeScript client)
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const out = await build({ entryPoints: ['src/lib/api/client.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral', define: { 'import.meta.env.VITE_ELECTION_ID': '"E1"' }, logLevel: 'silent' });
const dir = await import('node:fs/promises').then((f) => f.mkdtemp(new URL('./.tmp-client-', import.meta.url).pathname));
const file = `${dir}/client.mjs`;
await import('node:fs/promises').then((f) => f.writeFile(file, out.outputFiles[0].text));

const store = new Map();
globalThis.window = { sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
globalThis.sessionStorage = window.sessionStorage;
const hits = {}; let signedIn = false, voted = false;
globalThis.fetch = async (url, init) => {
  const u = String(url); hits[u] = (hits[u] ?? 0) + 1;
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  if (u === '/api/csrf') return json({ token: 't' });
  if (u === '/api/auth/login') { signedIn = true; return json({ ok: true }); }
  if (u === '/api/auth/logout') { signedIn = false; return json({ ok: true }); }
  if (u === '/api/elections/E1/info') return json({ organization: 'BS IT Society', status: 'OPEN', paused: false, frozen: false, opensAt: null, closesAt: null });
  if (u === '/api/elections/E1/ballot' && !init?.method) return signedIn ? json({ contests: [] }) : json({}, 401);
  if (u === '/api/me') return signedIn ? json({ electionId: 'E1', studentId: '2026-00001', hasVoted: voted }) : json({}, 401);
  return json({}, 404);
};
const { api } = await import(file);
const count = (u) => hits[u] ?? 0;
test.after(() => import('node:fs/promises').then((f) => f.rm(dir, { recursive: true, force: true })));

test('pages that load at the same moment share one request each, and a quick second visit reuses it', async () => {
  await Promise.all([api.getCurrentElection(), api.getOrganizationElection(), api.getElection()]);
  await api.getCurrentElection();
  assert.equal(count('/api/elections/E1/info'), 1); assert.equal(count('/api/elections/E1/ballot'), 1);
  await Promise.all([api.hasSession(), api.getStatus(), api.getMe()]);
  assert.equal(count('/api/me'), 1);
});
test('signing in clears the cache, so the next page sees the signed-in ballot', async () => {
  assert.equal((await api.getCurrentElection()).signedIn, false);
  const r = await api.authenticate({ identifier: '2026-00001', password: 'password1' });
  assert.equal(r.ok, true);
  assert.equal((await api.getCurrentElection()).signedIn, true);
  assert.deepEqual(await api.getMe(), { studentId: '2026-00001' });
  assert.equal((await api.getStatus()).ballot, 'not-started');
});
test('signing in twice uses one CSRF token', async () => {
  await api.authenticate({ identifier: '2026-00001', password: 'password1' });
  assert.equal(count('/api/csrf'), 1);
});
test('signing out clears the cache', async () => {
  await api.logout();
  assert.equal(await api.getMe(), null); assert.equal((await api.getCurrentElection()).signedIn, false);
});

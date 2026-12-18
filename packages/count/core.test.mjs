// Runs with plain Node: node --test packages/count/core.test.mjs. Uses simple stand-ins for the cryptography (the real libsodium adapter is checked by
// crosscheck.mjs), so what is tested here is the counting, the chain check, the file formats and every refusal message.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import nodeCrypto from 'node:crypto';
import { makeKeys, inspectBallots, tally, checkResults, b64, fromB64, hex } from './core.mjs';

// ---- stand-in cryptography ----
const rnd = (n) => Uint8Array.from(nodeCrypto.randomBytes(n)), rev = (u) => Uint8Array.from([...u].reverse()), same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const xor = (m, k) => Uint8Array.from(m, (x, i) => x ^ k[i % k.length]);
const fake = {
  boxKeypair: async () => { const privateKey = rnd(32); return { privateKey, publicKey: rev(privateKey) }; },
  signKeypair: async () => { const privateKey = rnd(16); return { privateKey, publicKey: rev(privateKey) }; },
  split: async (secret, parts) => Array.from({ length: parts }, (_, i) => Uint8Array.from([i + 1, ...secret])),
  combine: async (shares) => { const s = shares.map((x) => x.slice(1)); if (!s.every((x) => same(x, s[0]))) throw new Error('mismatch'); return s[0]; },
  publicFromPrivate: async (sk) => rev(sk),
  sealOpen: async (ct, pk, sk) => (same(pk, rev(sk)) && ct[0] === 0x5e && same(ct.slice(1, 33), pk) ? xor(ct.slice(33), pk) : null),   // like libsodium: only the right key opens it
  signDetached: async (msg, priv) => Uint8Array.from([...priv, ...msg]),
  verifyDetached: async (sig, msg, pub) => same(rev(sig.slice(0, pub.length)), pub) && same(sig.slice(pub.length), msg) };
const seal = (pk, obj) => { const j = Buffer.from(JSON.stringify(obj)); const m = Uint8Array.from([j.length >> 8, j.length & 255, ...j]); return Uint8Array.from([0x5e, ...pk, ...xor(m, pk)]); };

// ---- chain, written out again from packages/cli/ev.mjs ----
const sha = (b) => nodeCrypto.createHash('sha256').update(b).digest();
const lp = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const entry = (prev, chain, id, ct, seq) => sha(Buffer.concat([lp(prev), lp(Buffer.from(chain)), lp(Buffer.from(id)), lp(ct), lp(i64(seq))]));
function exportOf(cts, chain = 'main', inboxCount = 0) {
  let prev = sha(Buffer.from(chain)); const ballots = cts.map((ct, i) => { const id = `b${i + 1}`, h = entry(prev, chain, id, Buffer.from(ct), i + 1); const r = { id, seq: i + 1, ciphertext: Buffer.from(ct).toString('hex'), prev: prev.toString('hex'), hash: h.toString('hex') }; prev = h; return r; });
  return { chain, inboxCount, ballots };
}
const ONE = { contestId: 'pres', candidateIds: ['ann'] }, TWO = { contestId: 'sen', candidateIds: ['x', 'y'] };
const votes = [[ONE, TWO], [{ contestId: 'pres', candidateIds: ['bob'] }, TWO], [ONE, { contestId: 'sen', candidateIds: ['y', 'z'] }], [{ contestId: 'pres', abstain: true, candidateIds: [] }, TWO], [ONE, { contestId: 'sen', abstain: true, candidateIds: [] }], [{ contestId: 'pres', candidateIds: ['bob'] }, TWO], [ONE, TWO]].map((selections) => ({ round: 1, selections }));

async function setup() {
  const keys = await makeKeys(fake), pk = fromB64(keys['election.pub']);
  const exp = exportOf(votes.map((v) => seal(pk, v))); return { keys, pk, exp, shares: keys.shares };
}

test('keys: five shares, public and signing files, a short fingerprint', async () => {
  const k = await makeKeys(fake); assert.equal(k.shares.length, 5); assert.equal(new Set(k.shares).size, 5);
  assert.ok(k['election.pub'] && k['signing.pub'] && k['signing.key']); assert.match(k.fingerprint, /^[0-9a-f]{16}$/);
});
test('an intact export is accepted and reports its size and tip', async () => {
  const { exp } = await setup(), r = await inspectBallots(JSON.stringify(exp));
  assert.equal(r.ok, true); assert.equal(r.count, 7); assert.equal(r.tip, exp.ballots[6].hash); assert.match(r.message, /All 7 ballots are intact/);
});
test('the chain check matches the command-line tool: any change is caught', async () => {
  const { exp } = await setup();
  const edit = (f) => { const c = structuredClone(exp); f(c); return inspectBallots(JSON.stringify(c)); };
  let r = await edit((c) => { c.ballots[2].ciphertext = c.ballots[2].ciphertext.replace(/^../, 'ff'); }); assert.equal(r.ok, false); assert.ok(r.broken >= 1);
  r = await edit((c) => { c.ballots.splice(3, 1); }); assert.equal(r.ok, false);                       // a ballot removed
  r = await edit((c) => { [c.ballots[0], c.ballots[1]] = [c.ballots[1], c.ballots[0]]; }); assert.equal(r.ok, false);   // reordered
  r = await edit((c) => { c.ballots[1].id = 'forged'; }); assert.equal(r.ok, false);
  r = await edit((c) => { c.inboxCount = 2; }); assert.equal(r.ok, false); assert.match(r.message, /2 ballots are still waiting/);
});
test('files that are not ballot exports are refused politely', async () => {
  for (const t of ['', 'nope', '{}', '{"chain":"main","inboxCount":0,"ballots":[{"id":1}]}', '{"chain":"main","inboxCount":0,"ballots":[{"id":"a","seq":1,"ciphertext":"zz","prev":"","hash":""}]}'])
    assert.equal((await inspectBallots(t)).ok, false, t);
});
test('the count is right: single seat, several seats, abstentions', async () => {
  const { keys, exp, shares } = await setup();
  const r = await tally(fake, { ballots: exp, shareTexts: [shares[4], shares[0], shares[2]], signKeyText: keys['signing.key'] });
  assert.equal(r.ballots, 7);
  assert.deepEqual(r.counts.pres, { abstain: 1, candidates: { ann: 4, bob: 2 } });
  assert.deepEqual(r.counts.sen, { abstain: 1, candidates: { x: 5, y: 6, z: 1 } });
  const body = JSON.parse(r.body); assert.deepEqual(Object.keys(body), ['chain', 'ballots', 'chainTip', 'counts']); assert.equal(body.chainTip, exp.ballots[6].hash);
});
test('the signed results verify, and any change to them or the wrong key does not', async () => {
  const { keys, exp, shares } = await setup(), r = await tally(fake, { ballots: exp, shareTexts: shares.slice(0, 3), signKeyText: keys['signing.key'] });
  const file = JSON.stringify({ body: r.body, signature: r.signature });
  assert.equal((await checkResults(fake, { resultsText: file, signPubText: keys['signing.pub'] })).ok, true);
  const forged = JSON.stringify({ body: r.body.replace('"ann":4', '"ann":9'), signature: r.signature });
  assert.equal((await checkResults(fake, { resultsText: forged, signPubText: keys['signing.pub'] })).ok, false);
  const other = await makeKeys(fake); assert.equal((await checkResults(fake, { resultsText: file, signPubText: other['signing.pub'] })).ok, false);
  assert.equal((await checkResults(fake, { resultsText: 'x', signPubText: keys['signing.pub'] })).ok, false);
  assert.equal((await checkResults(fake, { resultsText: file, signPubText: '***' })).ok, false);
});
test('every way the count can be refused says why', async () => {
  const { keys, exp, shares } = await setup(), s = keys['signing.key'], go = (o) => tally(fake, { ballots: exp, shareTexts: shares.slice(0, 3), signKeyText: s, ...o });
  await assert.rejects(go({ shareTexts: shares.slice(0, 2) }), /Three key shares/);
  await assert.rejects(go({ shareTexts: [shares[0], shares[0], shares[1]] }), /same key share was added twice/);
  const other = await makeKeys(fake); await assert.rejects(go({ shareTexts: [shares[0], shares[1], other.shares[2]] }), /do not fit together/);
  await assert.rejects(go({ shareTexts: other.shares.slice(0, 3) }), /could not be opened/);                 // fit together, but are another election's
  await assert.rejects(go({ ballots: { ...exp, inboxCount: 1 } }), /still waiting to be sealed/);
  const broken = structuredClone(exp); broken.ballots[0].hash = '00'.repeat(32); await assert.rejects(go({ ballots: broken }), /chain of ballots is broken/);
});
test('hex and base64 helpers round-trip', () => { const u = rnd(40); assert.deepEqual(fromB64(b64(u)), u); assert.equal(hex(Uint8Array.from([0, 15, 255])), '000fff'); });

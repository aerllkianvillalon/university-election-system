// Proves the browser page's code and the command-line tool agree, using the REAL cryptography. Needs `npm install` in packages/count and packages/cli.
//   node packages/count/crosscheck.mjs      (prints PASS lines; exits 1 on any FAIL)
// 1. keys made by this code are used by `ev tally`;  2. ballots sealed with libsodium are counted by both and the counts are equal;
// 3. each tool accepts the other's signed results;   4. a tampered ballot and a wrong share are refused by both.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import _s from 'libsodium-wrappers'; import { real } from './adapter.mjs'; import { makeKeys, inspectBallots, tally, checkResults, fromB64 } from './core.mjs';
await _s.ready; const here = path.dirname(fileURLToPath(import.meta.url)), EV = path.join(here, '../cli/ev.mjs'), T = fs.mkdtempSync(path.join(os.tmpdir(), 'xcheck-'));
let fail = 0; const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fail = 1; };
const ev = (...a) => { try { return { out: execFileSync('node', [EV, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), code: 0 }; } catch (e) { return { out: String(e.stderr), code: e.status }; } };
const w = (n, t) => { const p = path.join(T, n); fs.writeFileSync(p, t); return p; };

const k = await makeKeys(real); w('election.pub', k['election.pub']); w('signing.pub', k['signing.pub']); const signKey = w('signing.key', k['signing.key']); const shares = k.shares.map((s, i) => w(`share-${i + 1}.txt`, s));
const pk = fromB64(k['election.pub']);
const sha = (b) => crypto.createHash('sha256').update(b).digest(), lp = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); }, i64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const sel = (c, ids, abstain = false) => ({ contestId: c, abstain, candidateIds: ids });
const plain = [[sel('P', ['a']), sel('S', ['x', 'y'])], [sel('P', ['b']), sel('S', ['x', 'z'])], [sel('P', [], true), sel('S', ['y', 'z'])], [sel('P', ['a']), sel('S', ['x', 'y'])], [sel('P', ['a']), sel('S', ['y', 'z'])]];
const cts = plain.map((selections) => { const j = Buffer.from(JSON.stringify({ round: 1, selections })), m = new Uint8Array(Math.max(256, 2 + j.length)); m[0] = j.length >> 8; m[1] = j.length & 255; m.set(j, 2); return Buffer.from(_s.crypto_box_seal(m, pk)); });
let prev = sha(Buffer.from('main')); const ballots = cts.map((ct, i) => { const id = `b${i + 1}`, h = sha(Buffer.concat([lp(prev), lp(Buffer.from('main')), lp(Buffer.from(id)), lp(ct), lp(i64(i + 1))])); const r = { id, seq: i + 1, ciphertext: ct.toString('hex'), prev: prev.toString('hex'), hash: h.toString('hex') }; prev = h; return r; });
const exp = { chain: 'main', inboxCount: 0, ballots }, file = w('ballots.json', JSON.stringify(exp));

ok('ev verify accepts the export', ev('verify', '--ballots', file).code === 0); ok('browser code accepts the export', (await inspectBallots(JSON.stringify(exp))).ok);
const cli = ev('tally', '--ballots', file, '--shares', shares.slice(0, 3).join(','), '--sign', signKey, '--out', path.join(T, 'cli.json')); ok('ev tally counts with keys made by the browser code', cli.code === 0);
const mine = await tally(real, { ballots: exp, shareTexts: [shares[4], shares[1], shares[2]].map((f) => fs.readFileSync(f, 'utf8')), signKeyText: k['signing.key'] }); ok('browser code counts with three other shares', mine.ballots === 5);
const cliBody = JSON.parse(JSON.parse(fs.readFileSync(path.join(T, 'cli.json'), 'utf8')).body), norm = (c) => JSON.stringify(Object.keys(c).sort().map((x) => [x, c[x].abstain, Object.entries(c[x].candidates).sort()]));
ok('both tools give the same counts', norm(cliBody.counts) === norm(mine.counts)); ok('and the same chain tip', cliBody.chainTip === JSON.parse(mine.body).chainTip);
ok('expected counts: P a=3 b=1 abstain 1', mine.counts.P.candidates.a === 3 && mine.counts.P.candidates.b === 1 && mine.counts.P.abstain === 1);
const mineFile = w('mine.json', JSON.stringify({ body: mine.body, signature: mine.signature }));
ok('ev verify-results accepts the browser code’s results', ev('verify-results', '--results', mineFile, '--pub', path.join(T, 'signing.pub')).code === 0);
ok('browser code accepts ev’s results', (await checkResults(real, { resultsText: fs.readFileSync(path.join(T, 'cli.json'), 'utf8'), signPubText: k['signing.pub'] })).ok);
const bad = structuredClone(exp); bad.ballots[2].ciphertext = bad.ballots[2].ciphertext.replace(/^../, '00'); const badFile = w('bad.json', JSON.stringify(bad));
ok('both refuse a tampered ballot', ev('tally', '--ballots', badFile, '--shares', shares.slice(0, 3).join(','), '--sign', signKey, '--out', path.join(T, 'x.json')).code !== 0 && !(await inspectBallots(JSON.stringify(bad))).ok);
const other = await makeKeys(real); ok('both refuse another election’s shares', await tally(real, { ballots: exp, shareTexts: other.shares.slice(0, 3), signKeyText: k['signing.key'] }).then(() => false, () => true)
  && ev('tally', '--ballots', file, '--shares', other.shares.slice(0, 3).map((s, i) => w(`o${i}.txt`, s)).join(','), '--sign', signKey, '--out', path.join(T, 'y.json')).code !== 0);
fs.rmSync(T, { recursive: true, force: true }); process.exit(fail);

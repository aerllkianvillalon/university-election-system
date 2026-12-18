// The count, as plain functions. No file or network access: everything it needs from the outside world is passed in, so the same code runs in the offline
// browser page (real libsodium) and in tests (stand-ins). It does exactly what `ev keygen`, `ev verify`, `ev tally` and `ev verify-results` do, and writes
// the same file formats, so either tool can check the other's output.
//
// `c` is the crypto adapter:
//   boxKeypair() -> { publicKey, privateKey }         signKeypair() -> { publicKey, privateKey }
//   split(secret, parts, needed) -> shares[]          combine(shares) -> secret
//   publicFromPrivate(privateKey) -> publicKey        sealOpen(ciphertext, publicKey, privateKey) -> bytes | null
//   signDetached(message, privateKey) -> sig          verifyDetached(sig, message, publicKey) -> boolean
// Keys, shares and signatures are Uint8Array. Files hold them as base64 text.

const enc = new TextEncoder();
export const b64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
export const fromB64 = (s) => Uint8Array.from(atob(String(s).trim()), (ch) => ch.charCodeAt(0));
export const hex = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (h) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
export const sha256 = async (u) => new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', u));
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const lp = (b) => { const l = new Uint8Array(4); new DataView(l.buffer).setUint32(0, b.length); return cat(l, b); };
const i64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };
// Must match ballots.entry_hash in SQL and entryHash in packages/cli/ev.mjs byte for byte.
const entryHash = (prev, chain, id, ct, seq) => sha256(cat(lp(prev), lp(enc.encode(chain)), lp(enc.encode(id)), lp(ct), lp(i64(seq))));

/** How many links of the chain are broken (0 means every ballot is intact and in order). */
export async function brokenLinks(exp) {
  let prev = await sha256(enc.encode(exp.chain)), bad = 0, s = 0;
  for (const r of exp.ballots) {
    s++; const h = hex(await entryHash(prev, exp.chain, r.id, fromHex(r.ciphertext), r.seq));
    if (r.seq !== s || r.prev !== hex(prev) || r.hash !== h) bad++;
    prev = fromHex(r.hash);
  }
  return bad;
}

/** Reads an exported ballots file and says whether it can be counted. Never throws on a bad file. */
export async function inspectBallots(text) {
  let exp; try { exp = JSON.parse(text); } catch { return { ok: false, message: 'That is not a ballots file from “ev export-ballots”.' }; }
  if (!exp || typeof exp.chain !== 'string' || !Array.isArray(exp.ballots) || typeof exp.inboxCount !== 'number') return { ok: false, message: 'That is not a ballots file from “ev export-ballots”.' };
  if (exp.ballots.some((r) => !r || typeof r.id !== 'string' || typeof r.ciphertext !== 'string' || !/^[0-9a-f]*$/.test(r.ciphertext) || typeof r.prev !== 'string' || typeof r.hash !== 'string' || !Number.isInteger(r.seq))) return { ok: false, message: 'The ballots file is damaged: some ballots are missing details.' };
  const bad = await brokenLinks(exp);
  return { ok: bad === 0 && exp.inboxCount === 0, exp, chain: exp.chain, count: exp.ballots.length, inboxCount: exp.inboxCount, broken: bad,
    tip: exp.ballots.length ? exp.ballots[exp.ballots.length - 1].hash : null,
    message: bad ? `${bad} link${bad === 1 ? '' : 's'} in the chain ${bad === 1 ? 'is' : 'are'} broken. Do not count these ballots; ask IT to export again and investigate.`
      : exp.inboxCount !== 0 ? `${exp.inboxCount} ballot${exp.inboxCount === 1 ? ' is' : 's are'} still waiting to be sealed. Seal everything before counting.` : `All ${exp.ballots.length} ballots are intact.` };
}

/** The key ceremony: one election key pair, one signing key pair, and the election key split into `parts` shares of which `needed` rebuild it. */
export async function makeKeys(c, parts = 5, needed = 3) {
  const kp = await c.boxKeypair(), sg = await c.signKeypair(), shares = await c.split(kp.privateKey, parts, needed);
  return { 'election.pub': b64(kp.publicKey), 'signing.pub': b64(sg.publicKey), 'signing.key': b64(sg.privateKey), shares: shares.map(b64),
    fingerprint: hex(await sha256(kp.publicKey)).slice(0, 16) };
}

const unpad = (m) => { const n = (m[0] << 8) | m[1]; return JSON.parse(new TextDecoder().decode(m.slice(2, 2 + n))); };
const shuffle = (a) => { const r = globalThis.crypto.getRandomValues(new Uint32Array(a.length)); return a.map((x, i) => [r[i], x]).sort((p, q) => p[0] - q[0]).map(([, x]) => x); };   // order carries no information

/** Counts one chain. `shareTexts` are the base64 contents of the key-share files; `signKeyText` is signing.key. Throws Error with a plain-English message. */
export async function tally(c, { ballots, shareTexts, signKeyText }) {
  if (ballots.inboxCount !== 0) throw new Error('Some ballots are still waiting to be sealed. Seal everything before counting.');
  if (await brokenLinks(ballots)) throw new Error('The chain of ballots is broken, so they will not be counted.');
  if (shareTexts.length < 3) throw new Error('Three key shares are needed.');
  if (new Set(shareTexts.map((t) => t.trim())).size !== shareTexts.length) throw new Error('The same key share was added twice. Each key holder has a different one.');
  let sk; try { sk = await c.combine(shareTexts.map(fromB64)); } catch { throw new Error('These key shares do not fit together. Check that each file is a different, unaltered share.'); }
  const pk = await c.publicFromPrivate(sk), plain = [];
  for (const r of ballots.ballots) {
    const m = await c.sealOpen(fromHex(r.ciphertext), pk, sk);
    if (!m) throw new Error(`Ballot ${r.seq} could not be opened. These are probably not the right key shares for this election.`);
    plain.push(unpad(m));
  }
  const counts = {};
  for (const b of shuffle(plain)) for (const s of b.selections) { const k = (counts[s.contestId] ??= { abstain: 0, candidates: {} });
    if (s.abstain) k.abstain++; else for (const id of s.candidateIds) k.candidates[id] = (k.candidates[id] || 0) + 1; }
  const body = JSON.stringify({ chain: ballots.chain, ballots: plain.length, chainTip: ballots.ballots.at(-1)?.hash ?? null, counts });
  const signature = b64(await c.signDetached(await sha256(enc.encode(body)), fromB64(signKeyText)));
  return { body, signature, counts, ballots: plain.length };
}

/** Checks a results file against the committee's signing.pub. */
export async function checkResults(c, { resultsText, signPubText }) {
  let r; try { r = JSON.parse(resultsText); } catch { return { ok: false, message: 'That is not a results file.' }; }
  if (typeof r?.body !== 'string' || typeof r?.signature !== 'string') return { ok: false, message: 'That is not a results file.' };
  let ok = false; try { ok = await c.verifyDetached(fromB64(r.signature), await sha256(enc.encode(r.body)), fromB64(signPubText)); } catch { ok = false; }
  if (!ok) return { ok: false, message: 'The signature does not match. Do not trust this file.' };
  const b = JSON.parse(r.body); return { ok: true, message: `Signature is valid. Chain “${b.chain}”, ${b.ballots} ballots.`, body: b };
}

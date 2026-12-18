// The page. Plain DOM, no framework, no network calls: it is meant to be opened from a file on an offline computer.
import { real as c } from './adapter.mjs';
import { makeKeys, inspectBallots, tally, checkResults } from './core.mjs';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const readText = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsText(f); });
const save = (name, text) => { const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name }); document.body.append(a); a.click(); a.remove(); };

// ---- offline notice ----
const net = () => { const on = navigator.onLine; $('net').className = 'net ' + (on ? 'warn' : 'good');
  $('net').textContent = on ? 'This computer looks connected to the internet. Disconnect it (turn off Wi-Fi and unplug the cable) before you load any key share.' : 'This computer is offline. Good. Keep it offline until you are done.'; };
addEventListener('online', net); addEventListener('offline', net); net();

// ---- tabs ----
const tabs = ['keys', 'count', 'check'];
const show = (t) => { for (const x of tabs) { $('tab-' + x).setAttribute('aria-selected', String(x === t)); $('panel-' + x).hidden = x !== t; } };
for (const t of tabs) $('tab-' + t).addEventListener('click', () => show(t)); show('count');

// ---- make keys ----
$('make').addEventListener('click', async () => {
  const k = await makeKeys(c), box = $('keys-out'); box.replaceChildren();
  const files = [['election.pub', k['election.pub'], 'Public. Goes into the server settings and the Set up election tab.'], ['signing.pub', k['signing.pub'], 'Public. Goes into the Set up election tab, and is used to check results.'], ['signing.key', k['signing.key'], 'Secret. The committee chair keeps this and nobody else.'],
    ...k.shares.map((s, i) => [`share-${i + 1}.txt`, s, `Secret. Give to key holder ${i + 1} only. Any three shares can count the votes.`])];
  box.append(el('p', { className: 'note' }, `Fingerprint of the election key: ${k.fingerprint}. Read it aloud to the key holders so everyone knows they hold keys for the same election.`),
    el('p', { className: 'warn-box' }, 'These files exist only on this page. If you close or reload it, they are gone. Save every one now, each secret file to a different person’s drive.'));
  for (const [name, text, what] of files) box.append(el('div', { className: 'row' }, el('div', {}, el('strong', {}, name), el('small', {}, what)), el('button', { type: 'button', onclick: () => save(name, text) }, 'Save')));
  box.append(el('button', { type: 'button', className: 'primary', onclick: () => { for (const [n, t] of files) save(n, t); } }, 'Save all 8 files'));
  $('make').textContent = 'Make a new set of keys'; });

// ---- count ----
const st = { ballots: null, shares: [], sign: null };
const refresh = () => {
  $('shares-list').replaceChildren(...st.shares.map((s, i) => el('li', {}, s.name, ' ', el('button', { type: 'button', className: 'link', onclick: () => { st.shares.splice(i, 1); refresh(); } }, 'Remove'))));
  $('shares-note').textContent = st.shares.length >= 3 ? `${st.shares.length} shares added. That is enough.` : `${st.shares.length} of 3 shares added. Each key holder adds their own file.`;
  $('sign-note').textContent = st.sign ? `Signing key added (${st.sign.name}).` : 'Not added yet.';
  $('go').disabled = !(st.ballots?.ok && st.shares.length >= 3 && st.sign); };
$('f-ballots').addEventListener('change', async (e) => { const f = e.target.files[0]; st.ballots = null; $('ballots-note').className = 'note'; if (!f) return refresh();
  const r = await inspectBallots(await readText(f)); st.ballots = r; $('ballots-note').className = 'note ' + (r.ok ? 'good' : 'bad');
  $('ballots-note').textContent = r.ok ? `${r.message} Chain “${r.chain}”, last link ${r.tip?.slice(0, 16) ?? '—'}…` : r.message; refresh(); });
$('f-shares').addEventListener('change', async (e) => { const picked = [...e.target.files]; e.target.value = ''; for (const f of picked) { const text = (await readText(f)).trim(); if (!text) continue; if (st.shares.some((s) => s.text === text)) continue; st.shares.push({ name: f.name, text }); } refresh(); });
$('f-sign').addEventListener('change', async (e) => { const f = e.target.files[0]; st.sign = f ? { name: f.name, text: (await readText(f)).trim() } : null; refresh(); });
$('go').addEventListener('click', async () => {
  const out = $('count-out'); out.replaceChildren(); $('go').disabled = true;
  try {
    const r = await tally(c, { ballots: st.ballots.exp, shareTexts: st.shares.map((s) => s.text), signKeyText: st.sign.text });
    const file = JSON.stringify({ body: r.body, signature: r.signature }, null, 2);
    out.append(el('h3', {}, `Counted ${r.ballots} ballots`), el('p', { className: 'note good' }, 'The key shares and the signing key have been cleared from this page.'));
    for (const [contest, v] of Object.entries(r.counts)) out.append(el('table', {}, el('caption', {}, `Contest ${contest}`), el('tbody', {}, ...Object.entries(v.candidates).sort((a, b) => b[1] - a[1]).map(([id, n]) => el('tr', {}, el('th', { scope: 'row' }, id), el('td', {}, String(n)))), el('tr', {}, el('th', { scope: 'row' }, 'Abstained'), el('td', {}, String(v.abstain))))));
    out.append(el('p', { className: 'note' }, 'Candidates are shown by their ID here. The Results tab of the staff console shows names after you import this file.'),
      el('button', { type: 'button', className: 'primary', onclick: () => save(`results-${r.ballots}-${st.ballots.chain}.json`, file) }, 'Save results.json'));
    st.shares = []; st.sign = null; $('f-sign').value = ''; $('f-shares').value = '';   // so the same files can be chosen again for the next chain
  } catch (err) { out.append(el('p', { className: 'note bad' }, err.message)); }
  refresh(); });

// ---- check results ----
const chk = { results: null, pub: null };
const chkGo = async () => { if (!chk.results || !chk.pub) return; const r = await checkResults(c, { resultsText: chk.results, signPubText: chk.pub }); $('check-out').className = 'note ' + (r.ok ? 'good' : 'bad'); $('check-out').textContent = r.message; };
$('f-results').addEventListener('change', async (e) => { const f = e.target.files[0]; chk.results = f ? await readText(f) : null; chkGo(); });
$('f-pub').addEventListener('change', async (e) => { const f = e.target.files[0]; chk.pub = f ? (await readText(f)).trim() : null; chkGo(); });
refresh();

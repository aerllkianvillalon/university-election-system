// First-run wizard: starts a brand-new installation from the browser. Shown only while nothing is set up yet and the installer has set a setup key.
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { siteInfo } from '../../lib/api/client';
import { startFirstRun, type FirstRunResult } from '../../lib/api/staff';
import { ActionLink, Button, Card, Eyebrow } from '../../components/ui/Primitives';

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const suggest = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).join('.').replace(/[^a-z0-9.]/g, '').slice(0, 32);

function Person({ n, name, username, onName, onUsername }: { n: number; name: string; username: string; onName: (v: string) => void; onUsername: (v: string) => void }) {
  return <fieldset className="field-group"><legend>Administrator {n}</legend>
    <div className="field"><label htmlFor={`an${n}`}>Full name</label><input id={`an${n}`} value={name} autoComplete="off" maxLength={80} required onChange={(e) => { const v = e.target.value; if (!username || username === suggest(name)) onUsername(suggest(v)); onName(v); }} /></div>
    <div className="field"><label htmlFor={`au${n}`}>Username</label><input id={`au${n}`} value={username} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={32} required onChange={(e) => onUsername(e.target.value.toLowerCase())} />
      <small>3 to 32 lowercase letters, numbers, dots, dashes or underscores. They sign in with this.</small></div></fieldset>;
}

function Codes({ result, org }: { result: FirstRunResult; org: string }) {
  const print = () => window.print();
  return <><div className="page-head"><div><Eyebrow>{org}</Eyebrow><h1>Your election is created.</h1><p>Give each administrator their own one-time code, in person. They open <strong>Staff sign-in → Set up your account</strong>, enter the code, then choose a password and link an authenticator app.</p></div></div>
    <Card className="form-card" style={{ maxWidth: 560 }}>
      <div className="form-message" role="status">These codes are shown once. Each works for {result.days} days and only one time. Print or write them down now.</div>
      <ul className="runbook" aria-label="One-time setup codes">{result.admins.map((a) => <li key={a.username}><strong>{a.name}</strong><span>Username <code>{a.username}</code> · code <code style={{ fontSize: 18, letterSpacing: '.04em' }}>{a.code}</code></span></li>)}</ul>
      <div className="control-row"><Button variant="secondary" onClick={print}>Print the codes</Button><ActionLink to="/staff/setup">Set up my account</ActionLink></div>
    </Card>
    <Card className="form-card" style={{ maxWidth: 560, marginTop: 16 }}><h2 style={{ fontSize: 18 }}>What happens next</h2>
      <ol className="runbook"><li><strong>Both administrators set up their accounts</strong><span>Each opens Set up your account and uses their own code.</span></li>
        <li><strong>Sign in and open Setup</strong><span>Add the voting times, positions and candidates, the voter roll and the two public keys.</span></li>
        <li><strong>Lock the election</strong><span>One administrator requests it and the other approves.</span></li></ol></Card></>;
}

export function FirstRun() {
  const [token, setToken] = useState(''), [org, setOrg] = useState('');
  const [admins, setAdmins] = useState([{ name: '', username: '' }, { name: '', username: '' }]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState<FirstRunResult | null>(null), [orgDone, setOrgDone] = useState('');
  if (result) return <Codes result={result} org={orgDone} />;
  if (siteInfo.empty && !siteInfo.enabled) return <><div className="page-head"><div><Eyebrow>Welcome</Eyebrow><h1>One step before you can start.</h1><p>This system is installed but has no election yet. Whoever installed it needs to choose a setup key and turn the setup page on.</p></div></div>
    <Card className="form-card" style={{ maxWidth: 560 }}><h2 style={{ fontSize: 18 }}>For the person who installed it</h2>
      <ol className="runbook"><li><strong>Choose a setup key</strong><span>Any long password of at least 16 characters.</span></li><li><strong>Add it to the server’s settings</strong><span>Set <code>BOOTSTRAP_TOKEN</code> to that key, then restart the API.</span></li><li><strong>Reload this page</strong><span>The setup form appears. Give the key only to the person who will run the election.</span></li></ol></Card></>;
  if (!siteInfo.firstRun) return <><div className="page-head"><div><Eyebrow>Staff</Eyebrow><h1>This election is already set up.</h1><p>Starting a new election from the browser works only on a fresh installation. If you are an administrator, sign in or use your one-time code.</p></div></div>
    <div className="control-row"><ActionLink to="/staff/login">Staff sign-in</ActionLink><ActionLink to="/staff/setup" variant="secondary">Set up your account</ActionLink></div></>;
  const set = (i: number, k: 'name' | 'username', v: string) => setAdmins((a) => a.map((x, j) => j === i ? { ...x, [k]: v } : x));
  async function submit(e: FormEvent) {
    e.preventDefault(); if (busy) return; setError('');
    const names = admins.map((a) => a.username.trim());
    if (org.trim().length < 2) return setError('Enter the name of your organization.');
    if (admins.some((a) => !a.name.trim() || !USERNAME.test(a.username.trim()))) return setError('Each administrator needs a full name and a username of 3 to 32 lowercase letters, numbers, dots, dashes or underscores.');
    if (new Set(names).size !== names.length) return setError('The two administrators need different usernames.');
    setBusy(true);
    const r = await startFirstRun(token, org.trim(), admins.map((a) => ({ name: a.name.trim(), username: a.username.trim() })));
    setBusy(false);
    if (r.ok) { siteInfo.firstRun = false; setOrgDone(org.trim()); setResult(r.data); } else setError(r.message);
  }
  return <><div className="page-head"><div><Eyebrow>Welcome</Eyebrow><h1>Set up your election.</h1><p>This takes a minute. You name your organization and the two administrators who will run the election. Everything else is done after they sign in.</p></div></div>
    <Card className="form-card" style={{ maxWidth: 560 }}>
      <form noValidate onSubmit={submit}>
        <div className="field"><label htmlFor="token">Setup key</label><input id="token" type="password" value={token} autoComplete="off" spellCheck={false} required onChange={(e) => setToken(e.target.value)} /><small>The key whoever installed this system chose (<code>BOOTSTRAP_TOKEN</code>). Ask them if you don’t have it.</small></div>
        <div className="field"><label htmlFor="org">Organization name</label><input id="org" value={org} maxLength={80} autoComplete="organization" placeholder="Student Council" required onChange={(e) => setOrg(e.target.value)} /></div>
        <p style={{ color: 'var(--muted)', fontSize: 14 }}>Two administrators are required: locking the election needs one to request it and the other to approve.</p>
        {admins.map((a, i) => <Person key={i} n={i + 1} name={a.name} username={a.username} onName={(v) => set(i, 'name', v)} onUsername={(v) => set(i, 'username', v)} />)}
        {error && <div className="form-message" role="alert">{error}</div>}
        <Button className="btn-block form-submit" type="submit" disabled={busy || !token}>{busy ? 'Setting up…' : 'Create the election'}</Button>
        <div className="form-links"><p style={{ fontSize: 13, color: 'var(--muted)' }}>Already have an account? <Link to="/staff/login">Staff sign-in</Link></p></div>
      </form></Card></>;
}

// Overview extras: turnout by hour, turnout by course / year / section, and "has this Student ID voted?".
// Everything here comes from the participation record (who took part, hour only) and the roll. Nothing can show how anyone voted.
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Card, StatusPill } from '../../components/ui/Primitives';
import { hoursFor, pctOf } from '../../lib/turnout';
import { staff, type StaffElection, type TurnoutDetails, type TurnoutGroup, type VoterStatus } from '../../lib/api/staff';

const DIM_LABEL = { program: 'Course', year: 'Year', section: 'Section' } as const;
type Dim = keyof typeof DIM_LABEL;
const hourLabel = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric' });
const dayLabel = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

function HourChart({ hours }: { hours: { t: number; online: number; lab: number }[] }) {
  if (!hours.length) return <p style={{ color: 'var(--muted)' }}>No votes yet. The chart appears with the first vote.</p>;
  const W = 640, H = 150, L = 30, B = 22, T = 8, n = hours.length, gap = n > 60 ? 1 : 3, bw = Math.max(2, (W - L) / n - gap), max = Math.max(1, ...hours.map((h) => h.online + h.lab));
  const y = (v: number) => T + (H - T - B) * (1 - v / max), x = (i: number) => L + i * ((W - L) / n);
  const total = hours.reduce((s, h) => s + h.online + h.lab, 0), peak = hours.reduce((p, h) => (h.online + h.lab > p.online + p.lab ? h : p), hours[0]);
  const every = Math.max(1, Math.ceil(n / 7));
  return <div>
    <svg viewBox={`0 0 ${W} ${H}`} className="hour-chart" role="img" aria-label={`Votes per hour. ${total.toLocaleString()} votes in ${n} hour${n === 1 ? '' : 's'}. The busiest hour was ${hourLabel(peak.t)} on ${dayLabel(peak.t)} with ${(peak.online + peak.lab).toLocaleString()}.`}>
      <line x1={L} x2={W} y1={y(0)} y2={y(0)} className="axis" /><line x1={L} x2={W} y1={y(max)} y2={y(max)} className="axis faint" />
      <text x={L - 6} y={y(max) + 4} textAnchor="end" className="tick">{max}</text><text x={L - 6} y={y(0) + 4} textAnchor="end" className="tick">0</text>
      {hours.map((h, i) => { const on = y(h.online) , both = y(h.online + h.lab); return <g key={h.t}>
        <title>{`${dayLabel(h.t)}, ${hourLabel(h.t)}: ${h.online + h.lab} vote${h.online + h.lab === 1 ? '' : 's'}${h.lab ? ` (${h.lab} in a lab)` : ''}`}</title>
        {h.online > 0 && <rect x={x(i)} y={on} width={bw} height={y(0) - on} className="bar-online" />}
        {h.lab > 0 && <rect x={x(i)} y={both} width={bw} height={on - both} className="bar-lab" />}
        {i % every === 0 && <text x={x(i) + bw / 2} y={H - 6} textAnchor="middle" className="tick">{new Date(h.t).getHours() === 0 || i === 0 ? `${dayLabel(h.t)}` : hourLabel(h.t)}</text>}</g>; })}
    </svg>
    <p className="chart-key"><span className="sw online" /> Online {hours.some((h) => h.lab) && <><span className="sw lab" /> In a lab</>}</p>
    <details><summary>Show as a table</summary><table className="data-table"><thead><tr><th scope="col">Hour</th><th scope="col">Online</th><th scope="col">Lab</th></tr></thead>
      <tbody>{hours.filter((h) => h.online + h.lab > 0).map((h) => <tr key={h.t}><th scope="row">{dayLabel(h.t)}, {hourLabel(h.t)}</th><td>{h.online}</td><td>{h.lab}</td></tr>)}</tbody></table></details>
  </div>;
}

function Groups({ d }: { d: TurnoutDetails }) {
  const dims = (Object.keys(DIM_LABEL) as Dim[]).filter((k) => d.groups[k].length > 0), [pick, setPick] = useState<Dim | null>(null);
  if (!dims.length) return <p style={{ color: 'var(--muted)' }}>The voter roll has no course, year or section columns, so there is nothing to break down. Add them to the roll in Set up election to see turnout by group.</p>;
  const dim = pick && dims.includes(pick) ? pick : dims[0], rows: TurnoutGroup[] = [...d.groups[dim]].sort((a, b) => pctOf(a) - pctOf(b) || a.value.localeCompare(b.value, undefined, { numeric: true }));
  return <>
    <div className="chip-row" role="group" aria-label="Group turnout by">{dims.map((k) => <button key={k} type="button" className="chip" aria-pressed={dim === k} onClick={() => setPick(k)}>{DIM_LABEL[k]}</button>)}</div>
    <p style={{ color: 'var(--muted)', fontSize: 13, margin: '4px 0 8px' }}>Lowest turnout first, so you can see where a reminder helps most.</p>
    <ul className="group-list">{rows.map((g) => { const p = pctOf(g); return <li key={g.value}><span className="g-name">{g.value}</span>
      <span className="turnout-bar small" role="img" aria-label={`${g.voted} of ${g.eligible} (${p}%)`}><span style={{ width: `${p}%` }} /></span>
      <span className="g-num"><strong>{p}%</strong> <small>{g.voted.toLocaleString()} of {g.eligible.toLocaleString()}</small></span></li>; })}</ul>
    {d.noGroup > 0 && dim === 'program' && <p style={{ color: 'var(--muted)', fontSize: 13 }}>{d.noGroup.toLocaleString()} voter{d.noGroup === 1 ? ' has' : 's have'} no course on the roll and {d.noGroup === 1 ? 'is' : 'are'} not shown here.</p>}
  </>;
}

function Lookup({ e }: { e: StaffElection }) {
  const [id, setId] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [res, setRes] = useState<{ id: string; s: VoterStatus } | null>(null);
  async function go(ev: FormEvent) {
    ev.preventDefault(); const q = id.trim(); if (!q || busy) return; setBusy(true); setError(''); setRes(null);
    const r = await staff.voterStatus(e.id, q); setBusy(false); r.ok ? setRes({ id: q, s: r.data }) : setError(r.message);
  }
  const s = res?.s;
  return <form onSubmit={(ev) => void go(ev)} noValidate>
    <div className="field"><label htmlFor="lookup-id">Student ID</label>
      <div className="control-row"><input id="lookup-id" value={id} maxLength={32} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(ev) => { setId(ev.target.value); setRes(null); setError(''); }} style={{ maxWidth: 260 }} /><Button type="submit" disabled={busy || !id.trim()}>{busy ? 'Checking…' : 'Check'}</Button></div>
      <small>Type the full Student ID to see whether that student has voted. Use it to remind people. It never shows how anyone voted, and each search is recorded in the Activity log with your name.</small></div>
    {error && <div className="form-message" role="alert">{error}</div>}
    {res && s && <div className="lookup-result" role="status">
      {!s.onRoll ? <><StatusPill>Not on the roll</StatusPill><p><strong>{res.id}</strong> is not on this election’s voter roll. Check the number, or the student may need to be added by an administrator before the roll is locked.</p></>
        : s.voted ? <><StatusPill tone="success">Voted</StatusPill><p><strong>{res.id}</strong> has voted{s.channel === 'LAB' ? ' in a lab' : ''}.</p></>
        : <><StatusPill tone="warning">Has not voted yet</StatusPill><p><strong>{res.id}</strong> has not voted yet.{s.channel === 'LAB' ? ' This student votes in a lab.' : s.registered ? ' They have an account and can sign in at the Vote page.' : ' They have not registered yet. They need their voucher code, or a claim code from Support requests.'}</p></>}
    </div>}
  </form>;
}

export function TurnoutPanels({ e, tick }: { e: StaffElection; tick: number }) {
  const [d, setD] = useState<TurnoutDetails | null>(null), [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    const load = () => void staff.turnoutDetails(e.id).then((r) => { if (!on) return; if (r.ok) { setD(r.data); setErr(''); } else setErr(r.message); });
    load(); const t = e.status === 'OPEN' ? window.setInterval(() => { if (!document.hidden) load(); }, 30_000) : 0;
    return () => { on = false; if (t) window.clearInterval(t); };
  }, [e.id, e.status, tick]);
  return <>
    <Card><h3 style={{ margin: '0 0 8px' }}>Votes per hour</h3>{err && !d ? <p role="alert">{err}</p> : d ? <HourChart hours={hoursFor(d.hourly, e.opensAt, e.closesAt)} /> : <p style={{ color: 'var(--muted)' }}>Loading…</p>}</Card>
    <Card><h3 style={{ margin: '0 0 8px' }}>Turnout by group</h3>{d ? <Groups d={d} /> : err ? <p role="alert">{err}</p> : <p style={{ color: 'var(--muted)' }}>Loading…</p>}</Card>
    <Card><h3 style={{ margin: '0 0 8px' }}>Has this student voted?</h3><Lookup e={e} /></Card>
  </>;
}

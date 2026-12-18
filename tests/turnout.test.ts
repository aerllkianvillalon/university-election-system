import { test } from 'node:test'; import assert from 'node:assert/strict';
import { hoursFor, pctOf, HOUR } from '../src/lib/turnout.ts';
const at = (iso: string) => Date.parse(iso);

test('no votes means no bars', () => assert.deepEqual(hoursFor([], '2026-12-03T00:00:00Z', null), []));
test('empty hours between votes are filled in so gaps are visible', () => {
  const r = hoursFor([{ hour: '2026-12-03T02:00:00Z', online: 2, lab: 0 }, { hour: '2026-12-03T05:00:00Z', online: 0, lab: 1 }], '2026-12-03T02:00:00Z', '2026-12-05T10:00:00Z', at('2026-12-03T05:30:00Z'));
  assert.deepEqual(r.map((h) => [new Date(h.t).getUTCHours(), h.online, h.lab]), [[2, 2, 0], [3, 0, 0], [4, 0, 0], [5, 0, 1]]);
});
test('the chart starts when voting opened and runs to now, so a quiet start shows', () => {
  const r = hoursFor([{ hour: '2026-12-03T04:00:00Z', online: 1, lab: 0 }], '2026-12-03T01:00:00Z', '2026-12-05T10:00:00Z', at('2026-12-03T06:10:00Z'));
  assert.equal(r.length, 6); assert.equal(r[0].t, at('2026-12-03T01:00:00Z')); assert.equal(r.at(-1)!.t, at('2026-12-03T06:00:00Z')); assert.equal(r[3].online, 1);
});
test('after the close the chart stops at the close hour', () => {
  const r = hoursFor([{ hour: '2026-12-03T04:00:00Z', online: 1, lab: 0 }], '2026-12-03T04:00:00Z', '2026-12-03T07:00:00Z', at('2026-12-09T00:00:00Z'));
  assert.equal(r.at(-1)!.t, at('2026-12-03T07:00:00Z'));
});
test('at most a week of bars is drawn, the most recent', () => {
  const r = hoursFor([{ hour: '2026-12-01T00:00:00Z', online: 1, lab: 0 }, { hour: '2026-12-20T00:00:00Z', online: 3, lab: 0 }], '2026-12-01T00:00:00Z', null, at('2026-12-20T00:30:00Z'));
  assert.equal(r.length, 168); assert.equal(r.at(-1)!.online, 3); assert.equal(r.at(-1)!.t - r[0].t, 167 * HOUR);
});
test('percentages round and never divide by zero', () => { assert.equal(pctOf({ voted: 1, eligible: 3 }), 33); assert.equal(pctOf({ voted: 0, eligible: 0 }), 0); assert.equal(pctOf({ voted: 5, eligible: 5 }), 100); });

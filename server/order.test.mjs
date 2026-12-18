// node --test server/order.test.mjs
import test from 'node:test'; import assert from 'node:assert/strict';
import { shuffled, orderMode } from './order.mjs';
const names = Array.from({ length: 8 }, (_, i) => `C${i}`);

test('same seed gives the same order, and the input is untouched', () => {
  const copy = names.slice();
  assert.deepEqual(shuffled(names, 'voter-1:contest-1'), shuffled(names, 'voter-1:contest-1'));
  assert.deepEqual(names, copy);
});
test('it is a permutation: nothing lost, nothing duplicated', () => {
  for (let s = 0; s < 200; s++) assert.deepEqual(shuffled(names, `s${s}`).slice().sort(), names.slice().sort());
});
test('different voters and different contests get different orders', () => {
  const orders = new Set(); for (let s = 0; s < 50; s++) orders.add(shuffled(names, `voter-${s}`).join());
  assert.ok(orders.size > 45, `expected nearly all distinct, got ${orders.size}`);
  assert.notDeepEqual(shuffled(names, 'v:contest-a'), shuffled(names, 'v:contest-b'));
});
test('fair: every candidate lands in every position about equally often', () => {
  const N = 12000, n = 4, counts = Array.from({ length: n }, () => Array(n).fill(0));
  for (let s = 0; s < N; s++) shuffled(['a', 'b', 'c', 'd'], `seed-${s}`).forEach((c, pos) => counts[pos][c.charCodeAt(0) - 97]++);
  for (const row of counts) for (const c of row) assert.ok(Math.abs(c - N / n) < N / n * 0.08, `position count ${c} too far from ${N / n}`);
});
test('tiny lists', () => { assert.deepEqual(shuffled([], 'x'), []); assert.deepEqual(shuffled(['only'], 'x'), ['only']); });
test('BALLOT_ORDER accepts alpha or random, defaults to alpha, and refuses anything else', () => {
  assert.equal(orderMode(undefined), 'alpha'); assert.equal(orderMode('Random'), 'random');
  assert.throws(() => orderMode('shuffle'), /BALLOT_ORDER/);
});

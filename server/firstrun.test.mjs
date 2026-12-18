import { test } from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import { slugify, tokenOk, cleanUsername } from './firstrun.mjs';
test('slugify makes a safe short name', () => {
  assert.equal(slugify('BS IT Society'), 'bs-it-society'); assert.equal(slugify('  Ñandú’s   Council! '), 'nandu-s-council'); assert.equal(slugify('Student Council 2026'), 'student-council-2026');
  assert.equal(slugify('!!!'), ''); assert.ok(slugify('x'.repeat(100)).length <= 40); assert.match(slugify('A'.repeat(39) + ' b c'), /^[a-z0-9-]+$/); assert.ok(!slugify('a'.repeat(39) + ' b').endsWith('-'));
});
test('the setup key must match exactly and may not be empty', () => {
  assert.equal(tokenOk('correct-horse-battery', 'correct-horse-battery', crypto), true); assert.equal(tokenOk(' correct-horse-battery \n', 'correct-horse-battery', crypto), true);
  assert.equal(tokenOk('wrong', 'correct-horse-battery', crypto), false); assert.equal(tokenOk('', 'correct-horse-battery', crypto), false);
  assert.equal(tokenOk(undefined, 'correct-horse-battery', crypto), false); assert.equal(tokenOk('x', undefined, crypto), false); assert.equal(tokenOk(['correct-horse-battery'], 'correct-horse-battery', crypto), false);
});
test('usernames are lowercased and trimmed', () => assert.equal(cleanUsername('  Maria.S '), 'maria.s'));

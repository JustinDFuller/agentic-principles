import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALPHABET, didYouMean, generateId, isId, kindOfId, normalizeId } from '../../src/records/ids.ts';

test('generated ids match the pattern', () => {
  for (const kind of ['principle', 'term', 'relation', 'case', 'draft', 'session'] as const) {
    const id = generateId(kind);
    assert.match(id, /^[PTRCDS]-[0-9A-HJKMNP-TV-Z]{7}$/);
    assert.equal(kindOfId(id), kind);
    assert.ok(isId(id, kind));
  }
  assert.ok(![...generateId('principle').slice(2)].some((c) => !ALPHABET.includes(c)));
});

test('normalizeId handles case, O/I/L substitutions, missing hyphen', () => {
  assert.equal(normalizeId('p-abcdefg'), 'P-ABCDEFG');
  assert.equal(normalizeId('P-ABCDEFO'), 'P-ABCDEF0');
  assert.equal(normalizeId('P-ABCDEFI'), 'P-ABCDEF1');
  assert.equal(normalizeId('P-ABCDEFL'), 'P-ABCDEF1');
  assert.equal(normalizeId('PABCDEFG'), 'P-ABCDEFG');
  assert.equal(normalizeId('  t-0000001 '), 'T-0000001');
});

test('normalizeId rejects garbage', () => {
  assert.equal(normalizeId('hello'), null);
  assert.equal(normalizeId('X-1234567'), null);
  assert.equal(normalizeId('P-123'), null);
  assert.equal(normalizeId('P-12345678'), null);
  assert.equal(normalizeId('P-ABCDEFU'), null); // U is not Crockford
  assert.equal(normalizeId(''), null);
});

test('didYouMean finds near ids and ignores far ones', () => {
  const known = ['P-ABCDEFG', 'P-ZZZZZZZ'];
  assert.deepEqual(didYouMean('P-ABCDEFH', known), ['P-ABCDEFG']);
  assert.deepEqual(didYouMean('p-abcdefg', known)[0], 'P-ABCDEFG');
  assert.deepEqual(didYouMean('P-0000000', known), []);
});

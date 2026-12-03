import { test } from 'node:test';
import assert from 'node:assert/strict';
import { absoluteWords, canonicalize, firmnessIssues, validate, type AnyRecord } from '../../src/records/schema.ts';
import type { YamlMap } from '../../src/foundation/yaml.ts';
import { caseRecord, principle, relation, term } from '../helpers.ts';

function fields(kind: 'principle' | 'term' | 'relation' | 'case', rec: YamlMap): string[] {
  return validate(kind, rec).map((i) => String(i.field));
}

test('fixtures are valid', () => {
  assert.deepEqual(validate('principle', principle()), []);
  assert.deepEqual(validate('term', term()), []);
  assert.deepEqual(validate('relation', relation()), []);
  assert.deepEqual(validate('case', caseRecord()), []);
});

test('statement over 200 chars fails on statement', () => {
  assert.ok(fields('principle', principle({ statement: 'x'.repeat(201) })).includes('statement'));
  assert.deepEqual(fields('principle', principle({ statement: 'x'.repeat(200) })), []);
});

test('multi-line statement fails', () => {
  assert.ok(fields('principle', principle({ statement: 'one\ntwo' })).includes('statement'));
});

test('rationale must start with Because', () => {
  assert.deepEqual(fields('principle', principle({ rationale: 'It is nice.' })), ['rationale']);
});

test('bad strength enum', () => {
  assert.deepEqual(fields('principle', principle({ strength: 'strong' })), ['strength']);
});

test('missing applies_when.summary', () => {
  assert.deepEqual(fields('principle', principle({ applies_when: { tags: ['a'] } })), ['applies_when.summary']);
});

test('more than 4 examples fails', () => {
  const ex = Array.from({ length: 5 }, () => ({ polarity: 'good', text: 'e' }));
  assert.deepEqual(fields('principle', principle({ examples: ex })), ['examples']);
  assert.deepEqual(fields('principle', principle({ examples: ex.slice(0, 4) })), []);
});

test('non-term id in terms', () => {
  assert.deepEqual(fields('principle', principle({ terms: ['P-0000002'] })), ['terms[0]']);
  assert.deepEqual(fields('principle', principle({ terms: ['T-0000001'] })), []);
});

test('resolver only on meta principles', () => {
  const resolver = { type: 'specificity' };
  assert.deepEqual(fields('principle', principle({ resolver })), ['resolver']);
  assert.deepEqual(fields('principle', principle({ kind: 'meta', resolver })), []);
});

test('merged status requires a successor', () => {
  assert.ok(fields('principle', principle({ status: 'merged' })).includes('successor'));
  const ok = principle({ status: 'merged', successor: { id: 'P-0000002', kind: 'merged_into' } });
  assert.deepEqual(validate('principle', ok), []);
});

test('retired status requires retired.reason', () => {
  const bad = principle({ status: 'retired', retired: { at: '2026-11-29T12:00:00Z' } });
  assert.deepEqual(fields('principle', bad), ['retired.reason']);
  assert.deepEqual(fields('principle', principle({ status: 'retired' })).sort(), ['retired.at', 'retired.reason']);
});

test('bad timestamp', () => {
  assert.deepEqual(fields('principle', principle({ created_at: '2026-11-29 12:00' })), ['created_at']);
});

test('tension relation requires the lower id in from', () => {
  const swapped = relation({
    type: 'tension',
    from: { id: 'P-0000002', meaning_version: 1 },
    to: { id: 'P-0000001', meaning_version: 1 },
  });
  assert.deepEqual(fields('relation', swapped), ['from.id']);
  const ordered = relation({ type: 'tension' });
  assert.deepEqual(validate('relation', ordered), []);
  // precedes is directed, so either order is fine
  const directed = relation({ from: { id: 'P-0000002', meaning_version: 1 }, to: { id: 'P-0000001', meaning_version: 1 } });
  assert.deepEqual(validate('relation', directed), []);
});

test('canonicalize orders known keys and puts unknown keys last, sorted', () => {
  const shuffled: YamlMap = {
    zebra: 1,
    updated_at: principle().updated_at!,
    ...principle(),
    apple: 2,
  };
  const out = canonicalize('principle', shuffled as unknown as AnyRecord) as unknown as YamlMap;
  const keys = Object.keys(out);
  assert.deepEqual(keys.slice(0, 4), ['schema', 'id', 'slug', 'kind']);
  assert.deepEqual(keys.slice(-2), ['apple', 'zebra']);
  assert.ok(keys.indexOf('updated_at') < keys.indexOf('apple'));
  const scope = canonicalize('principle', principle({ scope: { key: 'local', level: 'user' } }) as unknown as AnyRecord) as unknown as YamlMap;
  assert.deepEqual(Object.keys(scope.scope as YamlMap), ['level', 'key']);
});

test('absoluteWords finds absolute wording', () => {
  assert.deepEqual(absoluteWords('Always do it, never skip.').sort(), ['always', 'never']);
  assert.deepEqual(absoluteWords('Prefer small changes.'), []);
});

test('firmnessIssues flags must and absolute words only for workshop or absent maturity', () => {
  const firm = { statement: 'Always test everything.', strength: 'must' };
  const fieldsOf = (m: unknown) => firmnessIssues({ ...firm, maturity: m }).map((i) => i.field).sort();
  assert.deepEqual(fieldsOf('workshop'), ['statement', 'strength']);
  assert.deepEqual(fieldsOf(undefined), ['statement', 'strength']);
  assert.deepEqual(fieldsOf('tested'), []);
  assert.deepEqual(fieldsOf('stable'), []);
  assert.deepEqual(firmnessIssues({ statement: 'Prefer tests.', strength: 'should', maturity: 'workshop' }), []);
});

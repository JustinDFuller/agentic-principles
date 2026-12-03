import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { detectCue, searchPrinciples, searchTerms, stem, tokenize } from '../../src/retrieval/retrieve.ts';
import type { Registry } from '../../src/store/registry.ts';
import { cleanup, FAKE_NOW, pid, principle, put, term, testRegistry, tmpDir } from '../helpers.ts';

let root: string;
let registry: Registry;

beforeEach(() => {
  process.env.PRINCIPLES_FAKE_NOW = FAKE_NOW;
  root = tmpDir();
  registry = testRegistry(root);
});
afterEach(() => cleanup(root));

const add = (n: number, statement: string, applies: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): string =>
  put(registry, 'principle', principle({ id: pid(n), slug: `p${n}`, statement, applies_when: { summary: 'General work', ...applies }, ...extra }));

describe('tokenizer', () => {
  it('lowercases, drops stopwords, and stems crudely', () => {
    assert.deepEqual(tokenize('Deleting THE deleted Flags, and the tests!'), ['delet', 'delet', 'flag', 'test']);
    assert.equal(stem('uses'), 'uses'); // too short to strip
    assert.equal(stem('ring'), 'ring'); // never fewer than three letters
    assert.equal(stem('cats'), 'cats'); // a final s goes only from words longer than four letters
    assert.equal(stem('flags'), 'flag');
  });

  it('stem maps delete/deleting/deleted and flag/flags together', () => {
    assert.equal(stem('deleting'), stem('delete'));
    assert.equal(stem('deleted'), stem('delete'));
    assert.equal(stem('flags'), stem('flag'));
    assert.equal(stem('state'), stem('states'));
  });
});

describe('scoring', () => {
  it('keyword phrases outrank tags, which outrank a single text match', () => {
    add(1, 'Prefer small steps.', { keywords: ['feature flag'] });
    add(2, 'Prefer clear identifiers.', { tags: ['naming'] });
    add(3, 'Prefer tested code in the module.');
    const r = searchPrinciples(registry, 'Should I add a Feature Flag for naming the module?');
    assert.deepEqual(r.map((s) => s.id), [pid(1), pid(2), pid(3)]);
    assert.ok(r[0]!.score >= 3 && r[0]!.score < 3 + 1.5);
    assert.ok(r[1]!.score >= 2 && r[1]!.score < 3);
    assert.ok(r[2]!.score > 0 && r[2]!.score < 2);
  });

  it('tag words match after splitting on hyphens', () => {
    add(1, 'Prefer small steps.', { tags: ['code-review'] });
    add(2, 'Prefer clear names.');
    const r = searchPrinciples(registry, 'please review this');
    assert.equal(r[0]!.id, pid(1));
    assert.ok(r[0]!.score >= 2);
    assert.equal(r[1]!.score, 0);
  });

  it('BM25 prefers the rarer word and ties break by id', () => {
    add(1, 'Prefer deleting dead code.');
    add(2, 'Prefer deleting code quickly.');
    add(3, 'Prefer code reuse.');
    // "dead" appears once in the corpus, "code" in all three
    const r = searchPrinciples(registry, 'dead code');
    assert.equal(r[0]!.id, pid(1));
    assert.ok(r[0]!.score > r[1]!.score && r[1]!.score > 0);
    const tie = searchPrinciples(registry, 'unrelated words');
    assert.deepEqual(tie.map((s) => s.id), [pid(1), pid(2), pid(3)]);
  });

  it('the text includes summary, exceptions and linked term names', () => {
    put(registry, 'term', term({ id: 'T-0000001', term: 'tombstone' }));
    add(1, 'Prefer small steps.', { summary: 'Removing legacy modules' }, { exceptions: ['Generated files'], terms: ['T-0000001'] });
    add(2, 'Prefer clear names.');
    for (const q of ['legacy', 'generated', 'tombstone']) assert.equal(searchPrinciples(registry, q)[0]!.id, pid(1), q);
  });

  it('inactive principles are never returned; terms are scored by name and definition', () => {
    add(1, 'Prefer small steps.', {}, { status: 'retired', retired: { at: FAKE_NOW, reason: 'old' } });
    assert.deepEqual(searchPrinciples(registry, 'small steps'), []);
    put(registry, 'term', term({ id: 'T-0000001', term: 'small change', definition: 'Readable in one sitting.' }));
    put(registry, 'term', term({ id: 'T-0000002', slug: 'x', term: 'other', definition: 'Something else.' }));
    const r = searchTerms(registry, 'sitting');
    assert.equal(r[0]!.id, 'T-0000001');
    assert.ok(r[0]!.score > r[1]!.score);
  });
});

describe('cue detection', () => {
  it('matches corrections and preferences at word boundaries, case-insensitively', () => {
    const hit = ['No, use the other one', 'Do that instead', "I don’t want that", 'NEVER do that', 'Why did you do that?', 'please stop doing that', "That's wrong", 'I prefer tabs', "I'd rather wait", 'Not this. No. Try again', 'always run tests', 'do not touch it'];
    for (const p of hit.filter((p) => !p.includes('don’t'))) assert.match(detectCue(p) ?? '', /^Possible correction or preference: consider a principle check \(run principles gate\)\.$/, p);
    assert.ok(detectCue("I don’t want that") !== undefined);
    for (const p of ['Add a button', 'The nonce is ready', 'known issues', 'a stopgap measure', 'whenever you can']) assert.equal(detectCue(p), undefined, p);
  });
});

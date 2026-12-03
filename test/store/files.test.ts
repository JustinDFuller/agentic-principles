import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FilesBackend } from '../../src/store/backends/files.ts';
import { PrinciplesError } from '../../src/foundation/errors.ts';
import { caseRecord, cleanup, FAKE_NOW, makeStore, principle, relation, term, tmpDir } from '../helpers.ts';

let root: string;
let backend: FilesBackend;

beforeEach(() => {
  process.env.PRINCIPLES_FAKE_NOW = FAKE_NOW;
  root = tmpDir();
  backend = makeStore(join(root, 'store'));
});
afterEach(() => cleanup(root));

function expectCode(fn: () => unknown, code: string): PrinciplesError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof PrinciplesError, `expected PrinciplesError, got ${String(e)}`);
    assert.equal(e.code, code, e.message);
    return e;
  }
  assert.fail(`expected ${code}`);
}

const store = (): string => join(root, 'store');

test('initialize creates the layout; a second initialize throws', () => {
  for (const d of ['principles', 'terms', 'relations', 'cases', 'ledger']) assert.ok(existsSync(join(store(), d)), d);
  assert.ok(existsSync(join(store(), 'SOURCE.yaml')));
  assert.ok(FilesBackend.exists(store()));
  const desc = backend.describe();
  assert.match(desc.store_id, /^st_[0-9A-Z]{8}$/);
  assert.equal(desc.scope.level, 'user');
  assert.equal(desc.role, 'primary');
  expectCode(() => FilesBackend.initialize(store(), { level: 'user', key: 'local' }, FAKE_NOW), 'E_ID_EXISTS');
});

test('describe on a missing store throws E_NOT_INITIALIZED', () => {
  expectCode(() => new FilesBackend({ root: join(root, 'nope') }).describe(), 'E_NOT_INITIALIZED');
});

test('put creates version 1, then updates to version 2', () => {
  const r1 = backend.put({ kind: 'principle', entity: principle() }, null);
  assert.equal(r1.version, 1);
  assert.match(r1.locator, /^principles\/P-0000001--prefer-small-changes\.md$/);
  const r2 = backend.put({ kind: 'principle', entity: principle({ statement: 'Prefer tiny changes.' }) }, 1);
  assert.equal(r2.version, 2);
  assert.notEqual(r2.hash, r1.hash);
  const got = backend.get('principle', 'P-0000001')!;
  assert.equal(got.version, 2);
  assert.equal(got.entity.statement, 'Prefer tiny changes.');
  assert.equal(got.hash, r2.hash);
});

test('stale expectedVersion gives E_VERSION_CONFLICT with details.current', () => {
  backend.put({ kind: 'principle', entity: principle() }, null);
  backend.put({ kind: 'principle', entity: principle() }, 1);
  const e = expectCode(() => backend.put({ kind: 'principle', entity: principle() }, 1), 'E_VERSION_CONFLICT');
  assert.equal(e.details.current, 2);
});

test('updating a record that does not exist gives E_NOT_FOUND', () => {
  expectCode(() => backend.put({ kind: 'principle', entity: principle() }, 1), 'E_NOT_FOUND');
});

test('create on an existing id gives E_ID_EXISTS', () => {
  backend.put({ kind: 'principle', entity: principle() }, null);
  const e = expectCode(() => backend.put({ kind: 'principle', entity: principle() }, null), 'E_ID_EXISTS');
  assert.equal(e.details.current, 1);
});

test('scope mismatch gives E_SCOPE_MISMATCH', () => {
  expectCode(
    () => backend.put({ kind: 'principle', entity: principle({ scope: { level: 'project', key: 'x' } }) }, null),
    'E_SCOPE_MISMATCH',
  );
});

test('an invalid entity gives E_INVALID with issues', () => {
  const e = expectCode(() => backend.put({ kind: 'principle', entity: principle({ strength: 'nope' }) }, null), 'E_INVALID');
  assert.ok(e.issues.some((i) => i.field === 'strength'));
  assert.equal(backend.get('principle', 'P-0000001'), null);
});

test('an id of the wrong kind gives E_INVALID', () => {
  expectCode(() => backend.put({ kind: 'term', entity: principle() }, null), 'E_INVALID');
});

test('renaming the slug moves the file', () => {
  const r1 = backend.put({ kind: 'principle', entity: principle() }, null);
  const r2 = backend.put({ kind: 'principle', entity: principle({ slug: 'renamed' }) }, 1);
  assert.notEqual(r1.locator, r2.locator);
  assert.ok(!existsSync(join(store(), r1.locator)), 'old file should be gone');
  assert.ok(existsSync(join(store(), r2.locator)));
  assert.equal(backend.list('principle').length, 1);
  assert.equal(new FilesBackend({ root: store() }).list('principle').length, 1);
});

test('case files go under cases/YYYY/MM', () => {
  const r = backend.put({ kind: 'case', entity: caseRecord() }, null);
  assert.equal(r.locator, 'cases/2026/11/C-0000001.md');
  assert.ok(existsSync(join(store(), r.locator)));
});

test('terms and relations are stored and read back', () => {
  const t = backend.put({ kind: 'term', entity: term() }, null);
  assert.equal(t.locator, 'terms/T-0000001--small-change.md');
  const r = backend.put({ kind: 'relation', entity: relation() }, null);
  assert.equal(r.locator, 'relations/R-0000001.md');
  assert.equal(backend.get('term', 'T-0000001')!.id, 'T-0000001');
  assert.equal(backend.get('relation', 'R-0000001')!.id, 'R-0000001');
  assert.equal(backend.get('principle', 'T-0000001'), null);
});

test('the body is kept across updates when none is passed', () => {
  backend.put({ kind: 'principle', entity: principle(), body: 'My notes.\n' }, null);
  backend.put({ kind: 'principle', entity: principle({ statement: 'Prefer tiny changes.' }) }, 1);
  assert.equal(backend.get('principle', 'P-0000001')!.body, 'My notes.\n');
  backend.put({ kind: 'principle', entity: principle(), body: 'Replaced.\n' }, 2);
  assert.equal(backend.get('principle', 'P-0000001')!.body, 'Replaced.\n');
});

test('a hand-broken file makes get and list throw E_STORE_INVARIANT, with the line number', () => {
  const path = join(store(), 'principles', 'P-0000009--broken.md');
  writeFileSync(path, '---\nid: P-0000009\nstatement: {oops: 1}\n---\nbody\n');
  const fresh = new FilesBackend({ root: store() });
  assert.throws(
    () => fresh.get('principle', 'P-0000009'),
    (e) => e instanceof PrinciplesError && e.code === 'E_STORE_INVARIANT' && /P-0000009--broken\.md/.test(e.message) && /line 3/.test(e.message),
  );
  assert.throws(() => fresh.list('principle'), (e) => e instanceof PrinciplesError && e.code === 'E_STORE_INVARIANT');
});

test('a file with valid YAML but a bad schema makes get throw E_STORE_INVARIANT, naming the first bad field', () => {
  const path = join(store(), 'principles', 'P-0000008--thin.md');
  writeFileSync(path, '---\nid: P-0000008\nversion: 3\n---\n');
  assert.throws(
    () => new FilesBackend({ root: store() }).get('principle', 'P-0000008'),
    (e) => e instanceof PrinciplesError && e.code === 'E_STORE_INVARIANT' && /schema: must be/.test(e.message),
  );
});

test('list filters by status and tags_any', () => {
  backend.put({ kind: 'principle', entity: principle() }, null);
  backend.put(
    {
      kind: 'principle',
      entity: principle({
        id: 'P-0000002',
        slug: 'other',
        status: 'retired',
        retired: { at: FAKE_NOW, reason: 'No longer true' },
        applies_when: { summary: 'Other', tags: ['testing'] },
      }),
    },
    null,
  );
  const ids = (xs: Array<{ entity: { id?: unknown } }>) => xs.map((x) => String(x.entity.id));
  assert.deepEqual(ids(backend.list('principle')), ['P-0000001', 'P-0000002']);
  assert.deepEqual(ids(backend.list('principle', { status: ['active'] })), ['P-0000001']);
  assert.deepEqual(ids(backend.list('principle', { status: ['retired'] })), ['P-0000002']);
  assert.deepEqual(ids(backend.list('principle', { tags_any: ['testing', 'nothing'] })), ['P-0000002']);
  assert.deepEqual(ids(backend.list('principle', { tags_any: ['code-review'], status: ['active'] })), ['P-0000001']);
  assert.deepEqual(ids(backend.list('principle', { tags_any: ['none'] })), []);
  assert.deepEqual(ids(backend.list('principle', { ids: ['P-0000002'] })), ['P-0000002']);
  assert.deepEqual(backend.list('term'), []);
});

test('ledger: append, read, and monthly split', () => {
  backend.append('ledger', [
    { at: '2026-10-31T23:00:00Z', id: 'P-0000001', mv: 1, outcome: 'confirmed' },
    { at: '2026-11-01T01:00:00Z', id: 'P-0000001', mv: 1, outcome: 'corrected', session: 'S-0000001' },
  ]);
  backend.append('ledger', [{ at: '2026-11-15T01:00:00Z', id: 'P-0000002', mv: 2, outcome: 'unchallenged' }]);
  backend.append('ledger', []);
  assert.ok(existsSync(join(store(), 'ledger', '2026-10.jsonl')));
  assert.ok(existsSync(join(store(), 'ledger', '2026-11.jsonl')));
  assert.equal(readFileSync(join(store(), 'ledger', '2026-11.jsonl'), 'utf8').trim().split('\n').length, 2);
  const all = backend.readStream('ledger');
  assert.deepEqual(all.map((e) => e.at), ['2026-10-31T23:00:00Z', '2026-11-01T01:00:00Z', '2026-11-15T01:00:00Z']);
  assert.deepEqual(backend.readStream('ledger', '2026-11-01T00:00:00Z').map((e) => e.id), ['P-0000001', 'P-0000002']);
  assert.deepEqual(new FilesBackend({ root: join(root, 'missing') }).readStream('ledger'), []);
});

test('fingerprint changes after a write and is stable otherwise', () => {
  const f0 = backend.fingerprint();
  assert.equal(backend.fingerprint(), f0);
  backend.put({ kind: 'principle', entity: principle() }, null);
  const f1 = backend.fingerprint();
  assert.notEqual(f1, f0);
  assert.equal(backend.fingerprint(), f1);
  backend.put({ kind: 'principle', entity: principle({ statement: 'Prefer tiny changes.' }) }, 1);
  assert.notEqual(backend.fingerprint(), f1);
});

test('fingerprint ignores ledger appends', () => {
  backend.put({ kind: 'principle', entity: principle() }, null);
  const f0 = backend.fingerprint();
  backend.append('ledger', [{ at: '2026-11-29T12:00:00Z', id: 'P-0000001', mv: 1, outcome: 'confirmed' }]);
  assert.equal(backend.fingerprint(), f0);
  backend.put({ kind: 'principle', entity: principle({ statement: 'Prefer tiny changes.' }) }, 1);
  assert.notEqual(backend.fingerprint(), f0);
});

test('file content is byte-stable when the same entity is put twice', () => {
  const r1 = backend.put({ kind: 'principle', entity: principle(), body: 'Notes.\n' }, null);
  const text1 = readFileSync(join(store(), r1.locator), 'utf8');
  const r2 = backend.put({ kind: 'principle', entity: principle() }, 1);
  const text2 = readFileSync(join(store(), r2.locator), 'utf8');
  assert.equal(r2.locator, r1.locator);
  const normalize = (t: string): string => t.replace(/^version: \d+$/m, 'version: N');
  assert.equal(normalize(text2), normalize(text1));
  assert.match(text2, /^version: 2$/m);
  const shuffled = Object.fromEntries(Object.entries(principle()).reverse());
  const r3 = backend.put({ kind: 'principle', entity: shuffled }, 2);
  assert.equal(normalize(readFileSync(join(store(), r3.locator), 'utf8')), normalize(text1));
});

test('unknown keys and ext survive a rewrite', () => {
  backend.put({ kind: 'principle', entity: principle({ zzz_custom: 'keep', ext: { 'org.example': { a: 1 } } }) }, null);
  backend.put({ kind: 'principle', entity: backend.get('principle', 'P-0000001')!.entity }, 1);
  const e = backend.get('principle', 'P-0000001')!.entity;
  assert.equal(e.zzz_custom, 'keep');
  assert.deepEqual(e.ext, { 'org.example': { a: 1 } });
});

test('index role is read-only', () => {
  const idx = new FilesBackend({ root: store(), role: 'index' });
  expectCode(() => idx.put({ kind: 'principle', entity: principle() }, null), 'E_READ_ONLY');
});

test('refresh picks up files added outside the backend', () => {
  assert.equal(backend.list('principle').length, 0);
  mkdirSync(join(store(), 'principles'), { recursive: true });
  const other = new FilesBackend({ root: store() });
  other.put({ kind: 'principle', entity: principle() }, null);
  assert.equal(backend.list('principle').length, 0);
  backend.refresh();
  assert.equal(backend.list('principle').length, 1);
});

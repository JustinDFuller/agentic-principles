import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { JsonIndexBackend } from '../../src/store/backends/json-index.ts';
import { FilesBackend } from '../../src/store/backends/files.ts';
import { PrinciplesError } from '../../src/foundation/errors.ts';
import { Registry, type SourceConfig } from '../../src/store/registry.ts';
import { cleanup, FAKE_NOW, makeStore, pid, principle, tmpDir } from '../helpers.ts';

let root: string;
let primary: FilesBackend;
let index: JsonIndexBackend;
let registry: Registry;
const indexPath = (): string => join(root, 'cache', 'index-user.json');

beforeEach(() => {
  process.env.PRINCIPLES_FAKE_NOW = FAKE_NOW;
  root = tmpDir();
  primary = makeStore(join(root, 'store'));
  index = new JsonIndexBackend({ path: indexPath(), scope: { level: 'user', key: 'local' } });
  const user: SourceConfig = { name: 'user', backend: 'files', role: 'primary', scope: { level: 'user' }, path: join(root, 'store'), trusted: true };
  const idx: SourceConfig = { name: 'user-index', backend: 'json-index', role: 'index', scope: { level: 'user' }, indexes: 'user', path: indexPath(), trusted: true };
  registry = new Registry([{ config: user, backend: primary }, { config: idx, backend: index }]);
});
afterEach(() => {
  mock.restoreAll();
  cleanup(root);
});

describe('json-index backend', () => {
  it('is read-only', () => {
    assert.equal(index.describe().role, 'index');
    assert.throws(() => index.put({ kind: 'principle', entity: principle() }, null), (e) => e instanceof PrinciplesError && e.code === 'E_READ_ONLY');
    assert.throws(() => index.append('ledger', []), (e) => e instanceof PrinciplesError && e.code === 'E_READ_ONLY');
    assert.equal(index.indexedFingerprint(), null);
    assert.deepEqual(index.list('principle'), []);
  });

  it('rebuild stores records with the fingerprint, atomically', () => {
    registry.write('principle', principle({ id: pid(1) }), null);
    index.rebuild(primary.scan('principle'), 'fp1');
    assert.equal(index.indexedFingerprint(), 'fp1');
    const file = JSON.parse(readFileSync(indexPath(), 'utf8'));
    assert.equal(file.built_at, FAKE_NOW);
    assert.equal(new JsonIndexBackend({ path: indexPath(), scope: { level: 'user', key: 'local' } }).get('principle', pid(1))!.entity.id, pid(1));
  });

  it('a damaged cache file is an invariant violation, not an empty cache', () => {
    registry.write('principle', principle({ id: pid(1) }), null);
    index.rebuild(primary.scan('principle'), 'fp1');
    writeFileSync(indexPath(), '{not json');
    const damaged = new JsonIndexBackend({ path: indexPath(), scope: { level: 'user', key: 'local' } });
    assert.throws(() => damaged.indexedFingerprint(), (e) => e instanceof PrinciplesError && e.code === 'E_STORE_INVARIANT');
  });
});

describe('registry with an index', () => {
  it('the first list reads the primary and builds the index; the next is served from the index', () => {
    registry.write('principle', principle({ id: pid(1) }), null);
    const list = mock.method(primary, 'scan');
    assert.equal(existsSync(indexPath()), false);
    assert.deepEqual(registry.list('principle').map((r) => r.entity.id), [pid(1)]);
    assert.ok(list.mock.callCount() > 0);
    assert.equal(existsSync(indexPath()), true);
    assert.equal(index.indexedFingerprint(), primary.fingerprint());

    list.mock.resetCalls();
    const fresh = new Registry([
      { config: { name: 'user', backend: 'files', role: 'primary', scope: { level: 'user' }, path: join(root, 'store'), trusted: true }, backend: primary },
      { config: { name: 'user-index', backend: 'json-index', role: 'index', scope: { level: 'user' }, indexes: 'user', path: indexPath(), trusted: true }, backend: new JsonIndexBackend({ path: indexPath(), scope: { level: 'user', key: 'local' } }) },
    ]);
    const records = fresh.list('principle');
    assert.deepEqual(records.map((r) => r.entity.id), [pid(1)]);
    assert.equal(list.mock.callCount(), 0, 'a fresh index must not touch the primary');
    assert.equal(records[0]!.source, 'user');
  });

  it('a write makes the index stale, and the next list reads the primary and rebuilds', () => {
    registry.write('principle', principle({ id: pid(1) }), null);
    registry.list('principle');
    const list = mock.method(primary, 'scan');
    registry.write('principle', principle({ id: pid(2), slug: 'two' }), null);
    assert.notEqual(index.indexedFingerprint(), primary.fingerprint());
    assert.deepEqual(registry.list('principle').map((r) => r.entity.id), [pid(1), pid(2)]);
    assert.ok(list.mock.callCount() > 0);
    assert.equal(index.indexedFingerprint(), primary.fingerprint());
    list.mock.resetCalls();
    assert.deepEqual(registry.list('principle').map((r) => r.entity.id), [pid(1), pid(2)]);
    assert.equal(list.mock.callCount(), 0);
  });

  it('an edit made behind the registry\'s back is detected too', () => {
    registry.write('principle', principle({ id: pid(1) }), null);
    registry.list('principle');
    const other = new FilesBackend({ root: join(root, 'store') });
    other.put({ kind: 'principle', entity: principle({ id: pid(1), statement: 'Prefer something else entirely.' }) }, 1);
    const fresh = new Registry([
      { config: { name: 'user', backend: 'files', role: 'primary', scope: { level: 'user' }, path: join(root, 'store'), trusted: true }, backend: other },
      { config: { name: 'user-index', backend: 'json-index', role: 'index', scope: { level: 'user' }, indexes: 'user', path: indexPath(), trusted: true }, backend: new JsonIndexBackend({ path: indexPath(), scope: { level: 'user', key: 'local' } }) },
    ]);
    assert.equal(fresh.list('principle')[0]!.entity.statement, 'Prefer something else entirely.');
  });

  it('a rebuild failure is E_INDEX, and names the file to delete', () => {
    registry.write('principle', principle({ id: pid(1) }), null);
    mock.method(index, 'rebuild', () => {
      throw new PrinciplesError('E_INDEX', 'Could not read or write the index', {});
    });
    assert.throws(() => registry.list('principle'), (e) => e instanceof PrinciplesError && e.code === 'E_INDEX');
  });

  it('filters behave the same through the index', () => {
    registry.write('principle', principle({ id: pid(1), applies_when: { summary: 's', tags: ['a'] } }), null);
    registry.write('principle', principle({ id: pid(2), slug: 'two', status: 'retired', retired: { at: FAKE_NOW, reason: 'x' }, applies_when: { summary: 's', tags: ['b'] } }), null);
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(registry.list('principle', { status: ['active'] }).map((r) => r.entity.id), [pid(1)]);
      assert.deepEqual(registry.list('principle', { tags_any: ['b'] }).map((r) => r.entity.id), [pid(2)]);
    }
  });

  it('get keeps reading the primary, and rebuildIndexes forces a rebuild', () => {
    registry.write('principle', principle({ id: pid(1) }), null);
    const get = mock.method(primary, 'get');
    assert.equal(registry.get(pid(1)).entity.id, pid(1));
    assert.ok(get.mock.callCount() > 0);
    const out = registry.rebuildIndexes();
    assert.deepEqual(out, [{ index: 'user-index', indexes: 'user', records: 1, path: indexPath() }]);
  });
});

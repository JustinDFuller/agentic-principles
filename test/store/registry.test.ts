import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FilesBackend } from '../../src/store/backends/files.ts';
import type { SourceRole } from '../../src/store/backends/backend.ts';
import { PrinciplesError } from '../../src/foundation/errors.ts';
import type { IdKind } from '../../src/records/ids.ts';
import type { ScopeLevel } from '../../src/records/schema.ts';
import { Registry, type SourceConfig } from '../../src/store/registry.ts';
import type { YamlMap } from '../../src/foundation/yaml.ts';
import { cleanup, FAKE_NOW, makeStore, principle, STORE_A, tmpDir } from '../helpers.ts';

interface Spec {
  name: string;
  role?: SourceRole;
  level?: ScopeLevel;
  trusted?: boolean;
}

let root: string;
beforeEach(() => {
  process.env.PRINCIPLES_FAKE_NOW = FAKE_NOW;
  root = tmpDir();
});
afterEach(() => cleanup(root));

function build(specs: Spec[]): { registry: Registry; backends: Record<string, FilesBackend>; configs: SourceConfig[] } {
  const backends: Record<string, FilesBackend> = {};
  const configs: SourceConfig[] = [];
  for (const s of specs) {
    const level = s.level ?? 'user';
    const role = s.role ?? 'primary';
    const path = join(root, s.name);
    backends[s.name] = makeStore(path, level, level === 'user' ? 'local' : 'proj', role);
    configs.push({ name: s.name, backend: 'files', role, scope: { level }, path, trusted: s.trusted ?? true });
  }
  const registry = new Registry(configs.map((config) => ({ config, backend: backends[config.name]! })));
  return { registry, backends, configs };
}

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

const merged = (id: string, into: string, extra: YamlMap = {}): YamlMap =>
  principle({ id, slug: id.toLowerCase(), status: 'merged', successor: { id: into, kind: 'merged_into' }, ...extra });

test('write routes to the primary for the scope and sets origin_store', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'proj', level: 'project' }]);
  const entity = principle({
    scope: { level: 'project', key: 'proj' },
    provenance: { origin: 'user_stated' },
  });
  const res = registry.write('principle', entity, null);
  assert.equal(res.source, 'proj');
  assert.equal(res.version, 1);
  assert.equal(backends.user!.get('principle', 'P-0000001'), null);
  const stored = backends.proj!.get('principle', 'P-0000001')!;
  const prov = stored.entity.provenance as YamlMap;
  assert.equal(prov.origin_store, backends.proj!.describe().store_id);
  assert.equal((entity.provenance as YamlMap).origin_store, undefined, 'input is not mutated');
  assert.equal(registry.get('P-0000001').source, 'proj');
});

test('write does not overwrite an existing origin_store', () => {
  const { registry, backends } = build([{ name: 'user' }]);
  registry.write('principle', principle(), null);
  const prov = backends.user!.get('principle', 'P-0000001')!.entity.provenance as YamlMap;
  assert.equal(prov.origin_store, STORE_A);
  assert.notEqual(backends.user!.describe().store_id, STORE_A);
});

test('write updates with expectedVersion and passes body', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write('principle', principle(), null, 'notes\n');
  const r2 = registry.write('principle', principle({ statement: 'Prefer tiny changes.' }), 1);
  assert.equal(r2.version, 2);
  const got = registry.get('P-0000001');
  assert.equal(got.version, 2);
  assert.equal(got.body, 'notes\n');
  assert.deepEqual(got.scope, { level: 'user', key: 'local' });
  assert.deepEqual(got.forwarded_from, []);
  assert.deepEqual(got.warnings, []);
  expectCode(() => registry.write('principle', principle(), 1), 'E_VERSION_CONFLICT');
});

test('write without a primary for the level throws E_NO_WRITABLE_SOURCE', () => {
  const { registry } = build([{ name: 'user' }]);
  expectCode(() => registry.write('principle', principle({ scope: { level: 'org', key: 'acme' } }), null), 'E_NO_WRITABLE_SOURCE');
  expectCode(() => registry.write('principle', principle({ scope: undefined as unknown as null }), null), 'E_INVALID');
});

test('primaryFor throws E_NO_WRITABLE_SOURCE when only a mirror exists', () => {
  const { registry } = build([{ name: 'user-mirror', role: 'mirror' }, { name: 'proj', level: 'project' }]);
  expectCode(() => registry.primaryFor('user'), 'E_NO_WRITABLE_SOURCE');
  expectCode(() => registry.primaryFor('org'), 'E_NO_WRITABLE_SOURCE');
  assert.equal(registry.primaryFor('project').config.name, 'proj');
});

test('get normalizes a lowercase id', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write('principle', principle({ id: 'P-ABCDEFG' }), null);
  assert.equal(registry.get('p-abcdefg').entity.id, 'P-ABCDEFG');
  assert.equal(registry.get('pabcdefg').entity.id, 'P-ABCDEFG');
});

test('E_NOT_FOUND carries did_you_mean', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write('principle', principle({ id: 'P-ABCDEFG' }), null);
  const e = expectCode(() => registry.get('P-ABCDEFH'), 'E_NOT_FOUND');
  assert.deepEqual(e.details.did_you_mean, ['P-ABCDEFG']);
  const far = expectCode(() => registry.get('P-0000000'), 'E_NOT_FOUND');
  assert.deepEqual(far.details.did_you_mean, []);
  const garbage = expectCode(() => registry.get('not an id'), 'E_NOT_FOUND');
  assert.deepEqual(garbage.details.did_you_mean, []);
  assert.deepEqual(expectCode(() => registry.get('D-0000001'), 'E_NOT_FOUND').details.did_you_mean, []);
});

test('did_you_mean spans every source', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'proj', level: 'project' }]);
  backends.proj!.put({ kind: 'principle', entity: principle({ id: 'P-ABCDEFG', scope: { level: 'project', key: 'proj' } }) }, null);
  const e = expectCode(() => registry.get('P-ABCDEFH'), 'E_NOT_FOUND');
  assert.deepEqual(e.details.did_you_mean, ['P-ABCDEFG']);
});

test('merge forwarding through two hops records forwarded_from', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write('principle', merged('P-0000001', 'P-0000002'), null);
  registry.write('principle', merged('P-0000002', 'P-0000003'), null);
  registry.write('principle', principle({ id: 'P-0000003', slug: 'final' }), null);
  const got = registry.get('P-0000001');
  assert.equal(got.entity.id, 'P-0000003');
  assert.deepEqual(got.forwarded_from, ['P-0000001', 'P-0000002']);
  const mid = registry.get('P-0000002');
  assert.equal(mid.entity.id, 'P-0000003');
  assert.deepEqual(mid.forwarded_from, ['P-0000002']);
  const raw = registry.get('P-0000001', { followMerges: false });
  assert.equal(raw.entity.id, 'P-0000001');
  assert.deepEqual(raw.forwarded_from, []);
});

test('a forwarding cycle throws E_INTERNAL', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write('principle', merged('P-0000001', 'P-0000002'), null);
  registry.write('principle', merged('P-0000002', 'P-0000001'), null);
  expectCode(() => registry.get('P-0000001'), 'E_INTERNAL');
  assert.equal(registry.get('P-0000001', { followMerges: false }).entity.id, 'P-0000001');
});

test('forwarding is limited to 5 hops', () => {
  const { registry } = build([{ name: 'user' }]);
  const ids = Array.from({ length: 8 }, (_, i) => `P-000000${i + 1}`);
  ids.slice(0, 7).forEach((id, i) => registry.write('principle', merged(id, ids[i + 1]!), null));
  registry.write('principle', principle({ id: ids[7]!, slug: 'end' }), null);
  // P-0000003 -> ... -> P-0000008 is 5 hops: allowed
  const ok = registry.get('P-0000003');
  assert.equal(ok.entity.id, 'P-0000008');
  assert.equal(ok.forwarded_from.length, 5);
  // P-0000002 -> ... -> P-0000008 is 6 hops: rejected
  expectCode(() => registry.get('P-0000002'), 'E_INTERNAL');
});

test('forwarding to a missing successor throws E_NOT_FOUND', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write('principle', merged('P-0000001', 'P-0000009'), null);
  expectCode(() => registry.get('P-0000001'), 'E_NOT_FOUND');
});

test('superseded records are not forwarded', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write(
    'principle',
    principle({ status: 'superseded', successor: { id: 'P-0000002', kind: 'superseded_by' } }),
    null,
  );
  registry.write('principle', principle({ id: 'P-0000002', slug: 'new' }), null);
  const got = registry.get('P-0000001');
  assert.equal(got.entity.id, 'P-0000001');
  assert.equal(got.entity.status, 'superseded');
  assert.deepEqual(got.forwarded_from, []);
});

test('a collision between sources with different lineage throws E_COLLISION', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'user-mirror', role: 'mirror' }]);
  backends.user!.put({ kind: 'principle', entity: principle() }, null);
  backends['user-mirror']!.put(
    { kind: 'principle', entity: principle({ provenance: { origin: 'user_stated', origin_store: 'st_BBBBBBBB' } }) },
    null,
  );
  const e = expectCode(() => registry.get('P-0000001'), 'E_COLLISION');
  assert.deepEqual([...(e.details.sources as string[])].sort(), ['user', 'user-mirror']);
  const listed = registry.list('principle');
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.valid, false);
  assert.equal(listed[0]!.source, 'user');
  assert.ok(listed[0]!.warnings[0]!.startsWith('collision: '));
});

test('different created_at with the same origin_store is also a collision', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'user-mirror', role: 'mirror' }]);
  backends.user!.put({ kind: 'principle', entity: principle() }, null);
  backends['user-mirror']!.put({ kind: 'principle', entity: principle({ created_at: '2026-01-01T00:00:00Z' }) }, null);
  expectCode(() => registry.get('P-0000001'), 'E_COLLISION');
});

test('same lineage with different versions: primary wins, with a divergent warning', () => {
  const { registry, backends } = build([{ name: 'user-mirror', role: 'mirror' }, { name: 'user' }]);
  backends['user-mirror']!.put({ kind: 'principle', entity: principle({ statement: 'Mirror copy.' }) }, null);
  backends.user!.put({ kind: 'principle', entity: principle() }, null);
  backends.user!.put({ kind: 'principle', entity: principle() }, 1);
  const got = registry.get('P-0000001');
  assert.equal(got.source, 'user');
  assert.equal(got.version, 2);
  assert.deepEqual(got.warnings, ['divergent: user-mirror has version 1, user has 2']);
});

test('without a primary the highest version wins', () => {
  const { registry, backends } = build([{ name: 'm1', role: 'mirror' }, { name: 'm2', role: 'mirror' }]);
  backends.m1!.put({ kind: 'principle', entity: principle() }, null);
  backends.m2!.put({ kind: 'principle', entity: principle() }, null);
  backends.m2!.put({ kind: 'principle', entity: principle() }, 1);
  const got = registry.get('P-0000001');
  assert.equal(got.source, 'm2');
  assert.equal(got.warnings.length, 1);
});

test('equal versions produce no divergence warning', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'user-mirror', role: 'mirror' }]);
  backends.user!.put({ kind: 'principle', entity: principle() }, null);
  backends['user-mirror']!.put({ kind: 'principle', entity: principle() }, null);
  assert.deepEqual(registry.get('P-0000001').warnings, []);
});

test('moved tombstones are skipped when a live copy exists', () => {
  const { registry, backends } = build([{ name: 'proj', level: 'project' }, { name: 'user' }]);
  const projScope = { level: 'project', key: 'proj' };
  backends.proj!.put(
    {
      kind: 'principle',
      entity: principle({
        scope: projScope,
        status: 'moved',
        successor: { id: 'P-0000001', kind: 'moved_to', scope: { level: 'user', key: 'local' } },
      }),
    },
    null,
  );
  assert.equal(registry.get('P-0000001').source, 'proj', 'a lone tombstone is returned as is');
  backends.user!.put({ kind: 'principle', entity: principle() }, null);
  const got = registry.get('P-0000001');
  assert.equal(got.source, 'user');
  assert.equal(got.entity.status, 'active');
  assert.deepEqual(got.warnings, []);
  const listed = registry.list('principle');
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.source, 'user');
});

test('list dedupes across sources and sorts by id', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'user-mirror', role: 'mirror' }]);
  backends.user!.put({ kind: 'principle', entity: principle({ id: 'P-0000003', slug: 'c' }) }, null);
  backends.user!.put({ kind: 'principle', entity: principle({ id: 'P-0000001', slug: 'a' }) }, null);
  backends.user!.put({ kind: 'principle', entity: principle({ id: 'P-0000001', slug: 'a' }) }, 1);
  backends['user-mirror']!.put({ kind: 'principle', entity: principle({ id: 'P-0000001', slug: 'a' }) }, null);
  backends['user-mirror']!.put({ kind: 'principle', entity: principle({ id: 'P-0000002', slug: 'b' }) }, null);
  const listed = registry.list('principle');
  assert.deepEqual(listed.map((r) => r.entity.id), ['P-0000001', 'P-0000002', 'P-0000003']);
  assert.equal(listed[0]!.source, 'user');
  assert.equal(listed[0]!.warnings.length, 1);
  assert.equal(listed[1]!.source, 'user-mirror');
  assert.deepEqual(registry.list('term'), []);
});

test('list passes filters through', () => {
  const { registry } = build([{ name: 'user' }]);
  registry.write('principle', principle(), null);
  registry.write(
    'principle',
    principle({ id: 'P-0000002', slug: 'b', status: 'retired', retired: { at: FAKE_NOW, reason: 'Obsolete' } }),
    null,
  );
  assert.deepEqual(registry.list('principle', { status: ['active'] }).map((r) => r.entity.id), ['P-0000001']);
});

test('invalid records are returned with an invalid warning', () => {
  const { registry } = build([{ name: 'user' }]);
  writeFileSync(join(root, 'user', 'principles', 'P-0000007--bad.md'), '---\nid: P-0000007\nstatement: {oops: 1}\n---\n');
  const got = registry.get('P-0000007');
  assert.equal(got.valid, false);
  assert.equal(got.warnings.length, 1);
  assert.match(got.warnings[0]!, /^invalid: line 3:/);
});

test('allocateId avoids ids held by any source and any record kind', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'proj', level: 'project' }]);
  backends.user!.put({ kind: 'principle', entity: principle() }, null);
  backends.proj!.put({ kind: 'principle', entity: principle({ id: 'P-0000002', scope: { level: 'project', key: 'proj' } }) }, null);
  const queue = ['P-0000001', 'P-0000002', 'P-0000003'];
  const gen = (_k: IdKind): string => queue.shift()!;
  assert.equal(registry.allocateId('principle', gen), 'P-0000003');
  assert.deepEqual(queue, []);
  const fresh = registry.allocateId('case');
  assert.match(fresh, /^C-[0-9A-Z]{7}$/);
  assert.match(registry.allocateId('session'), /^S-[0-9A-Z]{7}$/);
});

test('allocateId gives up after 10 tries with E_INTERNAL', () => {
  const { registry, backends } = build([{ name: 'user' }]);
  backends.user!.put({ kind: 'principle', entity: principle() }, null);
  let calls = 0;
  expectCode(
    () =>
      registry.allocateId('principle', () => {
        calls++;
        return 'P-0000001';
      }),
    'E_INTERNAL',
  );
  assert.equal(calls, 10);
});

test('untrusted sources are ignored entirely', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'bad', level: 'project', trusted: false }]);
  backends.bad!.put({ kind: 'principle', entity: principle({ scope: { level: 'project', key: 'proj' } }) }, null);
  assert.deepEqual(registry.sourceNames(), ['user']);
  expectCode(() => registry.get('P-0000001'), 'E_NOT_FOUND');
  assert.deepEqual(registry.list('principle'), []);
  expectCode(() => registry.primaryFor('project'), 'E_NO_WRITABLE_SOURCE');
});

test('fromConfigs builds file backends and skips untrusted sources', () => {
  const { configs } = build([
    { name: 'user' },
    { name: 'proj', level: 'project' },
    { name: 'bad', level: 'org', trusted: false },
  ]);
  const registry = Registry.fromConfigs([...configs, { name: 'ghost', backend: 'files', role: 'primary', scope: { level: 'org' }, path: join(root, 'missing'), trusted: false }]);
  assert.deepEqual(registry.sourceNames(), ['user', 'proj']);
  registry.write('principle', principle(), null);
  assert.equal(new FilesBackend({ root: join(root, 'user') }).get('principle', 'P-0000001')!.version, 1);
  assert.equal(registry.get('P-0000001').source, 'user');
});

test('index sources are never read or written', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'idx', role: 'index' }]);
  const asPrimary = new FilesBackend({ root: join(root, 'idx'), role: 'primary' });
  asPrimary.put({ kind: 'principle', entity: principle() }, null);
  expectCode(() => registry.get('P-0000001'), 'E_NOT_FOUND');
  assert.deepEqual(registry.list('principle'), []);
  registry.write('principle', principle({ id: 'P-0000002', slug: 'b' }), null);
  assert.equal(backends.idx!.list('principle').length, 1);
  assert.equal(registry.allocateId('principle', (() => { const q = ['P-0000001', 'P-0000009']; return () => q.shift()!; })()), 'P-0000001');
});

test('ledger: appends to the primary and reads merged and sorted', () => {
  const { registry, backends } = build([{ name: 'user' }, { name: 'proj', level: 'project' }, { name: 'idx', role: 'index' }]);
  registry.appendLedger('user', [
    { at: '2026-11-03T00:00:00Z', id: 'P-0000001', mv: 1, outcome: 'confirmed' },
    { at: '2026-11-01T00:00:00Z', id: 'P-0000001', mv: 1, outcome: 'corrected' },
  ]);
  registry.appendLedger('project', [{ at: '2026-11-02T00:00:00Z', id: 'P-0000002', mv: 1, outcome: 'unchallenged' }]);
  backends.idx!.append('ledger', [{ at: '2026-11-04T00:00:00Z', id: 'P-0000009', mv: 1, outcome: 'confirmed' }]);
  assert.deepEqual(registry.readLedger().map((e) => e.at), ['2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', '2026-11-03T00:00:00Z']);
  assert.deepEqual(registry.readLedger('2026-11-02T00:00:00Z').map((e) => e.id), ['P-0000002', 'P-0000001']);
  expectCode(() => registry.appendLedger('org', []), 'E_NO_WRITABLE_SOURCE');
});

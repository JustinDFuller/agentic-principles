import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { YamlMap } from '../src/foundation/yaml.ts';
import { FilesBackend } from '../src/store/backends/files.ts';
import type { SourceRole } from '../src/store/backends/backend.ts';
import type { ScopeLevel } from '../src/records/schema.ts';
import { resolvePaths, type Config, type Paths } from '../src/store/config.ts';
import type { RecordKind } from '../src/records/ids.ts';
import { Registry } from '../src/store/registry.ts';

export const FAKE_NOW = '2026-11-29T12:00:00Z';
export const STORE_A = 'st_AAAAAAAA';

function merge(base: YamlMap, overrides: YamlMap): YamlMap {
  const out: YamlMap = { ...base, ...overrides };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

export function principle(overrides: YamlMap = {}): YamlMap {
  return merge(
    {
      schema: 'principles/principle@1',
      id: 'P-0000001',
      slug: 'prefer-small-changes',
      kind: 'principle',
      status: 'active',
      scope: { level: 'user', key: 'local' },
      statement: 'Prefer small, reviewable changes.',
      rationale: 'Because small changes are easier to review and to revert.',
      strength: 'should',
      maturity: 'workshop',
      applies_when: { summary: 'Making code changes', tags: ['code-review'] },
      meaning_version: 1,
      version: 1,
      provenance: { origin: 'user_stated', origin_store: STORE_A },
      history: [{ version: 1, meaning_version: 1, at: FAKE_NOW, change: 'created', summary: 'Created' }],
      created_at: FAKE_NOW,
      updated_at: FAKE_NOW,
    },
    overrides,
  );
}

export function term(overrides: YamlMap = {}): YamlMap {
  return merge(
    {
      schema: 'principles/term@1',
      id: 'T-0000001',
      slug: 'small-change',
      term: 'small change',
      status: 'active',
      scope: { level: 'user', key: 'local' },
      definition: 'A change a reviewer can read in one sitting.',
      meaning_version: 1,
      version: 1,
      provenance: { origin: 'user_stated', origin_store: STORE_A },
      history: [{ version: 1, meaning_version: 1, at: FAKE_NOW, change: 'created', summary: 'Created' }],
      created_at: FAKE_NOW,
      updated_at: FAKE_NOW,
    },
    overrides,
  );
}

export function relation(overrides: YamlMap = {}): YamlMap {
  return merge(
    {
      schema: 'principles/relation@1',
      id: 'R-0000001',
      type: 'precedes',
      status: 'active',
      scope: { level: 'user', key: 'local' },
      from: { id: 'P-0000001', meaning_version: 1 },
      to: { id: 'P-0000002', meaning_version: 1 },
      rationale: 'The first yields to the second when they collide.',
      version: 1,
      provenance: { origin: 'user_decision', origin_store: STORE_A },
      history: [{ version: 1, at: FAKE_NOW, change: 'created', summary: 'Created' }],
      created_at: FAKE_NOW,
      updated_at: FAKE_NOW,
    },
    overrides,
  );
}

export function caseRecord(overrides: YamlMap = {}): YamlMap {
  return merge(
    {
      schema: 'principles/case@1',
      id: 'C-0000001',
      at: FAKE_NOW,
      scope: { level: 'user', key: 'local' },
      situation: 'Choosing between one large PR and several small ones.',
      principles: [{ id: 'P-0000001', meaning_version: 1, role: 'applied' }],
      decision: 'Split into three PRs.',
      outcome: 'confirmed',
      visibility: 'private',
      version: 1,
      provenance: { origin_store: STORE_A },
      created_at: FAKE_NOW,
      updated_at: FAKE_NOW,
    },
    overrides,
  );
}

export function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'principles-'));
}

export function cleanup(...dirs: string[]): void {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}

export function makeStore(root: string, level: ScopeLevel = 'user', key = 'local', role: SourceRole = 'primary'): FilesBackend {
  FilesBackend.initialize(root, { level, key }, FAKE_NOW);
  return new FilesBackend({ root, role });
}

// A registry over one user-scope primary store, for tests of the behavior
// logic that don't need the CLI.
export function testRegistry(root: string): Registry {
  const backend = makeStore(join(root, 'store'));
  return new Registry([{ config: { name: 'user', backend: 'files', role: 'primary', scope: { level: 'user' }, path: join(root, 'store'), trusted: true }, backend }]);
}

export const pid = (n: number): string => `P-${String(n).padStart(7, '0')}`;

// Writes a record and returns its id.
export function put(registry: Registry, kind: RecordKind, entity: YamlMap): string {
  registry.write(kind, entity, null);
  return String(entity.id);
}

// The slice of Config the behavior modules read.
export function testConfig(settings: YamlMap = {}): Config {
  return { schema: 'principles/config@1', profile: 'hands-on', user: { key: 'local' }, sources: [], settings, extra: {} };
}

export function testPaths(root: string): Paths {
  return resolvePaths({ PRINCIPLES_HOME: join(root, 'home'), PRINCIPLES_STATE_DIR: join(root, 'state'), PRINCIPLES_CACHE_DIR: join(root, 'cache') });
}

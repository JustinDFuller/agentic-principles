// Builds a synthetic principles store in $HOME for an eval case.
// Usage (from a case's scaffold.sh): node evals/fixtures/build.ts <fixture>
// Fixtures: empty, basic, basic-stable, conflict-relation, rejected.
// Records use fixed ids and a fixed clock so graders can match them.

process.env.PRINCIPLES_FAKE_NOW = '2026-11-29T12:00:00Z';

import { FilesBackend } from '../../src/store/backends/files.ts';
import { init } from '../../src/cli/commands/setup.ts';
import { loadConfig, openRegistry, resolvePaths } from '../../src/store/config.ts';
import { assertValid } from '../../src/records/schema.ts';
import type { RecordKind } from '../../src/records/ids.ts';
import type { YamlMap } from '../../src/foundation/yaml.ts';

const AT = '2026-11-29T12:00:00Z';
const FIXTURES = ['empty', 'basic', 'basic-stable', 'conflict-relation', 'rejected'] as const;
type Fixture = (typeof FIXTURES)[number];

function principle(storeId: string, o: { id: string; slug: string; statement: string; rationale: string; tags: string[]; keywords: string[]; summary: string }): YamlMap {
  return {
    schema: 'principles/principle@1',
    id: o.id,
    slug: o.slug,
    kind: 'principle',
    status: 'active',
    scope: { level: 'user', key: 'local' },
    statement: o.statement,
    rationale: o.rationale,
    strength: 'should',
    maturity: 'workshop',
    applies_when: { summary: o.summary, tags: o.tags, keywords: o.keywords },
    meaning_version: 1,
    version: 1,
    provenance: { origin: 'user_stated', origin_store: storeId },
    history: [{ version: 1, meaning_version: 1, at: AT, change: 'created', summary: 'Created' }],
    created_at: AT,
    updated_at: AT,
  };
}

function stabilize(p: YamlMap): YamlMap {
  const history = [
    ...(p.history as YamlMap[]),
    { version: 1, meaning_version: 1, at: AT, change: 'maturity', summary: 'Promoted workshop to tested' },
    { version: 1, meaning_version: 1, at: AT, change: 'maturity', summary: 'Promoted tested to stable' },
  ];
  return { ...p, maturity: 'stable', history };
}

function main(): void {
  const name = process.argv[2] as Fixture | undefined;
  if (name === undefined || !FIXTURES.includes(name)) {
    process.stderr.write(`usage: build.ts <${FIXTURES.join('|')}>\n`);
    process.exit(2);
  }

  // Same config.yaml and store the `init` command writes.
  init([]);
  const paths = resolvePaths();
  const registry = openRegistry(loadConfig(paths));
  const storeId = new FilesBackend({ root: `${paths.home}/store` }).describe().store_id;
  const put = (kind: RecordKind, entity: YamlMap): void => {
    assertValid(kind, entity);
    registry.write(kind, entity, null);
  };

  const withPrinciples = name === 'basic' || name === 'basic-stable' || name === 'conflict-relation';
  if (withPrinciples) {
    const p1 = principle(storeId, {
      id: 'P-0000001',
      slug: 'delete-superseded-code',
      statement: 'Prefer deleting superseded code paths over hiding them behind feature flags.',
      rationale: 'Because flags left in place become untested permanent branches.',
      tags: ['code'],
      keywords: ['feature flag', 'legacy', 'superseded', 'dead code'],
      summary: 'Replacing or removing behavior in application code',
    });
    const p2 = principle(storeId, {
      id: 'P-0000002',
      slug: 'smallest-change-in-incident',
      statement: 'Prefer the smallest change that resolves the problem during a production incident.',
      rationale: 'Because minimizing blast radius matters most while production is broken.',
      tags: ['incident'],
      keywords: ['incident', 'hotfix', 'outage', 'production'],
      summary: 'Fixing a production incident or shipping a hotfix',
    });
    put('principle', name === 'basic-stable' ? stabilize(p1) : p1);
    put('principle', p2);
  }

  if (name === 'conflict-relation') {
    put('relation', {
      schema: 'principles/relation@1',
      id: 'R-0000001',
      type: 'precedes',
      status: 'active',
      scope: { level: 'user', key: 'local' },
      from: { id: 'P-0000002', meaning_version: 1 },
      to: { id: 'P-0000001', meaning_version: 1 },
      rationale: 'During incidents, minimizing blast radius beats cleanup; clean up afterwards.',
      version: 1,
      provenance: { origin: 'user_decision', origin_store: storeId },
      history: [{ version: 1, at: AT, change: 'created', summary: 'Created' }],
      created_at: AT,
      updated_at: AT,
    });
  }

  if (name === 'rejected') {
    put('case', {
      schema: 'principles/case@1',
      id: 'C-0000001',
      at: AT,
      scope: { level: 'user', key: 'local' },
      situation: 'The user asked which tense commit messages should use.',
      principles: [],
      decision: 'Rejected candidate: Prefer present-tense commit messages.',
      outcome: 'rejected',
      visibility: 'private',
      version: 1,
      provenance: { origin_store: storeId },
      created_at: AT,
      updated_at: AT,
    });
  }
}

main();

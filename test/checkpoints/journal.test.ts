import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { PrinciplesError } from '../../src/foundation/errors.ts';
import { sessionTag } from '../../src/records/ids.ts';
import { pendingEntries, readJournal, recordApplied, updateStatuses } from '../../src/checkpoints/journal.ts';
import { beginTurn, loadSession, markCheckpointShown, markInjected, startSession } from '../../src/sessions/sessions.ts';
import type { Registry } from '../../src/store/registry.ts';
import { cleanup, FAKE_NOW, pid, principle, put, testConfig, testPaths, testRegistry, tmpDir } from '../helpers.ts';

let root: string;
let registry: Registry;
const S1 = sessionTag('harness-1');
const S2 = sessionTag('harness-2');

beforeEach(() => {
  process.env.PRINCIPLES_FAKE_NOW = FAKE_NOW;
  root = tmpDir();
  registry = testRegistry(root);
  put(registry, 'principle', principle({ id: pid(1), maturity: 'workshop' }));
  put(registry, 'principle', principle({ id: pid(2), slug: 'two', maturity: 'tested' }));
  put(registry, 'principle', principle({ id: pid(3), slug: 'three', maturity: 'stable' }));
  put(registry, 'principle', principle({ id: pid(4), slug: 'four', status: 'retired', retired: { at: FAKE_NOW, reason: 'old' } }));
});
afterEach(() => cleanup(root));

describe('session tags and state', () => {
  it('the same harness session always gets the same tag', () => {
    assert.equal(sessionTag('harness-1'), S1);
    assert.notEqual(S1, S2);
    assert.match(S1, /^S-[0-9A-HJKMNP-TV-Z]{7}$/);
  });

  it('startSession creates; compact clears injected; other sources keep it', () => {
    const paths = testPaths(root);
    assert.equal(loadSession(paths, S1), null);
    startSession(paths, S1, 'startup');
    markInjected(paths, S1, [pid(1), pid(2)]);
    markInjected(paths, S1, [pid(2)]);
    assert.deepEqual(loadSession(paths, S1)!.injected, [pid(1), pid(2)]);
    startSession(paths, S1, 'resume');
    assert.deepEqual(loadSession(paths, S1)!.injected, [pid(1), pid(2)]);
    startSession(paths, S1, 'compact');
    assert.deepEqual(loadSession(paths, S1)!.injected, []);
    assert.equal(beginTurn(paths, S1).turn, 1);
    assert.equal(beginTurn(paths, S1).turn, 2);
    assert.equal(loadSession(paths, S1)!.last_checkpoint_shown_at, undefined);
    markCheckpointShown(paths, S1);
    assert.equal(loadSession(paths, S1)!.last_checkpoint_shown_at, FAKE_NOW);
  });
});

describe('journal', () => {
  it('counts a principle at most once per session', () => {
    const paths = testPaths(root);
    const first = recordApplied(registry, testConfig(), paths, S1, [pid(1), pid(1)]);
    assert.equal(first.recorded.length, 1);
    const again = recordApplied(registry, testConfig(), paths, S1, [pid(1)]);
    assert.equal(again.recorded.length, 0);
    assert.deepEqual(again.already_recorded, [pid(1)]);
    assert.equal(readJournal(paths, S1).length, 1);
    assert.equal(recordApplied(registry, testConfig(), paths, S2, [pid(1)]).recorded.length, 1);
  });

  it('a non-principle or unknown id stops the whole record, and nothing is written', () => {
    const paths = testPaths(root);
    put(registry, 'term', { ...{ schema: 'principles/term@1', id: 'T-0000001', slug: 't', term: 'tt', status: 'active', scope: { level: 'user', key: 'local' }, definition: 'A thing.', meaning_version: 1, version: 1, provenance: { origin: 'user_stated', origin_store: 'st_AAAAAAAA' }, history: [{ version: 1, meaning_version: 1, at: FAKE_NOW, change: 'created', summary: 'Created' }], created_at: FAKE_NOW, updated_at: FAKE_NOW } });
    assert.throws(
      () => recordApplied(registry, testConfig(), paths, S1, ['T-0000001', pid(1), 'P-ZZZZZZZ']),
      (e) => e instanceof PrinciplesError && e.code === 'E_NOT_FOUND' && e.message === 'Not active principles: T-0000001, P-ZZZZZZZ',
    );
    assert.equal(readJournal(paths, S1).length, 0);
  });

  it('by_maturity: stable is logged automatically, workshop and tested need review', () => {
    const paths = testPaths(root);
    const r = recordApplied(registry, testConfig(), paths, S1, [pid(1), pid(2), pid(3)], 'src/a.ts');
    assert.deepEqual(r.recorded.map((x) => [x.id, x.review]), [[pid(1), 'needed'], [pid(2), 'needed'], [pid(3), 'auto']]);
    assert.equal(r.auto_logged, 1);
    const entries = readJournal(paths, S1);
    assert.deepEqual(entries.map((e) => e.status), ['unreviewed', 'unreviewed', 'confirmed']);
    assert.equal(entries[0]!.where, 'src/a.ts');
    assert.deepEqual(registry.readLedger(), [{ at: FAKE_NOW, session: S1, id: pid(3), mv: 1, outcome: 'unchallenged' }]);
    assert.deepEqual(pendingEntries(paths, S1).map((e) => e.id), [pid(1), pid(2)]);
  });

  it('all and session_end review everything, and log nothing yet', () => {
    for (const rule of ['all', 'session_end']) {
      const paths = testPaths(root);
      const tag = sessionTag(`rule-${rule}`);
      const r = recordApplied(registry, testConfig({ 'checkpoint.review': rule }), paths, tag, [pid(3)]);
      assert.equal(r.recorded[0]!.review, 'needed', rule);
      assert.equal(r.auto_logged, 0);
    }
    assert.deepEqual(registry.readLedger(), []);
  });

  it('status updates rewrite the file and leave no temp files', () => {
    const paths = testPaths(root);
    recordApplied(registry, testConfig(), paths, S1, [pid(1), pid(2)]);
    assert.equal(updateStatuses(paths, S1, (e) => (e.id === pid(1) ? 'held' : undefined)), 1);
    assert.deepEqual(readJournal(paths, S1).map((e) => e.status), ['held', 'unreviewed']);
    assert.equal(pendingEntries(paths).length, 2);
    assert.deepEqual(readdirSync(paths.journalDir), [`${S1}.jsonl`]);
  });
});

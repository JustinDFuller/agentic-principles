import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { sessionTag } from '../../src/records/ids.ts';
import { loadSession, startSession } from '../../src/sessions/sessions.ts';
import { REQUIREMENT_CUE, renderIndexLine } from '../../src/vocabulary/vocabulary.ts';
import { Sandbox } from './harness.ts';

const S1 = sessionTag('one');

describe('search and relevant (CLI)', () => {
  let sb: Sandbox;
  let flags: string;
  let tests: string;
  let names: string;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
    flags = sb.commitPrinciple('Prefer deleting dead code over hiding it behind flags.', '  keywords:\n    - feature flag\n');
    tests = sb.commitPrinciple('Prefer tested behavior over tested internals.', '  tags:\n    - testing\n');
    names = sb.commitPrinciple('Prefer names that say what a thing is for.');
  });
  afterEach(() => sb.cleanup());

  const relevant = (prompt: string, ...extra: string[]) => {
    const r = sb.run(['relevant', '--session', S1, ...extra], prompt);
    assert.equal(r.status, 0, r.stdout);
    return r.env.data;
  };

  it('search ranks, limits, and renders one index line per result', () => {
    const r = sb.run(['search', 'should I add a feature flag here']);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.env.data.results[0].id, flags);
    assert.ok(r.env.data.results[0].score >= 3);
    const lines = r.env.data.text.split('\n');
    assert.equal(lines.length, r.env.data.results.length);
    const rec = sb.run(['show', flags]).env.data.record;
    assert.equal(lines[0], renderIndexLine(rec));
    assert.equal(sb.run(['search', 'behavior internals testing', '--limit', '1']).env.data.results.length, 1);
    assert.deepEqual(sb.run(['search', 'zzz qqq']).env.data.results, []);
    assert.equal(sb.run(['search', 'x', '--kind', 'case']).env.errors[0]!.code, 'E_USAGE');
  });

  it('search --kind term scores term names and definitions', () => {
    const d = sb.run(['term', 'draft'], 'term: dead code\ndefinition: Code that no live path can reach.\n');
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    const r = sb.run(['search', 'unreachable live path', '--kind', 'term']);
    assert.equal(r.env.data.results[0].id, c.env.data.id);
    assert.equal(r.env.data.text, `${c.env.data.id} dead code — Code that no live path can reach.`);
  });

  it('relevant injects principles at or above the threshold, once per session', () => {
    const first = relevant('Should I add a feature flag, and what about testing?');
    assert.deepEqual(first.injected, [flags, tests]);
    assert.match(first.text, new RegExp(`^Principle ${flags} — workshop`));
    assert.match(first.text, new RegExp(`\\n\\nPrinciple ${tests} — workshop`));
    assert.equal(first.cue, undefined);
    assert.deepEqual(loadSession(sb.paths(), S1)!.injected, [flags, tests]);

    const second = relevant('Should I add a feature flag, and what about testing?');
    assert.deepEqual(second, { text: '', injected: [] });
  });

  it('a weak match stays below the threshold', () => {
    assert.deepEqual(relevant('thing').injected, []);
    assert.equal(sb.run(['settings', 'set', 'inject.prompt_min_score', '0.1']).status, 0);
    assert.deepEqual(relevant('what is this thing for').injected, [names]);
  });

  it('a compaction forgets what was injected', () => {
    relevant('feature flag');
    assert.deepEqual(relevant('feature flag').injected, []);
    startSession(sb.paths(), S1, 'compact');
    assert.deepEqual(relevant('feature flag').injected, [flags]);
  });

  it('top-k limits the count, keeping the best', () => {
    const r = relevant('Should I add a feature flag, and what about testing?', '--top-k', '1');
    assert.deepEqual(r.injected, [flags]);
    assert.deepEqual(relevant('Should I add a feature flag, and what about testing?').injected, [tests]);
  });

  it('the budget is respected: injection stops before exceeding it', () => {
    const probe = relevant('feature flag testing', '--session', S1);
    const oneCard = probe.text.split('\n\nPrinciple ')[0]!.length;
    startSession(sb.paths(), S1, 'compact');
    const fits = relevant('feature flag testing', '--budget', String(oneCard + 5));
    assert.deepEqual(fits.injected, [flags]);
    assert.ok(fits.text.length <= oneCard + 5);
    startSession(sb.paths(), S1, 'compact');
    const none = relevant('feature flag testing', '--budget', '20');
    assert.deepEqual(none, { text: '', injected: [] });
    assert.deepEqual(loadSession(sb.paths(), S1)!.injected, []);
  });

  it('linked terms ride along with their principle', () => {
    const d = sb.run(['term', 'draft'], 'term: deprecated toggle\ndefinition: A flag kept only for old callers.\n');
    const t = sb.run(['commit', d.env.data.token, '--approved']).env.data.id;
    const p = sb.run(['principle', 'draft'], `statement: Prefer removing a deprecated toggle once its callers are gone.\nrationale: Because toggles rot.\napplies_when:\n  summary: cleanup\n  keywords:\n    - toggle cleanup\nterms:\n  - ${t}\n`);
    const id = sb.run(['commit', p.env.data.token, '--approved']).env.data.id;
    const r = relevant('time for toggle cleanup');
    assert.deepEqual(r.injected, [id]);
    assert.match(r.text, new RegExp(`\\n\\nTerm ${t} — "deprecated toggle"\\n  Means:`));
  });

  it('flags a possible requirement, and nothing for other prompts', () => {
    assert.equal(relevant('This is only for this project, ok').requirement_cue, REQUIREMENT_CUE);
    assert.equal(relevant('The handler has to return a 404').requirement_cue, REQUIREMENT_CUE);
    assert.equal(relevant('Where is the config file').requirement_cue, undefined);
  });

  it('flags a possible correction or preference', () => {
    const cue = 'Possible correction or preference: consider a principle check (run principles gate).';
    assert.equal(relevant('No, use the other approach instead').cue, cue);
    assert.equal(relevant('please rename this variable').cue, undefined);
    assert.equal(relevant("I'd rather keep feature flag usage minimal").cue, cue);
  });

  it('needs a session', () => {
    assert.equal(sb.run(['relevant'], 'x').env.errors[0]!.code, 'E_USAGE');
  });
});

describe('index (CLI)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('init adds an index source, and reads build and then use the cache', () => {
    const cfg = sb.run(['status']);
    assert.deepEqual(cfg.env.data.sources.map((s: any) => [s.name, s.role]), [['user', 'primary'], ['user-index', 'index']]);
    const cache = join(sb.cache, 'index-user.json');
    const a = sb.commitPrinciple('Prefer small steps.');
    assert.equal(sb.run(['list']).env.data.count, 1);
    assert.equal(existsSync(cache), true);
    assert.equal(JSON.parse(readFileSync(cache, 'utf8')).records.length, 1);
    const b = sb.commitPrinciple('Prefer clear names.');
    assert.deepEqual(sb.run(['list', '--fields', 'id']).env.data.records.map((r: any) => r.id).sort(), [a, b].sort());
    assert.equal(sb.run(['doctor']).env.data.healthy, true);
  });

  it('index rebuild forces a rebuild and returns counts', () => {
    sb.commitPrinciple('Prefer small steps.');
    const r = sb.run(['index', 'rebuild']);
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(r.env.data.rebuilt, [{ index: 'user-index', indexes: 'user', records: 1, path: join(sb.cache, 'index-user.json') }]);
    assert.equal(r.env.data.records, 1);
  });
});

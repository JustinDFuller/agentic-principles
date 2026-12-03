import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

describe('setup and health', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
  });
  afterEach(() => sb.cleanup());

  it('status before init is ok and uninitialized', () => {
    const r = sb.run(['status']);
    assert.equal(r.status, 0);
    assert.equal(r.env.ok, true);
    assert.equal(r.env.command, 'status');
    assert.equal(r.env.data.initialized, false);
    assert.match(r.env.next[0]!, /\/principles:onboard/);
  });

  it('list before init is E_NOT_INITIALIZED with exit 3', () => {
    const r = sb.run(['list']);
    assert.equal(r.status, 3);
    assert.equal(r.env.ok, false);
    assert.equal(r.env.errors[0]!.code, 'E_NOT_INITIALIZED');
    assert.equal(r.env.errors[0]!.hint, 'Run /principles:onboard');
  });

  it('init creates config and store; a second init is E_ALREADY_EXISTS', () => {
    const r = sb.run(['init', '--store', sb.store]);
    assert.equal(r.status, 0);
    assert.equal(r.env.data.store, sb.store);
    assert.match(String(r.env.data.store_id), /^st_[0-9A-Z]{8}$/);
    assert.equal(r.env.data.git, false);
    assert.ok(existsSync(join(sb.home, 'config.yaml')));
    assert.ok(existsSync(join(sb.store, 'SOURCE.yaml')));
    const again = sb.run(['init', '--store', sb.store]);
    assert.equal(again.status, 4);
    assert.equal(again.env.errors[0]!.code, 'E_ALREADY_EXISTS');
  });

  it('init --git creates a repository in the store', () => {
    const r = sb.run(['init', '--store', sb.store, '--git']);
    assert.equal(r.status, 0);
    if (r.env.data.git) assert.ok(existsSync(join(sb.store, '.git')));
    else assert.ok(r.env.warnings.length > 0);
  });

  it('status after init reports sources and counts', () => {
    sb.init();
    sb.commitPrinciple();
    const r = sb.run(['status']);
    assert.equal(r.env.data.initialized, true);
    assert.equal(r.env.data.profile, 'hands-on');
    assert.equal(r.env.data.sources[0].exists, true);
    assert.equal(r.env.data.counts.principle.active, 1);
    assert.equal(r.env.data.drafts_open, 0);
    assert.equal(r.env.data.invalid_records, 0);
  });

  it('legend works without init, and --human prints plain text', () => {
    const r = sb.run(['legend']);
    assert.equal(r.status, 0);
    assert.match(r.env.data.text, /How to read a principle card/);
    const same = sb.run(['render', 'legend']);
    assert.equal(same.env.data.text, r.env.data.text);
    const h = sb.run(['legend', '--human']);
    assert.equal(h.status, 0);
    assert.ok(h.stdout.startsWith('How to read a principle card'));
    assert.throws(() => JSON.parse(h.stdout));
  });

  it('unknown commands and flags are E_USAGE with exit 1', () => {
    assert.equal(sb.run(['nope']).status, 1);
    assert.equal(sb.run([]).env.errors[0]!.code, 'E_USAGE');
    sb.init();
    const r = sb.run(['list', '--bogus']);
    assert.equal(r.status, 1);
    assert.equal(r.env.errors[0]!.code, 'E_USAGE');
  });

  it('doctor reports a hand-broken file with its line', () => {
    sb.init();
    const id = sb.commitPrinciple();
    const file = join(sb.store, 'principles', sb.filesIn('principles').find((f) => f.startsWith(id))!);
    const lines = readFileSync(file, 'utf8').split('\n');
    const idx = lines.findIndex((l) => l.startsWith('strength:'));
    lines[idx] = 'strength: {should: 1}';
    writeFileSync(file, lines.join('\n'));
    const r = sb.run(['doctor']);
    assert.equal(r.status, 0);
    assert.equal(r.env.data.healthy, false);
    const issue = r.env.data.issues.find((i: any) => i.code === 'E_YAML');
    assert.ok(issue, r.stdout);
    assert.equal(issue.line, idx + 1);
    assert.equal(issue.severity, 'error');
    assert.equal(sb.run(['status']).env.data.invalid_records, 1);
  });

  it('doctor --fix renames a drifted file and removes temp files', () => {
    sb.init();
    const id = sb.commitPrinciple();
    const name = sb.filesIn('principles').find((f) => f.startsWith(id))!;
    renameSync(join(sb.store, 'principles', name), join(sb.store, 'principles', `${id}--wrong-name.md`));
    writeFileSync(join(sb.store, 'principles', `.${id}--x.md.tmp-123-456`), 'junk');
    const check = sb.run(['doctor']);
    assert.equal(check.env.data.healthy, true);
    const codes = check.env.data.issues.map((i: any) => i.code).sort();
    assert.deepEqual(codes, ['FILENAME_DRIFT', 'TEMP_FILE']);
    assert.ok(check.env.data.issues.every((i: any) => i.fixable));
    const fix = sb.run(['doctor', '--fix']);
    assert.equal(fix.status, 0);
    assert.equal(fix.env.data.fixed.length, 2);
    assert.deepEqual(sb.filesIn('principles'), [name]);
    assert.deepEqual(sb.run(['doctor']).env.data.issues, []);
  });

  it('doctor reports a missing SOURCE.yaml as an error', () => {
    sb.init();
    renameSync(join(sb.store, 'SOURCE.yaml'), join(sb.root, 'SOURCE.bak'));
    const r = sb.run(['doctor']);
    assert.equal(r.env.data.healthy, false);
    assert.ok(r.env.data.issues.some((i: any) => i.code === 'MISSING_SOURCE'));
  });
});

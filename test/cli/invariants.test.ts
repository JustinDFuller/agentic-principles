import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { loadConfig, writeConfig } from '../../src/store/config.ts';
import { FilesBackend } from '../../src/store/backends/files.ts';
import { FAKE_NOW, principle, cleanup } from '../helpers.ts';
import { LAUNCHER, Sandbox } from './harness.ts';

const S = 'S-0000001';

describe('store invariants (black-box)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  const violationsOf = (r: ReturnType<Sandbox['run']>): Array<{ code: string }> => (r.env.errors[0] as unknown as { violations: Array<{ code: string }> }).violations;

  it('a hand-broken record file: list exits 2 and names the file; doctor reports it; status says store_ok false', () => {
    sb.commitPrinciple();
    writeFileSync(join(sb.store, 'principles', 'P-0000009--broken.md'), '---\nid: P-0000009\nstatement: {oops: 1}\n---\n');
    const list = sb.run(['list']);
    assert.equal(list.status, 2);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.match(list.env.errors[0]!.message, /P-0000009--broken\.md/);
    assert.equal(list.env.errors[0]!.hint, 'Run principles doctor to see every problem and fix what it can');

    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.equal(doctor.env.data.healthy, false);
    assert.ok(doctor.env.data.issues.some((i: { locator: string }) => i.locator.endsWith('P-0000009--broken.md')));

    const status = sb.run(['status']);
    assert.equal(status.status, 0);
    assert.equal(status.env.data.store_ok, false);
    assert.equal(status.env.data.counts, null);
    assert.deepEqual(status.env.next, ['Run principles doctor to see every problem and fix what it can']);
  });

  it('a principle hand-edited to reference a missing term is a DANGLING_REFERENCE', () => {
    sb.commitPrinciple();
    const file = join(sb.store, 'principles', sb.filesIn('principles')[0]!);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\n---\n/, '\nterms:\n  - T-0000009\n---\n'));
    const list = sb.run(['list']);
    assert.equal(list.status, 2);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.ok(violationsOf(list).some((v) => v.code === 'DANGLING_REFERENCE'));
  });

  it('the same id in two sources with different created_at is a COLLISION', () => {
    const id = sb.commitPrinciple();
    const mirrorRoot = join(sb.root, 'mirror');
    const mirror = new FilesBackend({ root: mirrorRoot });
    FilesBackend.initialize(mirrorRoot, { level: 'user', key: 'local' }, FAKE_NOW);
    mirror.put({ kind: 'principle', entity: principle({ id, created_at: '2026-01-01T00:00:00Z' }) }, null);
    const config = loadConfig(sb.paths());
    config.sources.push({ name: 'mirror', backend: 'files', role: 'mirror', scope: { level: 'user', key: 'local' }, path: mirrorRoot, trusted: true });
    writeConfig(config, sb.paths());
    const r = sb.run(['list']);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.ok(violationsOf(r).some((v) => v.code === 'COLLISION'));
    cleanup(mirrorRoot);
  });

  it('a damaged index file is INDEX_DAMAGED', () => {
    sb.commitPrinciple();
    mkdirSync(sb.cache, { recursive: true });
    writeFileSync(join(sb.cache, 'index-user.json'), '{not json');
    const r = sb.run(['list']);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.ok(violationsOf(r).some((v) => v.code === 'INDEX_DAMAGED'));
  });

  it('an index file from before the format version is stale: list works and the index is rewritten', () => {
    const id = sb.commitPrinciple();
    mkdirSync(sb.cache, { recursive: true });
    const path = join(sb.cache, 'index-user.json');
    writeFileSync(path, `${JSON.stringify({ fingerprint: 'old', built_at: '2026-01-01T00:00:00Z', records: [] })}\n`);
    const r = sb.run(['list']);
    assert.equal(r.status, 0);
    assert.ok(JSON.stringify(r.env.data).includes(id));
    const rewritten = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(typeof rewritten.format_version, 'number');
    assert.ok(Array.isArray(rewritten.files));
    assert.equal(sb.run(['list']).status, 0);
  });

  it('an index file at the current version with the wrong shape is INDEX_DAMAGED', () => {
    sb.commitPrinciple();
    const path = join(sb.cache, 'index-user.json');
    assert.equal(sb.run(['list']).status, 0);
    const current = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ format_version: current.format_version, fingerprint: 'x' }));
    const r = sb.run(['list']);
    assert.equal(r.status, 2);
    assert.ok(violationsOf(r).some((v) => v.code === 'INDEX_DAMAGED'));
  });

  it('a torn journal line makes checkpoint show exit 2 with E_STATE_DAMAGED', () => {
    const id = sb.commitPrinciple();
    assert.equal(sb.run(['journal', 'record', '--session', S, id]).status, 0);
    appendFileSync(join(sb.paths().journalDir, `${S}.jsonl`), '{"type":"applied"');
    const r = sb.run(['checkpoint', 'show', '--session', S]);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_STATE_DAMAGED');
  });

  it('init --git without git on PATH exits 1 with E_USAGE and creates nothing', () => {
    const bin = mkdtempSync(join(tmpdir(), 'principles-bin-'));
    symlinkSync(process.execPath, join(bin, 'node'));
    const r = spawnSync(process.execPath, [LAUNCHER, 'init', '--store', sb.store, '--git'], {
      encoding: 'utf8',
      env: { PATH: bin, PRINCIPLES_HOME: join(sb.root, 'fresh-home'), PRINCIPLES_STATE_DIR: sb.state, PRINCIPLES_CACHE_DIR: sb.cache },
    });
    cleanup(bin);
    assert.equal(r.status, 1);
    const env = JSON.parse(r.stdout);
    assert.equal(env.errors[0].code, 'E_USAGE');
    assert.equal(existsSync(join(sb.root, 'fresh-home', 'config.yaml')), false);
  });

  it('committing a case draft with --approval-quote is E_USAGE', () => {
    const p = sb.commitPrinciple('Prefer small steps.');
    const d = sb.run(
      ['case', 'draft', '--session', S],
      `situation: Choosing between one large PR and three small ones.\nprinciples:\n  - id: ${p}\n    role: applied\ndecision: Split into three PRs.\noutcome: confirmed\n`,
    );
    assert.equal(d.status, 0, d.stdout);
    const c = sb.run(['commit', d.env.data.token, '--approved', '--approval-quote', 'yes, exactly']);
    assert.equal(c.status, 1);
    assert.equal(c.env.errors[0]!.code, 'E_USAGE');
    assert.equal(c.env.errors[0]!.message, '--approval-quote applies to principles, terms and relations, not cases');
  });
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { parseFrontMatter } from '../../src/foundation/yaml.ts';
import { Sandbox } from './harness.ts';

describe('revisions, retire and merge', () => {
  let sb: Sandbox;
  let id: string;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
    id = sb.commitPrinciple('Prefer small steps.');
  });
  afterEach(() => sb.cleanup());

  const record = (pid: string) => {
    const file = sb.filesIn('principles').find((f) => f.startsWith(pid))!;
    return parseFrontMatter(readFileSync(join(sb.store, 'principles', file), 'utf8')).data as any;
  };

  it('a relation recorded before an endpoint changed meaning is stale, in resolve, doctor, status and show', () => {
    const other = sb.commitPrinciple('Prefer finishing what was started.');
    const d = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${id}\nto: ${other}\nrationale: Small steps first.\n`);
    const rel = sb.run(['commit', d.env.data.token, '--approved']).env.data.id as string;
    assert.equal(sb.run(['resolve', id, other]).env.data.result, 'resolved');
    const r = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small, reviewable steps.\n');
    assert.equal(sb.run(['commit', r.env.data.token, '--approved']).status, 0);
    const res = sb.run(['resolve', id, other]);
    assert.equal(res.env.data.result, 'needs_judgment');
    assert.equal(res.env.data.reason, 'stale_rule');
    assert.equal(res.env.data.message, `Conflict: ${id} vs ${other} — rule ${rel} was recorded before ${id} changed meaning; ask whether it still applies`);
    assert.equal(sb.run(['status']).env.data.stale_relations, 1);
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.env.data.healthy, true);
    assert.ok(doctor.env.data.issues.some((i: any) => i.code === 'STALE_RELATION' && i.severity === 'warning' && i.locator === rel));
    const shown = sb.run(['show', id, '--with', 'relations']).env.data.relations as Array<{ line: string }>;
    assert.ok(shown[0]!.line.endsWith(` (stale: recorded before ${id} changed)`));
  });

  it('a semantic revise raises meaning_version and keeps previous_statement', () => {
    const d = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small, reviewable steps.\n');
    assert.equal(d.status, 0, d.stdout);
    assert.equal(d.env.data.change, 'semantic');
    assert.deepEqual(d.env.data.changed_fields, ['statement']);
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    assert.equal(c.status, 0, c.stdout);
    assert.equal(c.env.data.version, 2);
    assert.match(c.env.data.message, new RegExp(`^Updated ${id} \\(semantic\\): `));
    const rec = record(id);
    assert.equal(rec.statement, 'Prefer small, reviewable steps.');
    assert.equal(rec.meaning_version, 2);
    assert.equal(rec.version, 2);
    assert.equal(rec.maturity, 'workshop');
    const last = rec.history.at(-1);
    assert.equal(last.change, 'semantic');
    assert.equal(last.version, 2);
    assert.equal(last.previous_statement, 'Prefer small steps.');
  });

  it('an editorial revise needs --editorial', () => {
    const body = 'rationale: Because small steps are easier to review and to undo.\n';
    const no = sb.run(['principle', 'revise', id, '--expected-version', '1'], body);
    assert.equal(no.status, 1);
    assert.equal(no.env.errors[0]!.code, 'E_USAGE');
    assert.equal(no.env.errors[0]!.hint, 'This change is editorial; pass --editorial "<reason>"');
    const yes = sb.run(['principle', 'revise', id, '--expected-version', '1', '--editorial', 'clearer rationale'], body);
    assert.equal(yes.status, 0, yes.stdout);
    assert.equal(yes.env.data.change, 'editorial');
    const c = sb.run(['commit', yes.env.data.token, '--approved']);
    assert.match(c.env.data.message, /\(editorial\): clearer rationale/);
    const rec = record(id);
    assert.equal(rec.meaning_version, 1);
    assert.equal(rec.history.at(-1).change, 'editorial');
  });

  it('a stale --expected-version is E_VERSION_CONFLICT (exit 4)', () => {
    const r = sb.run(['principle', 'revise', id, '--expected-version', '7'], 'statement: Prefer tiny steps.\n');
    assert.equal(r.status, 4);
    assert.equal(r.env.errors[0]!.code, 'E_VERSION_CONFLICT');
  });

  it('a draft built before another commit conflicts at commit time', () => {
    const a = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer tiny steps.\n');
    const b = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer short steps.\n');
    assert.equal(sb.run(['commit', a.env.data.token, '--approved']).status, 0);
    const c = sb.run(['commit', b.env.data.token, '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.match(c.env.errors[0]!.hint!, /rebuild the draft/);
  });

  it('--firming on a workshop principle is E_INVALID', () => {
    const r = sb.run(['principle', 'revise', id, '--expected-version', '1', '--firming'], 'strength: must\n');
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_INVALID');
    assert.ok(r.env.errors[0]!.hint);
  });

  it('a revise that changes nothing is E_INVALID', () => {
    const r = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small steps.\n');
    assert.equal(r.status, 2);
  });

  it('semantic revise to a firm wording is E_FIRM_TOO_EARLY on a workshop principle', () => {
    const r = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Never take big steps.\n');
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_FIRM_TOO_EARLY');
  });

  it('retire and merge', () => {
    const other = sb.commitPrinciple('Prefer tiny steps when risky.', '');
    assert.ok(other);
    const retire = sb.run(['principle', 'retire', id, '--expected-version', '1', '--reason', 'superseded by habit']);
    assert.equal(retire.status, 0, retire.stdout);
    assert.match(retire.env.data.card, /Status:    retired/);
    const c = sb.run(['commit', retire.env.data.token, '--approved']);
    assert.match(c.env.data.message, new RegExp(`^Retired ${id}: superseded by habit`));
    assert.equal(record(id).status, 'retired');
    assert.equal(record(id).retired.reason, 'superseded by habit');
    assert.equal(sb.run(['list']).env.data.count, 1);
    assert.equal(sb.run(['list', '--status', 'all']).env.data.count, 2);
    assert.equal(sb.run(['list', '--status', 'retired']).env.data.count, 1);

    const a = sb.commitPrinciple('Prefer one thing at a time.');
    const m = sb.run(['principle', 'merge', a, '--into', other, '--expected-version', '1']);
    assert.equal(m.status, 0, m.stdout);
    assert.equal(sb.run(['commit', m.env.data.token, '--approved']).status, 0);
    const shown = sb.run(['show', a]);
    assert.equal(shown.env.data.record.id, other);
    assert.deepEqual(shown.env.data.forwarded_from, [a]);
    const bad = sb.run(['principle', 'merge', other, '--into', id, '--expected-version', '1']);
    assert.equal(bad.status, 2, 'cannot merge into a retired principle');
  });

  it('a revise draft card carries its draft token in the title', () => {
    const r = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small, reviewable steps.\n');
    assert.equal(r.env.ok, true);
    assert.match(r.env.data.card, new RegExp(`Principle ${id} \\(draft ${r.env.data.token}\\)`));
  });
});

describe('a revise draft card shows the fields the commit will change', () => {
  let sb: Sandbox;
  let id: string;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
    id = sb.commitPrinciple('Prefer small steps.');
  });
  afterEach(() => sb.cleanup());

  it('a revise that changes only applies_when.tags shows the new tags and names that field as changed', () => {
    const d = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'applies_when:\n  tags:\n    - delivery\n    - release\n');
    assert.equal(d.status, 0, d.stdout);
    assert.match(d.env.data.card, /^  Tags:\s+delivery, release$/m);
    assert.match(d.env.data.card, /^  Changed:\s+applies_when\.tags$/m);
  });
});

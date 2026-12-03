import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, symlinkSync, utimesSync, writeFileSync, chmodSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { sessionTag } from '../../src/records/ids.ts';
import { Sandbox } from './harness.ts';

const BODY = (statement: string, extra = '') =>
  `statement: ${statement}\nrationale: Because flags left in place become untested permanent branches.\napplies_when:\n  summary: removing old behavior\n${extra}`;

const violationsOf = (r: ReturnType<Sandbox['run']>): Array<{ code: string; message: string }> =>
  (r.env.errors[0] as unknown as { violations: Array<{ code: string; message: string }> }).violations;

function setMerged(file: string, successor: string): void {
  const text = readFileSync(file, 'utf8')
    .replace(/^status: active$/m, 'status: merged')
    .replace(/\n---\n/, `\nsuccessor:\n  id: ${successor}\n  kind: merged_into\n---\n`);
  writeFileSync(file, text);
}

describe('a write never replaces another record file (A1)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a revise of A is refused while another record occupies A\'s file name, and B still shows', () => {
    const a = sb.commitPrinciple('Prefer small changes.');
    const b = sb.commitPrinciple('Prefer reading the code before editing it.');
    const aName = basename(sb.principleFile(a));
    renameSync(sb.principleFile(a), join(sb.store, 'principles', 'notes.md'));
    renameSync(sb.principleFile(b), join(sb.store, 'principles', aName));

    const d = sb.run(
      ['principle', 'revise', a, '--expected-version', '1', '--editorial', 'tidy wording'],
      'rationale: Because small changes are easier to review and to revert, and easier to undo.\n',
    );
    assert.equal(d.status, 0);
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    assert.equal(c.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.match(c.env.errors[0]!.message, new RegExp(`${aName.replace(/[.]/g, '\\.')} belongs to another record`));
    assert.equal(sb.run(['show', b]).env.ok, true);
  });
});

describe('merge chains stay finite and acyclic (A3)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('two merges that point at each other: the second commit is E_INVALID', () => {
    const a = sb.commitPrinciple('Prefer small changes.');
    const b = sb.commitPrinciple('Prefer reading the code before editing it.');
    const d1 = sb.run(['principle', 'merge', a, '--into', b, '--expected-version', '1']);
    const d2 = sb.run(['principle', 'merge', b, '--into', a, '--expected-version', '1']);
    assert.equal(d1.env.ok, true);
    assert.equal(d2.env.ok, true);
    assert.equal(sb.run(['commit', d1.env.data.token, '--approved']).env.ok, true);
    const c2 = sb.run(['commit', d2.env.data.token, '--approved']);
    assert.equal(c2.status, 2);
    assert.equal(c2.env.errors[0]!.code, 'E_INVALID');
    assert.equal(c2.env.errors[0]!.message, `${a} is no longer active`);
  });

  it('a merge loop written by hand is a SUCCESSOR_CYCLE at store open', () => {
    const a = sb.commitPrinciple('Prefer small changes.');
    const b = sb.commitPrinciple('Prefer reading the code before editing it.');
    setMerged(sb.principleFile(a), b);
    setMerged(sb.principleFile(b), a);
    const list = sb.run(['list']);
    assert.equal(list.status, 2);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.ok(violationsOf(list).some((v) => v.code === 'SUCCESSOR_CYCLE'));
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.ok(doctor.env.data.issues.some((i: { code: string }) => i.code === 'SUCCESSOR_CYCLE'));
  });
});

describe('drafts are validated on read (A4)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('an inner token that is a path gives E_STATE_DAMAGED and writes nothing outside the drafts dir', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.'));
    const token = d.env.data.token as string;
    const file = join(sb.state, 'drafts', `${token}.json`);
    const draft = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    draft.token = '../../escaped';
    writeFileSync(file, JSON.stringify(draft));
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.status, 2);
    assert.equal(c.env.errors[0]!.code, 'E_STATE_DAMAGED');
    assert.equal(existsSync(join(sb.root, 'escaped.json')), false);
  });

  it('a draft file of {} gives E_STATE_DAMAGED', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.'));
    const token = d.env.data.token as string;
    writeFileSync(join(sb.state, 'drafts', `${token}.json`), '{}\n');
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.errors[0]!.code, 'E_STATE_DAMAGED');
    assert.equal(sb.run(['draft', 'list']).env.errors[0]!.code, 'E_STATE_DAMAGED');
  });
});

describe('commit re-checks the draft (A5)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a saved draft edited to strength must, without firm_reason, is E_FIRM_TOO_EARLY at commit', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.'));
    const token = d.env.data.token as string;
    const file = join(sb.state, 'drafts', `${token}.json`);
    const draft = JSON.parse(readFileSync(file, 'utf8')) as { entity: { strength: string } };
    draft.entity.strength = 'must';
    writeFileSync(file, JSON.stringify(draft));
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.status, 2);
    assert.equal(c.env.errors[0]!.code, 'E_FIRM_TOO_EARLY');
    assert.equal(sb.filesIn('principles').length, 0);
  });
});

describe('SOURCE.yaml is validated at store open (A6)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a SOURCE.yaml with only a schema is INVALID_SOURCE, and doctor reports it', () => {
    writeFileSync(join(sb.store, 'SOURCE.yaml'), 'schema: "principles/source@1"\n');
    const list = sb.run(['list']);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.ok(violationsOf(list).some((v) => v.code === 'INVALID_SOURCE'));
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.ok(doctor.env.data.issues.some((i: { code: string; severity: string }) => i.code === 'INVALID_SOURCE' && i.severity === 'error'));
  });

  it('format_version 99 is INVALID_SOURCE', () => {
    const file = join(sb.store, 'SOURCE.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^format_version: 1$/m, 'format_version: 99'));
    const list = sb.run(['list']);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.ok(violationsOf(list).some((v) => v.code === 'INVALID_SOURCE'));
  });
});

describe('symlinked store directories are a doctor warning (A7)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a symlinked record directory is a SYMLINKED_DIRECTORY warning and nothing else changes', () => {
    sb.commitPrinciple();
    const moved = join(sb.root, 'moved-principles');
    renameSync(join(sb.store, 'principles'), moved);
    symlinkSync(moved, join(sb.store, 'principles'));
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.ok(doctor.env.data.issues.some((i: { code: string; severity: string }) => i.code === 'SYMLINKED_DIRECTORY' && i.severity === 'warning'));
    assert.equal(sb.run(['list']).env.ok, true);
  });

  it('a symlinked store root is a SYMLINKED_DIRECTORY warning', () => {
    const moved = join(sb.root, 'moved-store');
    renameSync(sb.store, moved);
    symlinkSync(moved, sb.store);
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.ok(doctor.env.data.issues.some((i: { code: string; severity: string }) => i.code === 'SYMLINKED_DIRECTORY' && i.severity === 'warning'));
  });
});

describe('YAML line and paragraph separators (A8)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a rationale with U+2028 is refused at draft; a record that already holds the escape still lists, and doctor warns', () => {
    const body = JSON.stringify({
      statement: 'Prefer small changes.',
      rationale: 'Because a\u2028b is still one reason.',
      applies_when: { summary: 'Making changes' },
    });
    const d = sb.run(['principle', 'draft'], body);
    assert.equal(d.env.ok, false);
    assert.equal(d.env.errors[0]!.code, 'E_INVALID');
    assert.equal(d.env.errors[0]!.field, 'rationale');
    const made = sb.commitPrinciple('Prefer small changes.');
    const file = sb.principleFile(made);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^rationale: .*$/m, 'rationale: "Because a\\u2028b is still one reason."'));
    assert.equal(sb.run(['list']).env.ok, true);
    assert.deepEqual(sb.run(['doctor']).env.data.issues.map((i: { code: string }) => i.code), ['MULTILINE_TEXT']);
  });

  it('a hand-written raw U+2028 is E_YAML: doctor reports it and exits 0, list is E_STORE_INVARIANT', () => {
    const id = sb.commitPrinciple();
    const file = sb.principleFile(id);
    writeFileSync(file, readFileSync(file, 'utf8').replace('Because', 'Because\u2028'));
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.ok(doctor.env.data.issues.some((i: { code: string }) => i.code === 'E_YAML'));
    const list = sb.run(['list']);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');
  });

  it('doctor reports an unreadable record as UNREADABLE instead of crashing', { skip: process.getuid?.() === 0 }, () => {
    const id = sb.commitPrinciple();
    const file = sb.principleFile(id);
    chmodSync(file, 0);
    try {
      const doctor = sb.run(['doctor']);
      assert.equal(doctor.status, 0);
      assert.ok(doctor.env.data.issues.some((i: { code: string; severity: string }) => i.code === 'UNREADABLE' && i.severity === 'error'));
    } finally {
      chmodSync(file, 0o644);
    }
  });
});

describe('a blank --firm-reason is a usage error (A9)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('principle draft --firm-reason "   " is E_USAGE', () => {
    const r = sb.run(['principle', 'draft', '--firm-reason', '   '], BODY('Prefer deleting dead code over hiding it.'));
    assert.equal(r.status, 1);
    assert.equal(r.env.errors[0]!.code, 'E_USAGE');
  });
});

describe('the shape of a relation when (A10)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a when that is a sentence is E_INVALID at field when', () => {
    const a = sb.commitPrinciple('Prefer small changes.');
    const b = sb.commitPrinciple('Prefer reading the code before editing it.');
    const r = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${a}\nto: ${b}\nwhen: only on weekdays\nrationale: Because the first one usually wins.\n`);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_INVALID');
    assert.equal(r.env.errors[0]!.field, 'when');
  });

  it('a when with an unknown key is E_INVALID at field when', () => {
    const a = sb.commitPrinciple('Prefer small changes.');
    const b = sb.commitPrinciple('Prefer reading the code before editing it.');
    const body = JSON.stringify({ type: 'precedes', from: a, to: b, when: { bogus: 1 }, rationale: 'Because the first one usually wins.' });
    const r = sb.run(['relation', 'draft'], body);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_INVALID');
    assert.equal(r.env.errors[0]!.field, 'when');
  });
});

describe('a damaged ledger (A12)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a garbage ledger line is LEDGER_DAMAGED at list, and doctor reports it and exits 0', () => {
    sb.commitPrinciple();
    writeFileSync(join(sb.store, 'ledger', '2026-11.jsonl'), '{"at":"2026-11-29T12:00:00Z","id":"P-0000001","mv":1,"outcome":"confirmed"}\nnot json\n');
    const list = sb.run(['list']);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');
    const violation = violationsOf(list).find((v) => v.code === 'LEDGER_DAMAGED');
    assert.ok(violation);
    assert.match(violation.message, /ledger\/2026-11\.jsonl line 2/);
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.ok(doctor.env.data.issues.some((i: { code: string }) => i.code === 'LEDGER_DAMAGED'));
  });
});

describe('unattended sessions cannot approve (A11)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('commit for a draft in an unattended session is E_NEEDS_USER (exit 5)', () => {
    const sid = 'unattended-session';
    const tag = sessionTag(sid);
    sb.hook('session-start', { session_id: sid, source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    const d = sb.run(['principle', 'draft', '--session', tag], BODY('Prefer deleting dead code over hiding it.'));
    const c = sb.run(['commit', d.env.data.token as string, '--approved']);
    assert.equal(c.status, 5);
    assert.equal(c.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.equal(sb.filesIn('principles').length, 0);
  });

  it('checkpoint commit in an unattended session is E_NEEDS_USER (exit 5)', () => {
    const sid = 'unattended-checkpoint';
    const tag = sessionTag(sid);
    sb.hook('session-start', { session_id: sid, source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    const c = sb.run(['checkpoint', 'commit', '--session', tag, '--checkpoint', 'x', '--approved']);
    assert.equal(c.status, 5);
    assert.equal(c.env.errors[0]!.code, 'E_NEEDS_USER');
  });
});

describe('dot-named files are ignored by scans (A4)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a .DS_Store in ledger/ and principles/ leaves list and doctor healthy', () => {
    sb.commitPrinciple('Prefer small changes.');
    writeFileSync(join(sb.store, 'ledger', '.DS_Store'), 'x');
    writeFileSync(join(sb.store, 'principles', '.DS_Store'), 'x');
    assert.equal(sb.run(['list']).env.ok, true);
    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    assert.equal(doctor.env.data.healthy, true);
    assert.deepEqual(doctor.env.data.issues, []);
  });

  it('a leftover temp file older than 10 minutes in the drafts dir is a fixable TEMP_FILE; a fresh one is not reported', () => {
    sb.run(['principle', 'draft'], 'statement: Prefer small changes.\nrationale: Because small changes are easy to review.\napplies_when:\n  summary: editing\n');
    const old = join(sb.state, 'drafts', '.D-AAAAAAA.json.tmp-1-2');
    const fresh = join(sb.state, 'drafts', '.D-BBBBBBB.json.tmp-3-4');
    writeFileSync(old, 'x');
    const eleven = (Date.now() - 11 * 60 * 1000) / 1000;
    utimesSync(old, eleven, eleven);
    writeFileSync(fresh, 'x');
    const check = sb.run(['doctor']);
    assert.equal(check.env.data.healthy, true);
    const temps = check.env.data.issues.filter((i: { code: string }) => i.code === 'TEMP_FILE');
    assert.deepEqual(temps.map((i: { locator: string }) => i.locator), ['.D-AAAAAAA.json.tmp-1-2']);
    assert.equal(temps[0].fixable, true);
    const fix = sb.run(['doctor', '--fix']);
    assert.ok(fix.env.data.fixed.some((f: { code: string; locator: string }) => f.code === 'TEMP_FILE' && f.locator === '.D-AAAAAAA.json.tmp-1-2'));
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(fresh), true);
  });
});


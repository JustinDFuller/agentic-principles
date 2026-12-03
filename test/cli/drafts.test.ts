import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { GATE_NEXT } from '../../src/vocabulary/vocabulary.ts';
import { Sandbox } from './harness.ts';

const BODY = (statement: string, extra = '') =>
  `statement: ${statement}\nrationale: Because flags left in place become untested permanent branches.\napplies_when:\n  summary: removing old behavior\n${extra}`;

describe('draft and commit', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('principle draft returns a card, a token and no similar entries', () => {
    const r = sb.run(['principle', 'draft', '--session', 'S-0000001'], BODY('Prefer deleting dead code over hiding it.', 'quotes:\n  - just delete the old one\n'));
    assert.equal(r.status, 0);
    assert.equal(r.env.command, 'principle draft');
    assert.match(r.env.data.token, /^D-[0-9A-Z]{7}$/);
    assert.match(r.env.data.card, /Prefer deleting dead code over hiding it\./);
    assert.match(r.env.data.card, /workshop \(new, still being shaped\)/);
    assert.match(r.env.data.card, /your words, 2026-11-29: "just delete the old one"/);
    assert.deepEqual(r.env.data.similar, []);
    assert.ok(r.env.next[0]!.includes(`principles commit ${r.env.data.token} --approved`));
    assert.equal(sb.filesIn('principles').length, 0, 'a draft writes nothing to the store');
  });

  it('commit without --approved is E_NEEDS_USER (exit 5)', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer small steps.'));
    const r = sb.run(['commit', d.env.data.token]);
    assert.equal(r.status, 5);
    assert.equal(r.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.match(r.env.errors[0]!.hint!, /Show the card to the user first/);
  });

  it('commit --approved writes the file, and a second commit is idempotent', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer small steps.'));
    const c = sb.run(['commit', d.env.data.token, '--approved', '--approval-quote', 'yes, that is right']);
    assert.equal(c.status, 0);
    assert.match(c.env.data.id, /^P-[0-9A-Z]{7}$/);
    assert.equal(c.env.data.version, 1);
    assert.match(c.env.data.message, /^Recorded P-[0-9A-Z]{7}: "Prefer small steps\."/);
    assert.equal(c.env.data.already_committed, undefined);
    const files = sb.filesIn('principles');
    assert.equal(files.length, 1);
    assert.ok(files[0]!.startsWith(`${c.env.data.id}--prefer-small-steps`));
    const text = readFileSync(join(sb.store, 'principles', files[0]!), 'utf8');
    assert.match(text, /yes, that is right/);

    const again = sb.run(['commit', d.env.data.token, '--approved']);
    assert.equal(again.status, 0);
    assert.equal(again.env.data.already_committed, true);
    assert.equal(again.env.data.id, c.env.data.id);
    assert.equal(again.env.data.message, c.env.data.message);
    assert.equal(sb.filesIn('principles').length, 1);
  });

  it('show gives the card; a mistyped id gives did_you_mean', () => {
    const id = sb.commitPrinciple('Prefer small steps.');
    const r = sb.run(['show', id]);
    assert.equal(r.status, 0);
    assert.equal(r.env.data.version, 1);
    assert.match(r.env.data.card, new RegExp(`Principle ${id}`));
    const typo = `${id.slice(0, -1)}${id.endsWith('0') ? '1' : '0'}`;
    const miss = sb.run(['show', typo]);
    assert.equal(miss.status, 3);
    assert.equal(miss.env.errors[0]!.code, 'E_NOT_FOUND');
    assert.ok((miss.env.errors[0]!.did_you_mean as string[]).includes(id));
  });

  it('slugs are made unique with -2', () => {
    sb.commitPrinciple('Prefer small steps.');
    sb.commitPrinciple('Prefer small steps.');
    assert.ok(sb.filesIn('principles').some((f) => f.endsWith('--prefer-small-steps-2.md')));
  });

  it('a must-strength draft is E_FIRM_TOO_EARLY, and works with --firm-reason', () => {
    const body = `${BODY('Prefer small steps.')}strength: must\n`;
    const r = sb.run(['principle', 'draft'], body);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_FIRM_TOO_EARLY');
    assert.match(r.env.errors[0]!.hint!, /--firm-reason/);
    const ok = sb.run(['principle', 'draft', '--firm-reason', 'user said it is non-negotiable'], body);
    assert.equal(ok.status, 0);
    assert.match(ok.env.data.card, /Strength:  must/);
  });

  it('"always" in the statement is E_FIRM_TOO_EARLY', () => {
    const r = sb.run(['principle', 'draft'], BODY('Always delete dead code.'));
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_FIRM_TOO_EARLY');
  });

  it('empty stdin is E_USAGE with a heredoc hint', () => {
    const r = sb.run(['principle', 'draft'], '');
    assert.equal(r.status, 1);
    assert.equal(r.env.errors[0]!.code, 'E_USAGE');
    assert.match(r.env.errors[0]!.hint!, /principles principle draft <<'EOF'/);
  });

  it('JSON stdin works', () => {
    const r = sb.run(
      ['principle', 'draft'],
      JSON.stringify({ statement: 'Prefer JSON when it is easier.', rationale: 'Because machines write it reliably.', applies_when: { summary: 'agent input', tags: ['agents'] } }),
    );
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.env.data.card, /Prefer JSON when it is easier\./);
  });

  it('malformed YAML on stdin is E_YAML (exit 2)', () => {
    const r = sb.run(['principle', 'draft'], 'statement: {not: allowed}\n');
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_YAML');
  });

  it('plain prose on stdin is E_YAML with an example hint', () => {
    const r = sb.run(['principle', 'draft'], 'I would like to prefer small steps always\n');
    assert.equal(r.env.errors[0]!.code, 'E_YAML');
    assert.ok(r.env.errors[0]!.hint!.includes('statement:'));
    const t = sb.run(['term', 'draft'], 'just some words\n');
    assert.equal(t.env.errors[0]!.code, 'E_YAML');
    assert.ok(t.env.errors[0]!.hint!.includes('definition:'));
  });

  it('missing required fields and unknown fields are E_INVALID', () => {
    const r = sb.run(['principle', 'draft'], 'statement: Prefer small steps.\n');
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_INVALID');
    assert.ok(r.env.errors.some((e) => e.field === 'rationale'));
    const u = sb.run(['principle', 'draft'], `${BODY('Prefer small steps.')}colour: red\n`);
    assert.equal(u.env.errors[0]!.code, 'E_INVALID');
    assert.equal(u.env.errors[0]!.field, 'colour');
  });

  it('a similar active principle is offered for refinement', () => {
    const id = sb.commitPrinciple('Prefer deleting dead code over hiding it behind flags.');
    const r = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it behind feature flags.'));
    assert.equal(r.env.data.similar[0].id, id);
    assert.ok(r.env.next.includes(`Offer "refine ${id} instead" as an option`));
  });

  it('draft list, show and discard', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer small steps.'));
    const token = d.env.data.token;
    const list = sb.run(['draft', 'list']);
    assert.equal(list.env.data.drafts.length, 1);
    assert.equal(list.env.data.drafts[0].status, 'open');
    assert.equal(sb.run(['status']).env.data.drafts_open, 1);
    assert.match(sb.run(['draft', 'show', token]).env.data.card, /Prefer small steps\./);
    assert.match(sb.run(['render', 'card', token]).env.data.text, /Prefer small steps\./);
    const x = sb.run(['draft', 'discard', token]);
    assert.equal(x.status, 0);
    assert.equal(sb.run(['draft', 'list']).env.data.drafts.length, 0);
    const again = sb.run(['draft', 'discard', token]);
    assert.equal(again.status, 3);
    assert.equal(again.env.errors[0]!.code, 'E_NOT_FOUND');
    assert.equal(sb.run(['commit', token, '--approved']).env.errors[0]!.code, 'E_NOT_FOUND');
  });

  it('an expired uncommitted draft is E_NOT_FOUND with a rebuild hint', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer small steps.'));
    const r = sb.run(['commit', d.env.data.token, '--approved'], '', { PRINCIPLES_FAKE_NOW: '2026-12-05T12:00:00Z' });
    assert.equal(r.status, 3);
    assert.match(r.env.errors[0]!.message, /expired/);
    assert.match(r.env.errors[0]!.hint!, /rebuild/);
  });

  it('a damaged draft file is E_STATE_DAMAGED', () => {
    sb.run(['principle', 'draft'], BODY('Prefer small steps.'));
    writeFileSync(join(sb.state, 'drafts', 'junk.json'), 'not json');
    const broken = sb.run(['draft', 'list']);
    assert.equal(broken.status, 2);
    assert.equal(broken.env.errors[0]!.code, 'E_STATE_DAMAGED');
  });

  it('a dot-named file and another process\'s temp file in the drafts dir are skipped by draft list', () => {
    const d = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.'));
    writeFileSync(join(sb.state, 'drafts', '.junk'), 'junk');
    writeFileSync(join(sb.state, 'drafts', '.D-CCCCCCC.json.tmp-5-6'), 'partial');
    const list = sb.run(['draft', 'list']);
    assert.equal(list.status, 0);
    assert.deepEqual(list.env.data.drafts.map((x: { token: string }) => x.token), [d.env.data.token]);
  });

  it('confirm.mode=two_step: principle draft and revise carry the two-step line in next[]', () => {
    assert.equal(sb.run(['settings', 'set', 'confirm.mode', 'two_step', '--approved']).status, 0);
    const d = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.'));
    assert.ok(d.env.next.includes(GATE_NEXT.confirm.two_step), d.stdout);
    const id = sb.commitPrinciple('Prefer keeping tests close to the code.');
    const version = sb.run(['show', id]).env.data.version;
    const r = sb.run(['principle', 'revise', id, '--expected-version', String(version)], 'statement: Prefer keeping tests next to the code they cover.\n');
    assert.ok(r.env.next.includes(GATE_NEXT.confirm.two_step), r.stdout);
  });

  it('confirm.mode=two_step: term and case drafts carry the two-step line and no single-step commit line', () => {
    assert.equal(sb.run(['settings', 'set', 'confirm.mode', 'two_step', '--approved']).status, 0);
    const term = sb.run(['term', 'draft'], 'term: review\ndefinition: A pass over a change before it merges.\n');
    const kase = sb.run(['case', 'draft', '--session', 'S-0000001'], 'situation: User was asked to adopt a rule about commit message length.\ndecision: Always limit commit messages to 50 characters.\noutcome: rejected\n');
    for (const r of [term, kase]) {
      assert.equal(r.status, 0, r.stdout);
      assert.ok(r.env.next.includes(GATE_NEXT.confirm.two_step), r.stdout);
      assert.ok(!r.env.next.some((line) => line.includes('then run: principles commit')), r.stdout);
    }
  });
});

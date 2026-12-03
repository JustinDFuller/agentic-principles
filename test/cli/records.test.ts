import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

describe('terms, relations, cases', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  function commitTerm(term = 'dead code'): string {
    const d = sb.run(['term', 'draft'], `term: ${term}\ndefinition: Code that no live path can reach.\nexcludes:\n  - feature-flagged code\n`);
    assert.equal(d.status, 0, d.stdout);
    assert.match(d.env.data.card, new RegExp(`New term \\(draft ${d.env.data.token}\\) — "${term}"`));
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    assert.match(c.env.data.message, /^Recorded T-/);
    return c.env.data.id;
  }

  it('term draft and commit, then a principle referencing it shows the term name', () => {
    const t = commitTerm();
    const d = sb.run(
      ['principle', 'draft'],
      `statement: Prefer deleting dead code over hiding it.\nrationale: Because hidden code rots.\napplies_when:\n  summary: removing code\nterms:\n  - ${t}\n`,
    );
    assert.equal(d.status, 0, d.stdout);
    assert.match(d.env.data.card, new RegExp(`Terms:     dead code \\(${t}\\)`));
    const dup = sb.run(['term', 'draft'], 'term: Dead Code\ndefinition: Same.\n');
    assert.equal(dup.env.errors[0]!.code, 'E_ALREADY_EXISTS');
    assert.equal(dup.status, 4);
  });

  it('a missing term id is E_NOT_FOUND with field terms[0]', () => {
    const r = sb.run(
      ['principle', 'draft'],
      'statement: Prefer deleting dead code over hiding it.\nrationale: Because hidden code rots.\napplies_when:\n  summary: removing code\nterms:\n  - T-0000000\n',
    );
    assert.equal(r.status, 3);
    assert.equal(r.env.errors[0]!.code, 'E_NOT_FOUND');
    assert.equal(r.env.errors[0]!.field, 'terms[0]');
  });

  it('term revise: semantic raises meaning_version, editorial needs a reason', () => {
    const t = commitTerm();
    const sem = sb.run(['term', 'revise', t, '--expected-version', '1'], 'definition: Code no live path can reach, including tests.\n');
    assert.equal(sem.status, 0, sem.stdout);
    assert.equal(sem.env.data.change, 'semantic');
    const c = sb.run(['commit', sem.env.data.token, '--approved']);
    assert.match(c.env.data.message, new RegExp(`^Updated ${t} \\(semantic\\)`));
    assert.equal(sb.run(['show', t]).env.data.record.meaning_version, 2);
    const ed = sb.run(['term', 'revise', t, '--expected-version', '2'], 'examples:\n  - an unused helper\n');
    assert.equal(ed.status, 1);
    assert.equal(sb.run(['term', 'revise', t, '--expected-version', '2', '--editorial', 'add example'], 'examples:\n  - an unused helper\n').status, 0);
  });

  it('a tension with ids out of order gets swapped', () => {
    const a = sb.commitPrinciple('Prefer small steps.');
    const b = sb.commitPrinciple('Prefer finishing what was started.');
    const [lo, hi] = [a, b].sort() as [string, string];
    const r = sb.run(['relation', 'draft'], `type: tension\nfrom: ${hi}\nto: ${lo}\nrationale: Small steps can leave work unfinished.\n`);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.env.data.card, new RegExp(`${lo} tension ${hi}`));
    const c = sb.run(['commit', r.env.data.token, '--approved']);
    assert.match(c.env.data.message, /^Recorded R-/);
    const rel = sb.run(['show', c.env.data.id]);
    assert.equal(rel.env.data.record.from.id, lo);
    assert.equal(rel.env.data.record.to.id, hi);
    assert.equal(rel.env.data.record.from.meaning_version, 1);
    const withRel = sb.run(['show', lo, '--with', 'relations']);
    assert.equal(withRel.env.data.relations.length, 1);
    assert.equal(withRel.env.data.relations[0].id, c.env.data.id);
  });

  it('a relation needs active principles, and can be retired', () => {
    const a = sb.commitPrinciple('Prefer small steps.');
    const bad = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${a}\nto: P-0000000\nrationale: x\n`);
    assert.equal(bad.status, 3);
    const b = sb.commitPrinciple('Prefer finishing what was started.');
    const d = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${a}\nto: ${b}\nrationale: Finishing wins.\nwhen:\n  tags_any:\n    - delivery\n`);
    assert.match(d.env.data.card, new RegExp(`${a} precedes ${b} when #delivery`));
    const id = sb.run(['commit', d.env.data.token, '--approved']).env.data.id;
    const r = sb.run(['relation', 'retire', id, '--expected-version', '1', '--reason', 'no longer true']);
    assert.equal(r.status, 0, r.stdout);
    const c = sb.run(['commit', r.env.data.token, '--approved']);
    assert.match(c.env.data.message, new RegExp(`^Retired ${id}`));
    assert.equal(sb.run(['list', '--kind', 'relation']).env.data.count, 0);
    assert.equal(sb.run(['list', '--kind', 'relation', '--status', 'all']).env.data.count, 1);
  });

  it('a relation card names every condition present, and only those', () => {
    const a = sb.commitPrinciple('Prefer small steps.');
    const b = sb.commitPrinciple('Prefer finishing what was started.');
    const full = sb.run(
      ['relation', 'draft'],
      `type: precedes\nfrom: ${a}\nto: ${b}\nrationale: Finishing wins.\nwhen:\n  tags_any:\n    - alpha\n    - beta\n  tags_all:\n    - gamma\n    - delta\n  projects:\n    - web\n    - api\n  note: only for releases\n`,
    );
    assert.equal(full.status, 0, full.stdout);
    assert.ok(full.env.data.card.includes(`${a} precedes ${b} when #alpha #beta (any), all of #gamma #delta, in projects web, api, note: only for releases`));
    const only = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${a}\nto: ${b}\nrationale: Finishing wins.\nwhen:\n  projects:\n    - web\n`);
    assert.ok(only.env.data.card.includes(`${a} precedes ${b} when in projects web —`));
    assert.equal(only.env.data.card.includes('(any)'), false);
    assert.equal(only.env.data.card.includes('note:'), false);
  });

  it('case draft and commit', () => {
    const p = sb.commitPrinciple('Prefer small steps.');
    const d = sb.run(
      ['case', 'draft', '--session', 'S-0000001'],
      `situation: Choosing between one large PR and three small ones.\nprinciples:\n  - id: ${p}\n    role: applied\ndecision: Split into three PRs.\noutcome: confirmed\nfeedback_quote: yes, exactly\n`,
    );
    assert.equal(d.status, 0, d.stdout);
    assert.match(d.env.data.card, /Situation:/);
    assert.match(d.env.data.card, new RegExp(`${p} \\(applied\\)`));
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    assert.equal(c.status, 0, c.stdout);
    assert.match(c.env.data.message, /^Recorded C-/);
    const text = readFileSync(join(sb.store, 'cases', '2026', '11', `${c.env.data.id}.md`), 'utf8');
    assert.match(text, /meaning_version: 1/);
    assert.match(text, /visibility: private/);
    const shown = sb.run(['show', p, '--with', 'cases']);
    assert.equal(shown.env.data.cases[0].id, c.env.data.id);
    assert.equal(shown.env.data.cases[0].outcome, 'confirmed');
  });

  it('show --with terms returns the full term entities', () => {
    const t = commitTerm();
    sb.run(['principle', 'draft'], `statement: Prefer deleting dead code.\nrationale: Because it rots.\napplies_when:\n  summary: removing code\nterms:\n  - ${t}\n`);
    const id = sb.commitPrinciple('Prefer removing dead code quickly.', `terms:\n  - ${t}\n`);
    const r = sb.run(['show', id, '--with', 'terms']);
    assert.equal(r.env.data.terms[0].term, 'dead code');
    assert.equal(sb.run(['show', id, '--with', 'bogus']).status, 1);
  });
});

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

const SESSION = 'S-0000001';

describe('problems: corrected examples kept for later (CLI)', () => {
  let sb: Sandbox;
  let p: string;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
    p = sb.commitPrinciple('Prefer small steps.');
  });
  afterEach(() => sb.cleanup());

  const caseYaml = (principle: string, opts: { situation?: string; role?: string; outcome?: string; meaningVersion?: number; decision?: string; quote?: string } = {}) =>
    [
      `situation: ${opts.situation ?? 'Choosing between one large PR and three small ones.'}`,
      'principles:',
      `  - id: ${principle}`,
      `    role: ${opts.role ?? 'applied'}`,
      ...(opts.meaningVersion === undefined ? [] : [`    meaning_version: ${opts.meaningVersion}`]),
      `decision: ${opts.decision ?? 'Split into three PRs.'}`,
      `outcome: ${opts.outcome ?? 'corrected'}`,
      ...(opts.quote === undefined ? [] : [`feedback_quote: ${opts.quote}`]),
    ].join('\n') + '\n';

  const commitCase = (yaml: string) => {
    const d = sb.run(['case', 'draft', '--session', SESSION], yaml);
    assert.equal(d.status, 0, d.stdout);
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    assert.equal(c.status, 0, c.stdout);
    return c;
  };

  const reviseStatement = (id: string, statement: string) => {
    const version = sb.run(['show', id]).env.data.version;
    const r = sb.run(['principle', 'revise', id, '--expected-version', String(version)], `statement: ${statement}\n`);
    assert.equal(r.status, 0, r.stdout);
    const c = sb.run(['commit', r.env.data.token, '--approved']);
    assert.equal(c.status, 0, c.stdout);
  };

  it('a corrected case that applied a principle is listed as one open example', () => {
    const c = commitCase(caseYaml(p, { meaningVersion: 1 }));
    const r = sb.run(['problems']);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.env.data.groups.length, 1);
    const [group] = r.env.data.groups;
    assert.deepEqual([group.id, group.meaning_version, group.earlier], [p, 1, 0]);
    assert.equal(group.statement, 'Prefer small steps.');
    assert.deepEqual(group.open.map((e: any) => [e.case, e.situation]), [[c.env.data.id, 'Choosing between one large PR and three small ones.']]);
    assert.ok(r.env.data.text.includes(c.env.data.id));
    assert.ok(r.env.data.text.includes('Choosing between one large PR and three small ones.'));
    assert.match(r.env.data.text, new RegExp(`^${p} — 1 open problem\\n  "Prefer small steps\\."\\n  ${c.env.data.id}  `));
  });

  it('a prevailed case or a confirmed case is not listed', () => {
    commitCase(caseYaml(p, { role: 'prevailed' }));
    commitCase(caseYaml(p, { outcome: 'confirmed' }));
    const r = sb.run(['problems']);
    assert.deepEqual(r.env.data.groups, []);
    assert.equal(r.env.data.text, 'No recorded problems.');
  });

  it('after a semantic revise the earlier example is history, and a new example counts as earlier', () => {
    const old = commitCase(caseYaml(p));
    reviseStatement(p, 'Prefer small, reviewable steps.');
    assert.deepEqual(sb.run(['problems']).env.data.groups, []);
    const shown = sb.run(['show', p, '--with', 'cases']).env.data.cases;
    const oldCase = shown.find((c: any) => c.id === old.env.data.id);
    assert.equal(oldCase.open, false);
    assert.equal(oldCase.meaning_version, 1);
    assert.equal(oldCase.role, 'applied');
    assert.equal(oldCase.decision, 'Split into three PRs.');

    const fresh = commitCase(caseYaml(p, { situation: 'Reviewing a large diff.' }));
    const r = sb.run(['problems']);
    assert.equal(r.env.data.groups.length, 1);
    assert.deepEqual([r.env.data.groups[0].meaning_version, r.env.data.groups[0].open.length, r.env.data.groups[0].earlier], [2, 1, 1]);
    assert.equal(r.env.data.groups[0].open[0].case, fresh.env.data.id);
    assert.match(r.env.data.text, /\(1 earlier\)/);
    assert.equal(sb.run(['show', p, '--with', 'cases']).env.data.cases.find((c: any) => c.id === fresh.env.data.id).open, true);
  });

  it('case draft rejects a meaning_version above the current one and keeps a lower valid one', () => {
    const high = sb.run(['case', 'draft', '--session', SESSION], caseYaml(p, { meaningVersion: 99 }));
    assert.equal(high.status, 2);
    assert.equal(high.env.errors[0]!.code, 'E_INVALID');
    assert.equal(high.env.errors[0]!.field, 'principles[0].meaning_version');

    reviseStatement(p, 'Prefer small, reviewable steps.');
    const low = commitCase(caseYaml(p, { meaningVersion: 1 }));
    const cases = sb.run(['show', p, '--with', 'cases']).env.data.cases;
    assert.deepEqual(cases.map((c: any) => [c.id, c.meaning_version, c.open]), [[low.env.data.id, 1, false]]);
  });

  it('with review.problem_threshold 2, the second corrected example returns a nudge, and a retry changes nothing', () => {
    assert.equal(sb.run(['settings', 'set', 'review.problem_threshold', '2', '--approved']).status, 0);
    const d1 = sb.run(['case', 'draft', '--session', SESSION], caseYaml(p, { meaningVersion: 1 }));
    const first = sb.run(['commit', d1.env.data.token, '--approved']);
    assert.equal(first.status, 0, first.stdout);
    assert.equal(first.env.data.problems, undefined);
    assert.equal(first.env.next.some((n: string) => n.includes('principles:review')), false);

    const d2 = sb.run(['case', 'draft', '--session', SESSION], caseYaml(p, { situation: 'Reviewing a large diff.', meaningVersion: 1 }));
    const second = sb.run(['commit', d2.env.data.token, '--approved']);
    assert.equal(second.status, 0, second.stdout);
    assert.deepEqual(second.env.data.problems, [{ id: p, open: 2, threshold: 2 }]);
    assert.equal(second.env.next.filter((n: string) => n.includes('principles:review')).length, 1);
    assert.ok(second.env.next.some((n: string) => n.includes(`${p} now has 2 recorded problems`)));

    const before = sb.run(['show', p, '--with', 'cases']).env.data.cases.length;
    const retry = sb.run(['commit', d2.env.data.token, '--approved']);
    assert.equal(retry.status, 0, retry.stdout);
    assert.equal(retry.env.data.already_committed, true);
    assert.equal(retry.env.data.id, second.env.data.id);
    assert.deepEqual(retry.env.data.problems, second.env.data.problems);
    assert.deepEqual(retry.env.next, second.env.next);
    assert.equal(sb.run(['show', p, '--with', 'cases']).env.data.cases.length, before);
  });

  it('problems --id for a principle with no examples returns no groups', () => {
    const other = sb.commitPrinciple('Prefer finishing what was started.');
    commitCase(caseYaml(p));
    const r = sb.run(['problems', '--id', other]);
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(r.env.data.groups, []);
    assert.equal(r.env.data.text, 'No recorded problems.');
    assert.equal(sb.run(['problems', '--id', p]).env.data.groups.length, 1);
    assert.equal(sb.run(['problems', '--id', 'nope']).status, 1);
  });

  it('multi-line situation and decision are shown on one line, and the quote is kept', () => {
    commitCase(
      [
        'situation: |',
        '  The diff touched three modules.',
        '  Reviewers could not follow it.',
        'principles:',
        `  - id: ${p}`,
        '    role: applied',
        'decision: |',
        '  Split it',
        '  by module.',
        'outcome: corrected',
        'feedback_quote: too much at once, really',
        '',
      ].join('\n'),
    );
    const r = sb.run(['problems']);
    const [example] = r.env.data.groups[0].open;
    assert.equal(example.situation, 'The diff touched three modules. Reviewers could not follow it.');
    assert.equal(example.decision, 'Split it by module.');
    assert.equal(example.quote, 'too much at once, really');
    const line = r.env.data.text.split('\n').find((l: string) => l.includes(example.case));
    assert.ok(line.startsWith(`  ${example.case}  `));
    assert.ok(line.endsWith(' → Split it by module.'));
  });
});

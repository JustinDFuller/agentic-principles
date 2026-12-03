import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

describe('relations: stale edges and conditions (CLI)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  const rel = (type: string, from: string, to: string, when = ''): string => {
    const d = sb.run(['relation', 'draft'], `type: ${type}\nfrom: ${from}\nto: ${to}\nrationale: Because the order matters.\n${when}`);
    assert.equal(d.status, 0, d.stdout);
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    assert.equal(c.status, 0, c.stdout);
    return c.env.data.id as string;
  };

  const revise = (id: string, statement: string): void => {
    const version = sb.run(['show', id]).env.data.version;
    const d = sb.run(['principle', 'revise', id, '--expected-version', String(version)], `statement: ${statement}\n`);
    assert.equal(d.status, 0, d.stdout);
    assert.equal(sb.run(['commit', d.env.data.token, '--approved']).status, 0);
  };

  const merge = (id: string, into: string): void => {
    const version = sb.run(['show', id]).env.data.version;
    const d = sb.run(['principle', 'merge', id, '--into', into, '--expected-version', String(version)]);
    assert.equal(d.status, 0, d.stdout);
    assert.equal(sb.run(['commit', d.env.data.token, '--approved']).status, 0);
  };

  const staleIssues = (): Array<{ code: string; locator: string }> => sb.run(['doctor']).env.data.issues.filter((i: { code: string }) => i.code === 'STALE_RELATION');

  it('an edge whose endpoint changed meaning is stale: resolve asks, and doctor names it', () => {
    const a = sb.commitPrinciple('Prefer small changes.');
    const b = sb.commitPrinciple('Prefer keeping flags for rollouts.');
    const c = sb.commitPrinciple('Prefer one large change.');
    const ab = rel('precedes', a, b);
    const bc = rel('precedes', b, c);
    revise(b, 'Prefer flags only for risky rollouts.');
    const r = sb.run(['resolve', a, c]);
    assert.equal(r.env.data.result, 'needs_judgment');
    assert.equal(r.env.data.reason, 'stale_rule');
    assert.match(r.env.data.message, new RegExp(`rule (${ab}|${bc}) was recorded before ${b} changed meaning`));
    assert.deepEqual(staleIssues().map((i) => i.locator).sort(), [ab, bc].sort());
  });

  it('a relation recorded for a principle that has since been merged is stale', () => {
    const a = sb.commitPrinciple('Prefer small changes.');
    const b = sb.commitPrinciple('Prefer keeping flags for rollouts.');
    const c = sb.commitPrinciple('Prefer one reviewed change.');
    const ab = rel('precedes', a, b);
    merge(a, c);
    const r = sb.run(['resolve', c, b]);
    assert.equal(r.env.data.result, 'needs_judgment');
    assert.equal(r.env.data.reason, 'stale_rule');
    assert.match(r.env.data.message, new RegExp(`rule ${ab} was recorded for ${a}, which has since been merged`));
    assert.deepEqual(staleIssues().map((i) => i.locator), [ab]);
  });

  it('a condition that implies another one wins over it; the one it implies does not', () => {
    const a = sb.commitPrinciple('Prefer blue for accents.');
    const b = sb.commitPrinciple('Prefer green for accents.');
    rel('precedes', a, b, 'when:\n  tags_all:\n    - blue\n');
    rel('precedes', b, a, 'when:\n  tags_any:\n    - blue\n    - green\n');
    const r = sb.run(['resolve', a, b, '--tags', 'Blue']);
    assert.equal(r.env.data.result, 'resolved');
    assert.equal(r.env.data.winner, a);
  });

  it('a tension limited to a project does not apply when no project is given', () => {
    const a = sb.commitPrinciple('Prefer blue for accents.');
    const b = sb.commitPrinciple('Prefer green for accents.');
    rel('tension', a, b, 'when:\n  projects:\n    - sample\n');
    assert.notEqual(sb.run(['resolve', a, b]).env.data.reason, 'tension');
    assert.equal(sb.run(['resolve', a, b, '--project', 'sample']).env.data.reason, 'tension');
  });
});

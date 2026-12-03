import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { YamlMap } from '../../src/foundation/yaml.ts';
import { PrinciplesError } from '../../src/foundation/errors.ts';
import type { Registry } from '../../src/store/registry.ts';
import { resolveConflict, type ResolveContext } from '../../src/conflicts/resolve.ts';
import { caseRecord, cleanup, FAKE_NOW, pid, principle, put, relation, testRegistry, tmpDir } from '../helpers.ts';

let root: string;
let registry: Registry;
const A = pid(1);
const B = pid(2);
const NONE: ResolveContext = { tags: [], paths: [] };

beforeEach(() => {
  process.env.PRINCIPLES_FAKE_NOW = FAKE_NOW;
  root = tmpDir();
  registry = testRegistry(root);
  addP(1);
  addP(2);
});
afterEach(() => cleanup(root));

function addP(n: number, over: YamlMap = {}): string {
  return put(registry, 'principle', principle({ id: pid(n), slug: `p${n}`, statement: `Prefer option ${n}.`, ...over }));
}
let rn = 0;
function rel(type: string, from: string, to: string, when?: YamlMap): string {
  const id = `R-${String(++rn).padStart(7, '0')}`;
  return put(registry, 'relation', relation({ id, type, from: { id: from, meaning_version: 1 }, to: { id: to, meaning_version: 1 }, ...(when === undefined ? {} : { when }) }));
}
function meta(n: number, type: string, params?: YamlMap): string {
  return addP(n, { kind: 'meta', statement: `Prefer rule ${n}.`, resolver: { type, ...(params === undefined ? {} : { params }) } });
}
const go = (ctx: ResolveContext = NONE, a = A, b = B) => resolveConflict(registry, a, b, ctx);

describe('resolve: inputs', () => {
  it('an empty store resolves nothing, whatever the strengths (no hidden defaults)', () => {
    registry.write('principle', principle({ id: pid(3), slug: 'x', strength: 'must', maturity: 'stable', applies_when: { summary: 's' } }), null);
    const r = go(NONE, pid(3), B);
    assert.equal(r.data.result, 'unresolved');
    assert.equal(r.data.reason, 'no_rule');
    assert.equal(r.data.winner, undefined);
    assert.deepEqual(r.data.via, []);
    assert.equal(r.data.message, `Conflict: ${pid(3)} vs ${B} — no recorded relation or meta-principle decides this`);
    assert.equal(r.next[0], `Ask the user with these options: ${pid(3)} this time; ${pid(3)} generally (record a relation); ${B} this time; ${B} generally; only under a condition; revise one of them`);
    assert.equal(r.next[1], 'Record the outcome with: principles case draft, and principles relation draft if they chose "generally"');
  });

  it('both must be active principles, and distinct', () => {
    addP(3, { status: 'retired', retired: { at: FAKE_NOW, reason: 'old' } });
    for (const [a, b] of [[A, pid(3)], [A, A], [A, 'T-0000001']]) {
      assert.throws(() => go(NONE, a!, b!), (e) => e instanceof PrinciplesError && (e.code === 'E_INVALID' || e.code === 'E_NOT_FOUND'), `${a} ${b}`);
    }
    assert.throws(() => go(NONE, A, pid(3)), (e) => e instanceof PrinciplesError && e.code === 'E_INVALID');
  });

  it('follows merges for the inputs, and a relation recorded for a merged principle is stale', () => {
    addP(3, { status: 'merged', successor: { id: A, kind: 'merged_into' } });
    const r1 = rel('precedes', pid(3), B);
    const r = go(NONE, pid(3), B);
    assert.equal(r.data.result, 'needs_judgment');
    assert.equal(r.data.reason, 'stale_rule');
    assert.equal(r.data.message, `Conflict: ${A} vs ${B} — rule ${r1} was recorded for ${pid(3)}, which has since been merged; ask whether it still applies`);
  });
});

describe('resolve: tension', () => {
  it('needs judgment and lists up to 3 precedents, newest first', () => {
    rel('tension', A, B);
    rel('precedes', A, B);
    for (let i = 1; i <= 4; i++) {
      put(registry, 'case', caseRecord({ id: `C-000000${i}`, at: `2026-11-0${i}T10:00:00Z`, situation: `Case ${i}`, decision: `Decision ${i}`, principles: [{ id: A, meaning_version: 1, role: 'conflicting' }, { id: B, meaning_version: 1, role: 'conflicting' }] }));
    }
    put(registry, 'case', caseRecord({ id: 'C-0000009', at: '2026-11-09T10:00:00Z' }));
    const r = go();
    assert.equal(r.data.result, 'needs_judgment');
    assert.equal(r.data.reason, 'tension');
    assert.deepEqual(r.data.precedents.map((p) => p.id), ['C-0000004', 'C-0000003', 'C-0000002']);
    assert.deepEqual(r.data.precedents[0], { id: 'C-0000004', situation: 'Case 4', decision: 'Decision 4', outcome: 'confirmed' });
    assert.equal(r.data.message, `Conflict: ${A} vs ${B} — you decide these case by case (tension); earlier cases are listed`);
    assert.equal(r.next.length, 2);
  });
});

describe('resolve: precedes edges', () => {
  it('one direction resolves, and says which edge decided', () => {
    const r1 = rel('precedes', B, A);
    const r = go();
    assert.deepEqual([r.data.result, r.data.winner, r.data.loser, r.data.via, r.data.derived], ['resolved', B, A, [r1], false]);
    assert.equal(r.data.message, `Resolved: ${B} over ${A} (via ${r1})`);
    assert.deepEqual(r.next, ['Paste data.message to the user verbatim']);
  });

  it('a condition that holds applies; one that fails is ignored', () => {
    const r1 = rel('precedes', A, B, { tags_any: ['api'], tags_all: ['x', 'y'], projects: ['web'] });
    assert.equal(go({ tags: ['api', 'x', 'y'], paths: [], project: 'web' }).data.winner, A);
    assert.deepEqual(go({ tags: ['api', 'x', 'y'], paths: [], project: 'web' }).data.via, [r1]);
    for (const ctx of [NONE, { tags: ['api', 'x'], paths: [], project: 'web' }, { tags: ['api', 'x', 'y'], paths: [] }, { tags: ['x', 'y'], paths: [], project: 'web' }]) {
      assert.equal(go(ctx).data.reason, 'no_rule');
    }
  });

  it('a note cannot be evaluated: the result carries it as judgment', () => {
    const r1 = rel('precedes', A, B, { tags_any: ['api'], note: 'when the change is user-visible' });
    const r = go({ tags: ['api'], paths: [] });
    assert.deepEqual([r.data.result, r.data.winner, r.data.via, r.data.judgment], ['resolved', A, [r1], ['when the change is user-visible']]);
    assert.match(r.next[0]!, /when the change is user-visible/);
    assert.equal(go(NONE).data.reason, 'no_rule');
  });

  it('both directions: the more specific condition wins', () => {
    rel('precedes', A, B, { tags_any: ['x'] });
    const narrow = rel('precedes', B, A, { tags_any: ['x'], tags_all: ['y'] });
    const r = go({ tags: ['x', 'y'], paths: [] });
    assert.deepEqual([r.data.result, r.data.winner, r.data.via], ['resolved', B, [narrow]]);
    assert.equal(go({ tags: ['x'], paths: [] }).data.winner, A);
  });

  it('a note counts as one more condition', () => {
    rel('precedes', A, B, { tags_any: ['x'] });
    const noted = rel('precedes', B, A, { tags_any: ['x'], note: 'if it is risky' });
    const r = go({ tags: ['x'], paths: [] });
    assert.deepEqual([r.data.winner, r.data.via, r.data.judgment], [B, [noted], ['if it is risky']]);
  });

  it('a tags_any subset is narrower, so the edge with the smaller set wins', () => {
    rel('precedes', A, B, { tags_any: ['refactoring', 'deploy', 'release'] });
    const narrow = rel('precedes', B, A, { tags_any: ['refactoring'] });
    const r = go({ tags: ['refactoring'], paths: [] });
    assert.deepEqual([r.data.result, r.data.winner, r.data.via], ['resolved', B, [narrow]]);
  });

  it('an edge narrower on one key and looser on another is an edge_conflict', () => {
    rel('precedes', A, B, { tags_any: ['x'] });
    rel('precedes', B, A, { tags_any: ['x', 'y'], projects: ['web'] });
    const r = go({ tags: ['x', 'y'], paths: [], project: 'web' });
    assert.deepEqual([r.data.result, r.data.reason], ['unresolved', 'edge_conflict']);
  });

  it('both directions, equally specific: unresolved with edge_conflict', () => {
    rel('precedes', A, B);
    rel('precedes', B, A);
    const r = go();
    assert.deepEqual([r.data.result, r.data.reason], ['unresolved', 'edge_conflict']);
    assert.equal(r.data.message, `Conflict: ${A} vs ${B} — recorded relations point both ways`);
  });

  it('retired relations are ignored', () => {
    put(registry, 'relation', relation({ id: 'R-0000099', status: 'retired', from: { id: A, meaning_version: 1 }, to: { id: B, meaning_version: 1 } }));
    assert.equal(go().data.reason, 'no_rule');
  });
});

describe('resolve: chains', () => {
  it('a chain of up to three precedes edges decides, marked derived', () => {
    addP(3);
    addP(4);
    const e1 = rel('precedes', A, pid(3));
    const e2 = rel('precedes', pid(3), pid(4));
    const e3 = rel('precedes', pid(4), B);
    const r = go();
    assert.deepEqual([r.data.result, r.data.winner, r.data.derived, r.data.via], ['resolved', A, true, [e1, e2, e3]]);
    assert.equal(r.data.message, `Resolved: ${A} over ${B} (via ${e1}, ${e2}, ${e3})`);
    assert.equal(go(NONE, B, A).data.winner, A);
  });

  it('four edges are too deep', () => {
    addP(3);
    addP(4);
    addP(5);
    rel('precedes', A, pid(3));
    rel('precedes', pid(3), pid(4));
    rel('precedes', pid(4), pid(5));
    rel('precedes', pid(5), B);
    assert.equal(go().data.reason, 'no_rule');
  });

  it('chains in both directions conflict', () => {
    addP(3);
    rel('precedes', A, pid(3));
    rel('precedes', pid(3), B);
    rel('precedes', B, pid(3), { tags_any: [] });
    rel('precedes', pid(3), A);
    assert.equal(go().data.reason, 'edge_conflict');
  });

  it('only unconditional or satisfied edges chain; a note does not', () => {
    addP(3);
    rel('precedes', A, pid(3));
    rel('precedes', pid(3), B, { note: 'sometimes' });
    assert.equal(go().data.reason, 'no_rule');
    rel('precedes', pid(3), B, { tags_any: ['x'] });
    assert.equal(go().data.reason, 'no_rule');
    assert.equal(go({ tags: ['x'], paths: [] }).data.winner, A);
  });

  it('a direct edge beats a chain', () => {
    addP(3);
    rel('precedes', A, pid(3));
    rel('precedes', pid(3), B);
    const direct = rel('precedes', B, A);
    const r = go();
    assert.deepEqual([r.data.winner, r.data.via, r.data.derived], [B, [direct], false]);
  });
});

describe('resolve: meta-principles', () => {
  it('strength: must over should over prefer; equal abstains', () => {
    const m = meta(10, 'strength');
    registry.write('principle', registry.get(A).entity, 1);
    let r = go();
    assert.equal(r.data.reason, 'no_rule');
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', strength: 'must', applies_when: { summary: 's' } }));
    put(registry, 'principle', principle({ id: pid(4), slug: 'y', strength: 'prefer', applies_when: { summary: 's' } }));
    r = go(NONE, pid(4), pid(3));
    assert.deepEqual([r.data.result, r.data.winner, r.data.via, r.data.derived], ['resolved', pid(3), [m], false]);
    assert.equal(r.data.message, `Resolved: ${pid(3)} over ${pid(4)} (via ${m})`);
  });

  it('strength with when_both only votes when both have that strength', () => {
    meta(10, 'strength', { when_both: 'must' });
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', strength: 'must', applies_when: { summary: 's' } }));
    put(registry, 'principle', principle({ id: pid(4), slug: 'y', strength: 'prefer', applies_when: { summary: 's' } }));
    assert.equal(go(NONE, pid(3), pid(4)).data.reason, 'no_rule');
  });

  it('specificity: a refines chain makes the specific one win', () => {
    const m = meta(10, 'specificity');
    assert.equal(go().data.reason, 'no_rule');
    addP(3);
    rel('refines', A, pid(3));
    rel('refines', pid(3), B);
    const r = go();
    assert.deepEqual([r.data.winner, r.data.via], [A, [m]]);
    assert.equal(go(NONE, B, A).data.winner, A);
  });

  it('refines edges do nothing without a meta-principle that uses them', () => {
    rel('refines', A, B);
    assert.equal(go().data.reason, 'no_rule');
  });

  it('maturity: stable over tested over workshop', () => {
    meta(10, 'maturity');
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', maturity: 'tested', applies_when: { summary: 's' } }));
    assert.equal(go(NONE, A, pid(3)).data.winner, pid(3));
    assert.equal(go().data.reason, 'no_rule');
  });

  it('recency: the more recently updated wins', () => {
    meta(10, 'recency');
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', updated_at: '2026-12-01T00:00:00Z', applies_when: { summary: 's' } }));
    assert.equal(go(NONE, A, pid(3)).data.winner, pid(3));
    assert.equal(go().data.reason, 'no_rule');
  });

  it('scope_order abstains for the same level', () => {
    meta(10, 'scope_order', { order: ['project', 'user', 'org'] });
    assert.equal(go().data.reason, 'no_rule');
  });

  it('ask: always asks, optionally only when both have a strength', () => {
    const m = meta(10, 'ask');
    const r = go();
    assert.deepEqual([r.data.result, r.data.reason, r.data.asked_by], ['unresolved', 'asked_by', m]);
    assert.equal(r.data.message, `Conflict: ${A} vs ${B} — meta-principle ${m} asks you to decide`);
    registry.write('principle', { ...registry.get(m).entity, resolver: { type: 'ask', params: { when_both: 'must' } } }, registry.get(m).version);
    assert.equal(go().data.reason, 'no_rule');
    registry.write('principle', principle({ id: pid(3), slug: 'x', strength: 'must', applies_when: { summary: 's' } }), null);
    registry.write('principle', principle({ id: pid(4), slug: 'y', strength: 'must', applies_when: { summary: 's' } }), null);
    assert.equal(go(NONE, pid(3), pid(4)).data.reason, 'asked_by');
  });

  it('metas in the same tier that disagree leave it to the user', () => {
    meta(10, 'strength');
    meta(11, 'maturity');
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', strength: 'must', maturity: 'workshop', applies_when: { summary: 's' } }));
    put(registry, 'principle', principle({ id: pid(4), slug: 'y', strength: 'prefer', maturity: 'stable', applies_when: { summary: 's' } }));
    const r = go(NONE, pid(3), pid(4));
    assert.deepEqual([r.data.result, r.data.reason], ['unresolved', 'meta_disagreement']);
    assert.equal(r.data.message, `Conflict: ${pid(3)} vs ${pid(4)} — meta-principles disagree`);
  });

  it('metas that agree resolve together, listing every meta that voted', () => {
    const m1 = meta(10, 'strength');
    const m2 = meta(11, 'maturity');
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', strength: 'must', maturity: 'stable', applies_when: { summary: 's' } }));
    const r = go(NONE, pid(3), A);
    assert.deepEqual([r.data.winner, r.data.via], [pid(3), [m1, m2]]);
  });

  it('a precedes edge between metas orders them into tiers', () => {
    const strong = meta(10, 'strength');
    const asker = meta(11, 'ask');
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', strength: 'must', applies_when: { summary: 's' } }));
    assert.equal(go(NONE, pid(3), A).data.reason, 'asked_by');
    const order = rel('precedes', strong, asker);
    const r = go(NONE, pid(3), A);
    assert.deepEqual([r.data.winner, r.data.via], [pid(3), [strong]]);
    assert.equal(go().data.reason, 'asked_by');
    assert.ok(order);
  });

  it('metas in a cycle share the last tier', () => {
    const strong = meta(10, 'strength');
    const asker = meta(11, 'ask');
    const first = meta(12, 'maturity');
    rel('precedes', strong, asker);
    rel('precedes', asker, strong);
    put(registry, 'principle', principle({ id: pid(3), slug: 'x', maturity: 'stable', applies_when: { summary: 's' } }));
    assert.equal(go(NONE, pid(3), A).data.winner, pid(3));
    assert.deepEqual(go(NONE, pid(3), A).data.via, [first]);
    assert.equal(go().data.asked_by, asker);
  });

  it('ordinary principles with no resolver never vote, and edges beat metas', () => {
    addP(10, { statement: 'Prefer rule ten.' });
    assert.equal(go().data.reason, 'no_rule');
    meta(11, 'ask');
    const r1 = rel('precedes', A, B);
    assert.deepEqual([go().data.winner, go().data.via], [A, [r1]]);
  });
});

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

describe('merges keep successor chains at one hop (section 5)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('six sequential merges leave every tombstone pointing straight at the live principle', () => {
    const ids = 'ABCDEFG'.split('').map((letter) => sb.commitPrinciple(`Prefer small change ${letter} to stay reviewable.`));
    let lastCard = '';
    let lastAlso: string[] = [];
    for (let i = 0; i < 6; i++) {
      const d = sb.run(['principle', 'merge', ids[i]!, '--into', ids[i + 1]!, '--expected-version', '1']);
      assert.equal(d.env.ok, true);
      lastCard = d.env.data.card as string;
      lastAlso = d.env.data.also_points as string[];
      assert.equal(sb.run(['commit', d.env.data.token as string, '--approved']).env.ok, true);
    }
    assert.equal(lastAlso.length, 5);
    assert.match(lastCard, new RegExp(`Also points ${lastAlso.join(', ')} at ${ids[6]}, since they were merged into ${ids[5]}`));

    assert.equal(sb.run(['list']).env.ok, true);
    for (const id of ids.slice(0, 6)) {
      const shown = sb.run(['show', id]);
      assert.equal(shown.env.ok, true);
      assert.equal(shown.env.data.record.id, ids[6]);
      assert.equal(shown.env.data.forwarded_from.length, 1);
    }
    const first = sb.run(['show', ids[0]!]);
    assert.deepEqual(first.env.data.forwarded_from, [ids[0]]);
  });

  it('a merge drafted into a principle that is merged before its commit is E_INVALID', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((letter) => sb.commitPrinciple(`Prefer small change ${letter} to stay reviewable.`));
    const stale = sb.run(['principle', 'merge', a!, '--into', b!, '--expected-version', '1']).env.data.token as string;
    const later = sb.run(['principle', 'merge', b!, '--into', c!, '--expected-version', '1']).env.data.token as string;
    assert.equal(sb.run(['commit', later, '--approved']).env.ok, true);
    const c2 = sb.run(['commit', stale, '--approved']);
    assert.equal(c2.env.ok, false);
    assert.equal(c2.env.errors[0]!.code, 'E_INVALID');
  });

  it('a merge whose records gained a new merged-in record since it was drafted is E_VERSION_CONFLICT, and moves nothing', () => {
    const [x, t, y] = ['X', 'T', 'Y'].map((letter) => sb.commitPrinciple(`Prefer small change ${letter} to stay reviewable.`));
    const drafted = sb.run(['principle', 'merge', x!, '--into', t!, '--expected-version', '1']).env.data.token as string;
    const later = sb.run(['principle', 'merge', y!, '--into', x!, '--expected-version', '1']).env.data.token as string;
    assert.equal(sb.run(['commit', later, '--approved']).env.ok, true);
    const c = sb.run(['commit', drafted, '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.equal(c.env.errors[0]!.hint, 'Draft the merge again so its card shows every record it moves');
    const shownY = sb.run(['show', y!]);
    assert.equal(shownY.env.data.record.id, x);
    assert.deepEqual(shownY.env.data.forwarded_from, [y]);
  });
});

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

function markPending(sb: Sandbox, token: string, id: string): void {
  const file = join(sb.state, 'drafts', `${token}.json`);
  const draft = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, `${JSON.stringify({ ...draft, pending: { id, at: '2026-11-29T12:00:00Z' } }, null, 2)}\n`);
}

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

describe('an unfinished commit reserves the records it touches', () => {
  let sb: Sandbox;
  let x: string;
  let t: string;
  let u: string;
  const draftMerge = (from: string, into: string): string =>
    sb.run(['principle', 'merge', from, '--into', into, '--expected-version', '1']).env.data.token as string;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
    const [s, v, xs, ts, us] = ['S', 'V', 'X', 'T', 'U'].map((letter) => sb.commitPrinciple(`Prefer small change ${letter} to stay reviewable.`));
    x = xs!;
    t = ts!;
    u = us!;
    for (const from of [s!, v!]) assert.equal(sb.run(['commit', draftMerge(from, x), '--approved']).env.ok, true);
  });
  afterEach(() => sb.cleanup());

  it('a crashed merge into T blocks a later commit of a merge into U that touches the same record', () => {
    const pending = draftMerge(x, t);
    markPending(sb, pending, x);
    const later = draftMerge(x, u);
    const c = sb.run(['commit', later, '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.equal(c.env.errors[0]!.message, `Draft ${pending} has an unfinished commit that touches ${x}`);
    assert.equal(c.env.errors[0]!.hint, `Finish it first: principles commit ${pending} --approved. If it can no longer finish, run: principles draft discard ${pending} --abandon`);
  });

  it('a crashed merge into T blocks a retire of T', () => {
    markPending(sb, draftMerge(x, t), x);
    const retire = sb.run(['principle', 'retire', t, '--expected-version', '1', '--reason', 'no longer used']).env.data.token as string;
    const c = sb.run(['commit', retire, '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
  });

  it('a crashed merge is refused by draft discard until it is given up with --abandon', () => {
    const pending = draftMerge(x, t);
    markPending(sb, pending, x);
    const refused = sb.run(['draft', 'discard', pending]);
    assert.equal(refused.status, 4);
    assert.equal(refused.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.equal(refused.env.errors[0]!.message, `Draft ${pending} has an unfinished commit`);
    assert.equal(refused.env.errors[0]!.hint, `Retry it: principles commit ${pending} --approved. To give it up, run: principles draft discard ${pending} --abandon (records it already moved stay moved)`);
    assert.equal(sb.run(['draft', 'discard', pending, '--abandon']).env.data.discarded, pending);
  });
});

describe('a merge draft card shows what the commit will move', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('the card names the successor, and draft show repeats the also-points line', () => {
    const [s, v, x, t] = ['S', 'V', 'X', 'T'].map((letter) => sb.commitPrinciple(`Prefer small change ${letter} to stay reviewable.`));
    for (const from of [s!, v!]) {
      assert.equal(sb.run(['commit', sb.run(['principle', 'merge', from, '--into', x!, '--expected-version', '1']).env.data.token as string, '--approved']).env.ok, true);
    }
    const merge = sb.run(['principle', 'merge', x!, '--into', t!, '--expected-version', '1']);
    assert.equal(merge.env.ok, true);
    assert.match(merge.env.data.card, new RegExp(`Merged into: ${t}`));
    const alsoLine = (merge.env.data.card as string).split('\n').find((line) => line.startsWith('Also points'));
    assert.equal(alsoLine, `Also points ${[s!, v!].sort().join(', ')} at ${t}, since they were merged into ${x}`);
    const shown = sb.run(['draft', 'show', merge.env.data.token as string]);
    assert.equal(shown.env.ok, true);
    assert.ok((shown.env.data.card as string).split('\n').includes(alsoLine!));
  });
});

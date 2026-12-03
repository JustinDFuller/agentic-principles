import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

const BODY = (statement: string) =>
  `statement: ${statement}\nrationale: Because flags left in place become untested permanent branches.\napplies_when:\n  summary: removing old behavior\n`;

function storeIdOf(sb: Sandbox): string {
  const m = /^store_id: (\S+)$/m.exec(readFileSync(join(sb.store, 'SOURCE.yaml'), 'utf8'));
  assert.ok(m);
  return m[1]!;
}

describe('the commit lock (A2)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('six concurrent approved revises from one base: exactly one succeeds and the file holds its statement', async () => {
    const id = sb.commitPrinciple('Prefer small changes.');
    const drafts = [1, 2, 3, 4, 5, 6].map((k) => ({
      k,
      token: sb.run(['principle', 'revise', id, '--expected-version', '1'], `statement: Prefer small change, take ${k}.\n`).env.data.token as string,
    }));
    const results = await sb.runMany(drafts.map(({ token }) => ({ args: ['commit', token, '--approved'] })));
    const winners = results.filter((r) => r.env.ok);
    assert.equal(winners.length, 1);
    for (const r of results.filter((x) => !x.env.ok)) assert.equal(r.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    const winnerIndex = results.indexOf(winners[0]!);
    const winnerK = drafts[winnerIndex]!.k;
    assert.ok(readFileSync(sb.principleFile(id), 'utf8').includes(`take ${winnerK}.`));
    assert.equal(existsSync(join(sb.state, 'locks', `${storeIdOf(sb)}.lock`)), false);
  });

  it('four concurrent commits of one create token: one record, every success names the same id', async () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const results = await sb.runMany([0, 1, 2, 3].map(() => ({ args: ['commit', token, '--approved'] })));
    assert.ok(results.every((r) => r.env.ok));
    const ids = new Set(results.map((r) => r.env.data.id));
    assert.equal(ids.size, 1);
    assert.equal(results.filter((r) => r.env.data.already_committed === true).length, 3);
    assert.equal(sb.filesIn('principles').length, 1);
  });

  it('a lock left by a process that is gone is removed and the commit goes ahead', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const dir = join(sb.state, 'locks');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${storeIdOf(sb)}.lock`), '999999');
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
    assert.equal(existsSync(join(dir, `${storeIdOf(sb)}.lock`)), false);
  });

  it('a lock held by a live process makes commit wait and then fail with E_LOCKED (exit 4)', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const dir = join(sb.state, 'locks');
    mkdirSync(dir, { recursive: true });
    const lock = join(dir, `${storeIdOf(sb)}.lock`);
    writeFileSync(lock, String(process.pid));
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_LOCKED');
    assert.equal(c.env.errors[0]!.message, `Another principles command is changing the store (pid ${process.pid})`);
    assert.equal(sb.filesIn('principles').length, 0);
    assert.equal(existsSync(lock), true);
  });
});

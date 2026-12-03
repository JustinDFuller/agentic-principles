import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

describe('a ledger entry that is not a regular .jsonl file (section 6)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a directory named like a ledger file is LEDGER_DAMAGED: list refuses, doctor and status report it without crashing', () => {
    sb.commitPrinciple();
    mkdirSync(join(sb.store, 'ledger', '2026-12.jsonl'));

    const list = sb.run(['list']);
    assert.equal(list.env.errors[0]!.code, 'E_STORE_INVARIANT');

    const doctor = sb.run(['doctor']);
    assert.equal(doctor.status, 0);
    const issue = doctor.env.data.issues.find((i: { code: string }) => i.code === 'LEDGER_DAMAGED');
    assert.ok(issue);
    assert.equal(issue.locator, 'ledger/2026-12.jsonl');
    assert.match(issue.message, /ledger\/2026-12\.jsonl is not a regular \.jsonl file/);

    const status = sb.run(['status']);
    assert.equal(status.status, 0);
    assert.equal(status.env.ok, true);
    assert.equal(status.env.data.store_ok, false);
  });
});

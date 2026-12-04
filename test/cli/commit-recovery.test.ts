import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

const BODY = (statement: string) =>
  `statement: ${statement}\nrationale: Because flags left in place become untested permanent branches.\napplies_when:\n  summary: removing old behavior\n`;

function draftPath(sb: Sandbox, token: string): string {
  return join(sb.state, 'drafts', `${token}.json`);
}

function readDraft(sb: Sandbox, token: string): Record<string, any> {
  return JSON.parse(readFileSync(draftPath(sb, token), 'utf8')) as Record<string, any>;
}

function writeDraft(sb: Sandbox, token: string, draft: Record<string, unknown>): void {
  writeFileSync(draftPath(sb, token), `${JSON.stringify(draft, null, 2)}\n`);
}

describe('a commit writes ahead, so a crash can be retried (section 3)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a crash after the record write: the retry returns the same id and there is still one record', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const first = sb.run(['commit', token, '--approved']);
    assert.equal(first.env.ok, true);
    const { committed, ...rest } = readDraft(sb, token) as { committed: { id: string; at: string }; [k: string]: unknown };
    writeDraft(sb, token, { ...rest, pending: { id: committed.id, at: committed.at } });

    const retry = sb.run(['commit', token, '--approved']);
    assert.equal(retry.env.ok, true);
    assert.equal(retry.env.data.id, committed.id);
    assert.equal(sb.filesIn('principles').length, 1);
    assert.equal(readDraft(sb, token).pending, undefined);
    assert.equal(readDraft(sb, token).committed.id, committed.id);
  });

  it('a crash before the record write: the retry writes the record under the id the draft reserved', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    writeDraft(sb, token, { ...readDraft(sb, token), pending: { id: 'P-2222222', at: '2026-11-29T12:00:00Z' } });
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
    assert.equal(c.env.data.id, 'P-2222222');
    assert.equal(sb.filesIn('principles').length, 1);
    assert.match(readFileSync(sb.principleFile('P-2222222'), 'utf8'), /created_at: "2026-11-29T12:00:00Z"/);
  });

  it('a revise that landed before the crash is recognised by its draft token and is not applied twice', () => {
    const id = sb.commitPrinciple('Prefer small changes.');
    const token = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small change, take one.\n').env.data.token as string;
    const first = sb.run(['commit', token, '--approved']);
    assert.equal(first.env.data.version, 2);
    const { committed, ...rest } = readDraft(sb, token) as { committed: { at: string }; [k: string]: unknown };
    writeDraft(sb, token, { ...rest, pending: { id, at: '2000-01-01T00:00:00Z' } });

    const retry = sb.run(['commit', token, '--approved']);
    assert.equal(retry.env.ok, true);
    assert.equal(retry.env.data.version, 2);
    assert.equal(sb.run(['show', id]).env.data.version, 2);
  });

  it('a retire and a merge that landed before the crash are recognised and not repeated', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((letter) => sb.commitPrinciple(`Prefer small change ${letter} to stay reviewable.`));
    const retire = sb.run(['principle', 'retire', a!, '--expected-version', '1', '--reason', 'no longer used']).env.data.token as string;
    assert.equal(sb.run(['commit', retire, '--approved']).env.ok, true);
    const retired = readDraft(sb, retire) as { committed: { at: string }; [k: string]: unknown };
    const { committed: _r, ...retireRest } = retired;
    writeDraft(sb, retire, { ...retireRest, pending: { id: a, at: retired.committed.at } });
    const retireRetry = sb.run(['commit', retire, '--approved']);
    assert.equal(retireRetry.env.ok, true);
    assert.equal(sb.run(['show', a!]).env.data.version, 2);

    const merge = sb.run(['principle', 'merge', b!, '--into', c!, '--expected-version', '1']).env.data.token as string;
    assert.equal(sb.run(['commit', merge, '--approved']).env.ok, true);
    const merged = readDraft(sb, merge) as { committed: { at: string }; [k: string]: unknown };
    const { committed: _m, ...mergeRest } = merged;
    writeDraft(sb, merge, { ...mergeRest, pending: { id: b, at: merged.committed.at } });
    const mergeRetry = sb.run(['commit', merge, '--approved']);
    assert.equal(mergeRetry.env.ok, true);
    assert.equal(mergeRetry.env.data.version, 2);
    assert.equal(sb.filesIn('principles').length, 3);
  });

  it('a draft with a pending write does not expire, so its retry still commits', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    writeDraft(sb, token, { ...readDraft(sb, token), expires_at: '2000-01-01T00:00:00Z', pending: { id: 'P-2222223', at: '2026-11-29T12:00:00Z' } });
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
    assert.equal(c.env.data.id, 'P-2222223');
  });

  it('a draft without a pending write that has expired is still refused', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    writeDraft(sb, token, { ...readDraft(sb, token), expires_at: '2000-01-01T00:00:00Z' });
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, false);
    assert.equal(c.env.errors[0]!.code, 'E_NOT_FOUND');
  });

  it('a commit refused with a version conflict clears its pending write, so the draft can still expire', () => {
    const id = sb.commitPrinciple('Prefer small changes.');
    const stale = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small change, take one.\n').env.data.token as string;
    const winner = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small change, take two.\n').env.data.token as string;
    assert.equal(sb.run(['commit', winner, '--approved']).env.ok, true);
    const c = sb.run(['commit', stale, '--approved']);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    const draft = readDraft(sb, stale);
    assert.equal(draft.pending, undefined);
    assert.equal(draft.committed, undefined);
  });

  it('a revise that crashed after its write-ahead step, with no record write, is applied rather than treated as landed', () => {
    const id = sb.commitPrinciple('Prefer small changes.');
    const token = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small change, take one.\n').env.data.token as string;
    writeDraft(sb, token, { ...readDraft(sb, token), pending: { id, at: '2026-11-29T12:00:00Z' } });

    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
    assert.equal(c.env.data.version, 2);
    assert.equal(sb.run(['show', id]).env.data.record.statement, 'Prefer small change, take one.');
  });

  it('a revise left pending by a crash does not mistake a later revise of the same version for its own write', () => {
    const id = sb.commitPrinciple('Prefer small changes.');
    const first = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small change, take one.\n').env.data.token as string;
    const second = sb.run(['principle', 'revise', id, '--expected-version', '1'], 'statement: Prefer small change, take two.\n').env.data.token as string;
    writeDraft(sb, first, { ...readDraft(sb, first), pending: { id, at: '2026-11-29T12:00:00Z' } });
    const blocked = sb.run(['commit', second, '--approved']);
    assert.equal(blocked.status, 4);
    assert.equal(blocked.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.equal(sb.run(['commit', first, '--approved']).env.ok, true);

    const c = sb.run(['commit', second, '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.equal(sb.run(['show', id]).env.data.record.statement, 'Prefer small change, take one.');
  });

  it('a damaged pending field is E_STATE_DAMAGED, naming the draft file', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    writeDraft(sb, token, { ...readDraft(sb, token), pending: 'P-2222224' });
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.errors[0]!.code, 'E_STATE_DAMAGED');
    assert.match(c.env.errors[0]!.message, new RegExp(`${token}\\.json is damaged`));
  });
});

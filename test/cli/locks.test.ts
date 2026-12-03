import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox, lockContent, writeLock } from './harness.ts';

const BODY = (statement: string) =>
  `statement: ${statement}\nrationale: Because flags left in place become untested permanent branches.\napplies_when:\n  summary: removing old behavior\n`;
const ELEVEN_MINUTES = 11 * 60 * 1000;
const OTHER_HOST = 'other-host.example';

function deadPid(): number {
  return spawnSync(process.execPath, ['-e', '']).pid!;
}

function systemMessage(stdout: string): string {
  return (JSON.parse(stdout) as { systemMessage?: string }).systemMessage ?? '';
}

describe('the store lock is a file in the store root', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a dangling symlink at the lock path is E_STORE_INVARIANT straight away, not a hang', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    symlinkSync('/nonexistent/principles-lock-target', sb.storeLock);
    const started = Date.now();
    const c = sb.run(['commit', token, '--approved']);
    assert.ok(Date.now() - started < 4000);
    assert.equal(c.status, 2);
    assert.equal(c.env.errors[0]!.code, 'E_STORE_INVARIANT');
    assert.equal(sb.filesIn('principles').length, 0);
  });

  it('an empty lock file is stale: the commit succeeds and the file is removed', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    writeFileSync(sb.storeLock, '');
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
    assert.equal(existsSync(sb.storeLock), false);
  });

  it('a lock held by a live pid on another host for less than 10 minutes is live: a hook stops at 1 second with E_LOCKED', () => {
    const id = sb.commitPrinciple();
    sb.setMaturity(id, 'stable');
    writeLock(sb.storeLock, lockContent(OTHER_HOST, 4242));
    const started = Date.now();
    const h = sb.hook('stop', { session_id: 'sess-other-host', stop_hook_active: false, last_assistant_message: `Applying ${id}: keep it small.` });
    assert.ok(Date.now() - started < 4000);
    assert.equal(h.status, 0);
    assert.match(systemMessage(h.stdout), /Another principles command is changing the store \(pid 4242 on other-host\.example\)/);
    assert.equal(existsSync(sb.storeLock), true);
  });

  it('a lock from another host older than 10 minutes is stale and is broken', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    writeLock(sb.storeLock, lockContent(OTHER_HOST, 4242), ELEVEN_MINUTES);
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
    assert.equal(existsSync(sb.storeLock), false);
  });

  it('a lock whose pid is alive on this host but is older than 10 minutes is stale and is broken', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    writeLock(sb.storeLock, lockContent(hostname(), process.pid), ELEVEN_MINUTES);
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
  });

  it('a dead store lock with a dead break lock is broken, so commit and doctor --fix both succeed', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const pid = deadPid();
    writeLock(sb.storeLock, lockContent(hostname(), pid));
    writeLock(`${sb.storeLock}.break`, lockContent(hostname(), deadPid()));
    const c = sb.run(['commit', token, '--approved']);
    assert.equal(c.env.ok, true);
    assert.equal(existsSync(sb.storeLock), false);
    writeLock(sb.storeLock, lockContent(hostname(), deadPid()));
    writeLock(`${sb.storeLock}.break`, lockContent(hostname(), deadPid()));
    const d = sb.run(['doctor', '--fix']);
    assert.equal(d.env.ok, true);
    assert.equal(existsSync(sb.storeLock), false);
  });

  it('a session-end commit policy needs the store lock and stops with E_LOCKED through the hook', () => {
    sb.run(['settings', 'set', 'checkpoint.unreviewed_at_session_end', 'commit', '--approved']);
    sb.hook('session-start', { session_id: 'sess-end', source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '1' });
    const id = sb.commitPrinciple();
    sb.hook('stop', { session_id: 'sess-end', stop_hook_active: false, last_assistant_message: `Applying ${id}: keep it small.` }, { CLAUDE_CODE_SESSION_ATTENDED: '1' });
    writeLock(sb.storeLock, lockContent(OTHER_HOST, 4242));
    const h = sb.hook('session-end', { session_id: 'sess-end' });
    assert.match(systemMessage(h.stdout), /changing the store/);
    assert.equal(sb.ledger().length, 0);
  });

  it('settings set waits for the config lock and fails with E_LOCKED (exit 4)', () => {
    writeLock(sb.configLock, lockContent(OTHER_HOST, 4242));
    const c = sb.run(['settings', 'set', 'ask.policy', 'batch', '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_LOCKED');
    assert.match(c.env.errors[0]!.message, /changing the settings/);
  });

  it('checkpoint commit waits for the store lock and fails with E_LOCKED (exit 4)', () => {
    writeLock(sb.storeLock, lockContent(OTHER_HOST, 4242));
    const c = sb.run(['checkpoint', 'commit', '--session', 'S-0000001', '--checkpoint', 'x', '--approved']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_LOCKED');
  });

  it('doctor --fix takes the store lock before it edits anything', () => {
    writeFileSync(join(sb.store, '.gitignore'), 'node_modules/\n');
    writeLock(sb.storeLock, lockContent(OTHER_HOST, 4242));
    const c = sb.run(['doctor', '--fix']);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_LOCKED');
    assert.equal(readFileSync(join(sb.store, '.gitignore'), 'utf8'), 'node_modules/\n');
  });

  it('a held session state lock stops the session-start hook at 1 second with a systemMessage', () => {
    writeLock(sb.stateLock, lockContent(OTHER_HOST, 4242));
    const h = sb.hook('session-start', { session_id: 'sess-state', source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '1' });
    assert.match(systemMessage(h.stdout), /Another principles command is changing the session state \(pid 4242 on other-host\.example\)/);
  });

  it('init writes a .gitignore that ignores the lock files, and doctor is quiet about it', () => {
    assert.equal(readFileSync(join(sb.store, '.gitignore'), 'utf8'), '.principles.lock*\n');
    const d = sb.run(['doctor']);
    assert.equal(d.env.data.issues.some((i: { code: string }) => i.code === 'LOCK_NOT_IGNORED'), false);
  });

  it('a store .gitignore without the lock pattern is LOCK_NOT_IGNORED, and doctor --fix appends it', () => {
    writeFileSync(join(sb.store, '.gitignore'), 'node_modules/');
    const before = sb.run(['doctor']);
    const issue = before.env.data.issues.find((i: { code: string }) => i.code === 'LOCK_NOT_IGNORED');
    assert.equal(issue.severity, 'warning');
    assert.equal(issue.fixable, true);
    const fixed = sb.run(['doctor', '--fix']);
    assert.ok(fixed.env.data.fixed.some((f: { code: string }) => f.code === 'LOCK_NOT_IGNORED'));
    assert.equal(readFileSync(join(sb.store, '.gitignore'), 'utf8'), 'node_modules/\n.principles.lock*\n');
    const after = sb.run(['doctor']);
    assert.equal(after.env.data.issues.some((i: { code: string }) => i.code === 'LOCK_NOT_IGNORED'), false);
  });

  it('leftover lock temp and break files older than 10 minutes are LOCK_LEFTOVER, and doctor --fix removes them', () => {
    const old = join(sb.store, '.principles.lock.tmp-0123456789abcdef');
    const oldBreak = join(sb.store, '.principles.lock.break');
    const fresh = join(sb.store, '.principles.lock.tmp-fedcba9876543210');
    writeLock(old, 'x', ELEVEN_MINUTES);
    writeLock(oldBreak, 'x', ELEVEN_MINUTES);
    writeLock(fresh, 'x');
    const d = sb.run(['doctor']);
    const leftovers = d.env.data.issues.filter((i: { code: string }) => i.code === 'LOCK_LEFTOVER');
    assert.deepEqual(leftovers.map((i: { locator: string }) => i.locator).sort(), ['.principles.lock.break', '.principles.lock.tmp-0123456789abcdef']);
    assert.ok(leftovers.every((i: { fixable: boolean; severity: string }) => i.fixable && i.severity === 'warning'));
    const fixed = sb.run(['doctor', '--fix']);
    assert.equal(fixed.env.data.fixed.filter((f: { code: string }) => f.code === 'LOCK_LEFTOVER').length, 2);
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(oldBreak), false);
    assert.equal(existsSync(fresh), true);
  });
});

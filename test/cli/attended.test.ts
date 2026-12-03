import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

const BODY = (statement: string) =>
  `statement: ${statement}\nrationale: Because flags left in place become untested permanent branches.\napplies_when:\n  summary: removing old behavior\n`;

function sessionTagFrom(stdout: string): string {
  const context = (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
  const m = /S-[0-9A-HJKMNP-TV-Z]{7}/.exec(context);
  if (m === null) throw new Error('no session tag in the session start context');
  return m[0];
}

describe('unattended sessions cannot approve (section 4)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('session-start sets attended on every source: attended on startup, unattended on resume, and its draft is refused with E_NEEDS_USER', () => {
    const startup = sb.hook('session-start', { session_id: 'sess-attend', source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '1' });
    const tag = sessionTagFrom(startup.stdout);
    const attendedDraft = sb.run(['principle', 'draft', '--session', tag], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    assert.equal(sb.run(['commit', attendedDraft, '--approved']).env.ok, true);

    sb.hook('session-start', { session_id: 'sess-attend', source: 'resume' }, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    const draft = sb.run(['principle', 'draft', '--session', tag], BODY('Prefer naming things for what they do.')).env.data.token as string;
    const c = sb.run(['commit', draft, '--approved']);
    assert.equal(c.status, 5);
    assert.equal(c.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.equal(sb.filesIn('principles').length, 1);
  });

  it('a draft without a session, committed with CLAUDE_CODE_SESSION_ATTENDED=0, is refused with E_NEEDS_USER', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const c = sb.run(['commit', token, '--approved'], undefined, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    assert.equal(c.status, 5);
    assert.equal(c.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.equal(sb.filesIn('principles').length, 0);
  });

  it('a draft without a session, committed by an sdk-cli entrypoint that does not say it is attended, is refused with E_NEEDS_USER', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const c = sb.run(['commit', token, '--approved'], undefined, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
    assert.equal(c.status, 5);
    assert.equal(c.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.equal(sb.filesIn('principles').length, 0);
  });

  it('a draft without a session, committed by an sdk-cli entrypoint with CLAUDE_CODE_SESSION_ATTENDED=1, succeeds', () => {
    const token = sb.run(['principle', 'draft'], BODY('Prefer deleting dead code over hiding it.')).env.data.token as string;
    const c = sb.run(['commit', token, '--approved'], undefined, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', CLAUDE_CODE_SESSION_ATTENDED: '1' });
    assert.equal(c.env.ok, true);
    assert.equal(sb.filesIn('principles').length, 1);
  });

  it('checkpoint commit and checkpoint correct are refused for an unattended session', () => {
    sb.hook('session-start', { session_id: 'sess-cp', source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    const tag = sessionTagFrom(sb.hook('session-start', { session_id: 'sess-cp', source: 'resume' }, { CLAUDE_CODE_SESSION_ATTENDED: '0' }).stdout);
    const id = sb.commitPrinciple();
    const commit = sb.run(['checkpoint', 'commit', '--session', tag, '--checkpoint', 'x', '--approved']);
    assert.equal(commit.status, 5);
    assert.equal(commit.env.errors[0]!.code, 'E_NEEDS_USER');
    const correct = sb.run(['checkpoint', 'correct', id, '--session', tag, '--checkpoint', 'x']);
    assert.equal(correct.status, 5);
    assert.equal(correct.env.errors[0]!.code, 'E_NEEDS_USER');
  });

  it('settings set --approved is refused for an unattended session and changes nothing', () => {
    const before = sb.run(['settings', 'show']).env.data.settings['ask.policy'];
    const r = sb.run(['settings', 'set', 'ask.policy', 'batch', '--approved'], undefined, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    assert.equal(r.status, 5);
    assert.equal(r.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.deepEqual(sb.run(['settings', 'show']).env.data.settings['ask.policy'], before);
  });

  it('the session-end commit policy still records unreviewed uses for an unattended session', () => {
    sb.run(['settings', 'set', 'checkpoint.unreviewed_at_session_end', 'commit', '--approved']);
    sb.hook('session-start', { session_id: 'sess-policy', source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    const id = sb.commitPrinciple();
    sb.hook('stop', { session_id: 'sess-policy', stop_hook_active: false, last_assistant_message: `Applying ${id}: keep it small.` }, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
    assert.equal(sb.ledger().length, 0);
    sb.hook('session-end', { session_id: 'sess-policy' });
    const events = sb.ledger();
    assert.equal(events.length, 1);
    assert.equal(events[0]!.id, id);
    assert.equal(events[0]!.outcome, 'confirmed');
  });
});

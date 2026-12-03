import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { sessionTag } from '../../src/records/ids.ts';
import { readJournal, writeJournal } from '../../src/checkpoints/journal.ts';
import { loadSession } from '../../src/sessions/sessions.ts';
import { CUE_TEXT, MARKERS, REQUIREMENT_CUE } from '../../src/vocabulary/vocabulary.ts';
import { LAUNCHER, Sandbox } from '../cli/harness.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const STATEMENT = 'Prefer deleting dead code over hiding it behind flags.';
const KEYWORDS = '  keywords:\n    - dead code\n  tags:\n    - cleanup\n';

describe('claude-code hooks', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
  });
  afterEach(() => sb.cleanup());

  const hook = (event: string, input: unknown, extraEnv: Record<string, string> = {}) => {
    const r = spawnSync(process.execPath, [LAUNCHER, 'hook', event, '--harness', 'claude-code'], {
      input: typeof input === 'string' ? input : JSON.stringify(input),
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        PRINCIPLES_HOME: sb.home,
        PRINCIPLES_STATE_DIR: sb.state,
        PRINCIPLES_CACHE_DIR: sb.cache,
        PRINCIPLES_FAKE_NOW: '2026-11-29T12:00:00Z',
        CLAUDE_PLUGIN_ROOT: ROOT,
        ...extraEnv,
      },
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, get json() {
        return JSON.parse(r.stdout);
      },
    };
  };
  const SID = 'sess-1';
  const TAG = sessionTag(SID);
  const start = (source = 'startup') => hook('session-start', { session_id: SID, source });
  const ctxOf = (r: ReturnType<typeof hook>): string => r.json.hookSpecificOutput.additionalContext;
  const setup = (): string => {
    sb.init();
    return sb.commitPrinciple(STATEMENT, KEYWORDS);
  };

  describe('session-start', () => {
    it('not initialized: notice, and nothing created under home', () => {
      const r = start();
      assert.equal(r.status, 0);
      assert.equal(r.json.systemMessage, "agentic-principles isn't set up — run /principles:onboard");
      assert.match(ctxOf(r), /not set up/);
      assert.equal(existsSync(sb.home), false);
      assert.equal(start('resume').stdout, '');
    });

    it('initialized: card, index, pending, within the limit', () => {
      const id = setup();
      writeJournal(sb.paths(), 'S-0000001', [
        { type: 'applied', at: '2026-11-28T00:00:00Z', session: 'S-0000001', turn: 1, id, mv: 1, maturity: 'workshop', strength: 'should', review: 'needed', status: 'held' },
      ]);
      const r = start();
      const c = ctxOf(r);
      assert.ok(c.includes(`${ROOT}/principles`));
      assert.ok(c.includes(`Session: ${TAG}`));
      assert.ok(c.includes(`${id} `));
      assert.match(c, /Pending: 1 held checkpoint entry from earlier sessions/);
      assert.ok(c.length <= 8000);
    });

    it('compact resets injected', () => {
      setup();
      start();
      const p = hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' });
      assert.ok(p.stdout, p.stderr);
      assert.equal(loadSession(sb.paths(), TAG)!.injected.length, 1);
      start('compact');
      assert.deepEqual(loadSession(sb.paths(), TAG)!.injected, []);
    });

    it('an unattended session is recorded and makes gate halt without --headless', () => {
      setup();
      const r = hook('session-start', { session_id: SID, source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '0' });
      assert.match(ctxOf(r), /This session is unattended/);
      const g = sb.run(['gate', '--trigger', 'fork', '--session', TAG], 'What color should the banner be?');
      assert.equal(g.env.data.halt, true, g.stdout);
      assert.equal(g.env.data.unattended, true);
      const c = sb.run(['gate', '--trigger', 'correction', '--session', TAG], 'No, use tabs');
      assert.equal(c.env.data.halt, undefined, c.stdout);
      assert.equal(c.env.data.ask_at_end, true);
      assert.equal(c.env.data.unattended, true);
    });

    it('an attended session does not halt', () => {
      setup();
      const r = hook('session-start', { session_id: SID, source: 'startup' }, { CLAUDE_CODE_SESSION_ATTENDED: '1' });
      assert.ok(!ctxOf(r).includes('This session is unattended'));
      const g = sb.run(['gate', '--trigger', 'fork', '--session', TAG], 'What color should the banner be?');
      assert.notEqual(g.env.data.halt, true);
    });
  });

  describe('prompt', () => {
    it('injects a relevant principle once', () => {
      const id = setup();
      start();
      const first = hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' });
      assert.ok(ctxOf(first).includes(id));
      assert.match(ctxOf(first), /^Principles that may apply to this prompt/);
      assert.equal(hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' }).stdout, '');
    });

    it('slash commands and irrelevant prompts print nothing', () => {
      setup();
      assert.equal(hook('prompt', { session_id: SID, prompt: '/principles:review dead code' }).stdout, '');
      assert.equal(hook('prompt', { session_id: SID, prompt: 'What time is it in Tokyo' }).stdout, '');
    });

    it('bad input prints one systemMessage and exits 0', () => {
      setup();
      const bad = hook('prompt', 'not json');
      assert.equal(bad.status, 0);
      assert.match(bad.json.systemMessage, /^agentic-principles: the prompt hook stopped: /);
      assert.equal(bad.stdout.split('\n').filter((l) => l !== '').length, 1);
    });

    it('a broken record file stops the prompt hook, and the message names principles doctor', () => {
      setup();
      writeFileSync(join(sb.store, 'principles', 'P-0000009--broken.md'), '---\nid: P-0000009\nstatement: {oops: 1}\n---\n');
      const r = hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' });
      assert.equal(r.status, 0);
      assert.match(r.json.systemMessage, /principles doctor/);
    });

    it('a damaged session file names internal bookkeeping in the systemMessage', () => {
      setup();
      start();
      writeFileSync(join(sb.state, 'sessions', `${TAG}.json`), '{not json');
      const r = hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' });
      assert.equal(r.status, 0);
      assert.match(r.json.systemMessage, /internal bookkeeping/);
    });

    it('a cue phrase adds the cue line', () => {
      setup();
      const r = hook('prompt', { session_id: SID, prompt: "No, don't do it that way" });
      assert.ok(ctxOf(r).includes(CUE_TEXT));
    });

    it('requirement cues add their own line, even with nothing injected', () => {
      setup();
      start();
      for (const prompt of ['The endpoint must return JSON', 'We need pagination for this project', 'It needs to support retries']) {
        assert.equal(ctxOf(hook('prompt', { session_id: SID, prompt })), REQUIREMENT_CUE, prompt);
      }
      assert.equal(hook('prompt', { session_id: SID, prompt: 'What time is it in Tokyo' }).stdout, '');
    });

    describe('between principles', () => {
      const second = (): string => sb.commitPrinciple('Prefer keeping dead code behind flags during migrations.', '  keywords:\n    - dead code\n');

      it('two matching principles with no relation get an unresolved line', () => {
        const a = setup();
        const b = second();
        start();
        const ctx = ctxOf(hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' }));
        assert.ok(ctx.includes('Between these principles:'));
        assert.match(ctx, new RegExp(`point different ways here, nothing recorded decides between them: do not choose yourself\\. Paste "Conflict: P-[0-9A-Z]{7} vs P-[0-9A-Z]{7}"`));
        assert.ok(ctx.includes(a) && ctx.includes(b));
      });

      it('a precedes relation resolves the pair', () => {
        const a = setup();
        const b = second();
        const rel = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${a}\nto: ${b}\nrationale: Removal wins.\n`);
        sb.run(['commit', rel.env.data.token, '--approved']);
        start();
        const ctx = ctxOf(hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' }));
        assert.match(ctx, new RegExp(`If both apply here: Resolved: ${a} over ${b} \\(via R-[0-9A-Z]{7}\\)\\. Follow ${a}, and paste that Resolved line`));
        assert.ok(!ctx.includes('nothing recorded decides'));
      });

      it('a single matching principle has no pair block', () => {
        setup();
        start();
        assert.ok(!ctxOf(hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' })).includes('Between these principles'));
      });

      it('a principle injected earlier this session still pairs', () => {
        const a = setup();
        const b = second();
        start();
        sb.run(['relevant', '--session', TAG, '--top-k', '1'], 'Should I delete this dead code?');
        const ctx = ctxOf(hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' }));
        assert.ok(ctx.includes('Between these principles:'));
        assert.ok(ctx.includes(a) && ctx.includes(b));
      });
    });

    it('a corrupted config prints one systemMessage and exits 0', () => {
      setup();
      writeFileSync(sb.paths().configPath, 'schema: [oops\n');
      const r = hook('prompt', { session_id: SID, prompt: 'Should I delete this dead code?' });
      assert.equal(r.status, 0);
      assert.match(r.json.systemMessage, /the prompt hook stopped/);
    });
  });

  describe('stop', () => {
    const stop = (message: string, extra: Record<string, unknown> = {}) => hook('stop', { session_id: SID, stop_hook_active: false, last_assistant_message: message, ...extra });

    it('records a citation; a workshop citation without the marker blocks', () => {
      const id = setup();
      const r = stop(`Applying ${id}: "${STATEMENT}"`);
      assert.equal(r.json.decision, 'block');
      assert.ok(r.json.reason.includes('Principle checkpoint — this turn'));
      assert.ok(r.json.reason.includes(id));
      assert.ok(r.json.reason.includes('"Looks right — save"'));
      assert.deepEqual(readJournal(sb.paths(), TAG).map((e) => e.id), [id]);
    });

    it('does not block with the marker, or when stop_hook_active', () => {
      const id = setup();
      assert.equal(stop(`Applying ${id}: "x"\n${MARKERS.checkpoint} — this turn`).stdout, '');
      assert.equal(stop(`Applying ${id}: "x"`, { stop_hook_active: true }).stdout, '');
    });

    it('blocks on an undisplayed draft, not on a displayed one', () => {
      setup();
      const d = sb.run(['principle', 'draft', '--session', TAG], 'statement: Prefer small steps.\nrationale: Because they are easy to review.\napplies_when:\n  summary: any change\n');
      const token = d.env.data.token as string;
      const blocked = stop('Done.');
      assert.equal(blocked.json.decision, 'block');
      assert.ok(blocked.json.reason.includes(token));
      assert.equal(stop(`Principle check: ${token} ...`).stdout, '');
    });

    it('blocks on an unresolved conflict without its Conflict line', () => {
      const a = setup();
      const b = sb.commitPrinciple('Prefer keeping flags for safe rollouts.', '  keywords:\n    - rollout\n');
      const r = sb.run(['resolve', a, b, '--session', TAG]);
      assert.notEqual(r.env.data.result, 'resolved', r.stdout);
      const blocked = stop('Carrying on.');
      assert.equal(blocked.json.decision, 'block');
      assert.match(blocked.json.reason, /unresolved/);
      assert.equal(stop(`${MARKERS.conflict(b, a)} — ask`).stdout, '');
    });

    it('a stable citation does not block and is logged to the ledger', () => {
      const id = setup();
      sb.setMaturity(id, 'stable');
      const r = stop(`Per ${MARKERS.citation(id)}, deleting it.`);
      assert.equal(r.stdout, '');
      assert.equal(sb.ledger().filter((e) => e.id === id && e.outcome === 'unchallenged').length, 1);
    });

    it('running checkpoint show without pasting it still blocks', () => {
      const id = setup();
      stop(`Applying ${id}: "${STATEMENT}"`);
      assert.equal(sb.run(['checkpoint', 'show', '--session', TAG]).env.ok, true);
      const r = stop(`Applying ${id}: "${STATEMENT}"`);
      assert.equal(r.json.decision, 'block');
      assert.ok(r.json.reason.includes('Principle checkpoint — this turn'));
    });

    it('acting on the checkpoint this turn does not block', () => {
      const id = setup();
      stop(`Applying ${id}: "${STATEMENT}"`);
      assert.equal(sb.run(['checkpoint', 'show', '--session', TAG]).env.ok, true);
      assert.equal(sb.run(['checkpoint', 'defer', '--session', TAG]).env.ok, true);
      assert.equal(stop(`Applying ${id}: "${STATEMENT}"`).stdout, '');
    });
  });

  describe('pre-compact and session-end', () => {
    it('pre-compact names the tag and the cited ids', () => {
      const id = setup();
      hook('stop', { session_id: SID, stop_hook_active: true, last_assistant_message: `Applying ${id}: "x"` });
      const r = hook('pre-compact', { session_id: SID, trigger: 'auto' });
      assert.ok(r.stdout.includes(TAG) && r.stdout.includes(id));
      assert.ok(r.stdout.length <= 1000);
    });

    it('session-end with hold leaves the entries pending', () => {
      const id = setup();
      assert.equal(sb.run(['settings', 'set', 'checkpoint.unreviewed_at_session_end', 'hold']).status, 0);
      hook('stop', { session_id: SID, stop_hook_active: true, last_assistant_message: `Applying ${id}: "x"` });
      const r = hook('session-end', { session_id: SID, reason: 'other' });
      assert.equal(r.stdout, '');
      assert.equal(readJournal(sb.paths(), TAG)[0]!.status, 'held');
      assert.deepEqual(sb.run(['pending']).env.data.held_ids, [id]);
    });
  });

  it('protocol command includes the protocol and the card', () => {
    const r = sb.run(['protocol']);
    assert.match(r.env.data.text, /# agentic-principles: agent protocol/);
    assert.match(r.env.data.text, /Every turn:/);
  });
});

import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { sessionTag } from '../../src/records/ids.ts';
import { CHECKPOINT_MESSAGES } from '../../src/vocabulary/vocabulary.ts';
import { Sandbox } from './harness.ts';

const S1 = sessionTag('one');
const S2 = sessionTag('two');
const S3 = sessionTag('three');
const WORKSHOP = 'Prefer deleting dead code over hiding it behind flags.';
const TESTED = 'Prefer small, reviewable changes over large ones.';

describe('journal, checkpoint and maturity (CLI)', () => {
  let sb: Sandbox;
  let w: string;
  let t: string;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
    w = sb.commitPrinciple(WORKSHOP);
    t = sb.commitPrinciple(TESTED);
    sb.setMaturity(t, 'tested');
  });
  afterEach(() => sb.cleanup());

  const record = (session: string, ...ids: string[]) => {
    const r = sb.run(['journal', 'record', '--session', session, ...ids]);
    assert.equal(r.status, 0, r.stdout);
    return r;
  };
  const showData = (session: string) => sb.run(['checkpoint', 'show', '--session', session]).env.data;
  const cp = (session: string): string => showData(session).checkpoint_id;
  const idLine = (id: string): string => `Checkpoint ${id}`;

  it('journal record reads cited ids from stdin and reports what it recorded', () => {
    record(S1, t);
    const r = sb.run(['journal', 'record', '--session', S1, '--where', 'src/a.ts'], `Done. Applying ${w}: "x". Also [${t}].`);
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(r.env.data.recorded.map((x: any) => [x.id, x.review]), [[w, 'needed']]);
    assert.deepEqual(r.env.data.already_recorded, [t]);
    assert.equal(r.env.data.auto_logged, 0);
    const unknown = sb.run(['journal', 'record', '--session', S1, 'P-ZZZZZZZ']);
    assert.equal(unknown.status, 3);
    assert.equal(unknown.env.errors[0]!.code, 'E_NOT_FOUND');
    assert.ok(sb.run(['checkpoint', 'show', '--session', S1]).env.data.text.includes('    where: src/a.ts'));
    assert.equal(sb.run(['journal', 'record', S1]).env.errors[0]!.code, 'E_USAGE');
  });

  it('a stable use is logged to the ledger at once and needs no review', () => {
    sb.setMaturity(w, 'stable');
    const r = record(S1, w);
    assert.equal(r.env.data.auto_logged, 1);
    assert.deepEqual(sb.ledger().map((e) => [e.id, e.outcome]), [[w, 'unchallenged']]);
    const cp = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.equal(cp.env.data.due, false);
    assert.equal(cp.env.data.auto_logged_count, 1);
    assert.equal(cp.env.data.text, `Principle checkpoint — nothing to review\n  Auto-logged: 1 uses of stable principles\n${idLine(cp.env.data.checkpoint_id)}`);
    const other = sb.run(['checkpoint', 'show', '--session', S2]).env.data;
    assert.equal(other.text, `Principle checkpoint — nothing to review\n${idLine(other.checkpoint_id)}`);
  });

  it('checkpoint show renders exactly the specified text', () => {
    record(S1, w, t);
    const r = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(
      r.env.data.text,
      [
        'Principle checkpoint — this turn',
        `  Applied  ${w}  (workshop)`,
        `    "${WORKSHOP}"`,
        '    Your message:  (not recorded)',
        '    I wrote:       (not recorded)',
        '    What changed:  (not recorded)',
        '    Reason:        Because flags left in place become untested permanent',
        '                   branches.',
        `  Applied  ${t}  (tested)`,
        `    "${TESTED}"`,
        '    Your message:  (not recorded)',
        '    I wrote:       (not recorded)',
        '    What changed:  (not recorded)',
        '    Reason:        Because flags left in place become untested permanent',
        '                   branches.',
        idLine(r.env.data.checkpoint_id),
      ].join('\n'),
    );
    assert.equal(r.env.data.due, true);
    assert.deepEqual(r.env.data.options, ['Looks right — save', "Something's wrong", 'Review later']);
    assert.deepEqual([r.env.data.promotions, r.env.data.firming_offers], [[], []]);
    assert.equal(r.env.data.entries.length, 2);
  });

  it('shows where, and says "since your last review" once the entry is from an earlier turn', () => {
    const where = sb.run(['journal', 'record', '--session', S1, '--where', 'src/deep/path.ts', t]);
    assert.equal(where.status, 0);
    const now = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.equal(
      now.env.data.text,
      [
        'Principle checkpoint — this turn',
        `  Applied  ${t}  (tested)`,
        `    "${TESTED}"`,
        '    Your message:  (not recorded)',
        '    I wrote:       (not recorded)',
        '    What changed:  (not recorded)',
        '    Reason:        Because flags left in place become untested permanent',
        '                   branches.',
        '    where: src/deep/path.ts',
        idLine(now.env.data.checkpoint_id),
      ].join('\n'),
    );
    sb.hook('prompt', { session_id: 'one', prompt: 'x' });
    assert.match(sb.run(['checkpoint', 'show', '--session', S1]).env.data.text, /^Principle checkpoint — since your last review\n/);
  });

  it('commit without --approved needs the user (exit 5) and changes nothing', () => {
    record(S1, w);
    const r = sb.run(['checkpoint', 'commit', '--session', S1]);
    assert.equal(r.status, 5);
    assert.equal(r.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.equal(sb.ledger().length, 0);
    const shown = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([shown.entries.length, shown.due], [1, true]);
  });

  it('correct without --approved needs the user (exit 5) and leaves the entry pending', () => {
    record(S1, t);
    const r = sb.run(['checkpoint', 'correct', t, '--session', S1, '--checkpoint', cp(S1)], 'That was too broad here.');
    assert.equal(r.status, 5);
    assert.equal(r.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.equal(sb.ledger().length, 0);
    assert.equal(sb.run(['show', t]).env.data.record.maturity, 'tested');
    const shown = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([shown.entries.length, shown.due], [1, true]);
  });

  it('commit confirms uses once each, honours --except, and never duplicates ledger events', () => {
    record(S1, w, t);
    const first = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', cp(S1), '--approved', '--except', t]);
    assert.equal(first.status, 0, first.stdout);
    assert.equal(first.env.data.confirmed, 1);
    assert.equal(first.env.data.message, 'Checkpoint saved: 1 uses confirmed');
    assert.deepEqual(sb.run(['checkpoint', 'show', '--session', S1]).env.data.entries.map((e: { id: string }) => e.id), [t]);
    const second = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', cp(S1), '--approved']);
    assert.equal(second.env.data.confirmed, 1);
    const again = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', cp(S1), '--approved']);
    assert.equal(again.env.data.confirmed, 0);
    assert.deepEqual(sb.ledger().map((e) => [e.id, e.outcome, e.session, e.mv]).sort(), [[t, 'confirmed', S1, 1], [w, 'confirmed', S1, 1]].sort());
  });

  it('commit skips the ledger event when the ledger already holds that use', () => {
    record(S1, w);
    mkdirSync(join(sb.store, 'ledger'), { recursive: true });
    appendFileSync(join(sb.store, 'ledger', '2026-11.jsonl'), `${JSON.stringify({ at: '2026-11-29T11:00:00Z', session: S1, id: w, mv: 1, outcome: 'confirmed' })}\n`);
    const r = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', cp(S1), '--approved']);
    assert.equal(r.env.data.confirmed, 1);
    assert.equal(sb.ledger().length, 1);
    assert.equal(sb.run(['show', w]).env.data.maturity.confirmed, 1);
    const after = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([after.entries.length, after.due], [0, false]);
    assert.equal(sb.run(['pending']).env.data.held_count, 0);
  });

  it('three confirmed uses across checkpoints propose a promotion; commit --promote raises maturity', () => {
    for (const s of [S1, S2]) {
      record(s, w);
      assert.equal(sb.run(['checkpoint', 'commit', '--session', s, '--checkpoint', cp(s), '--approved']).env.data.promoted.length, 0);
    }
    assert.deepEqual(sb.run(['checkpoint', 'show', '--session', S3]).env.data.promotions, []);
    record(S3, w);
    const show = sb.run(['checkpoint', 'show', '--session', S3]);
    assert.deepEqual(show.env.data.promotions, [{ id: w, from: 'workshop', to: 'tested', confirmed: 3, sessions: 3, requires_save: true }]);
    assert.match(show.env.data.text, new RegExp(`  Ready to promote: ${w} — 3 confirmed uses → tested, if you save this checkpoint\\nCheckpoint [0-9a-f]{12}$`));
    assert.deepEqual(show.env.data.firming_offers, []);

    const c = sb.run(['checkpoint', 'commit', '--session', S3, '--checkpoint', cp(S3), '--approved', '--promote', w]);
    assert.equal(c.status, 0, c.stdout);
    assert.deepEqual(c.env.data.promoted, [{ id: w, from: 'workshop', to: 'tested' }]);
    assert.equal(c.env.data.message, `Checkpoint saved: 1 uses confirmed; promoted ${w} to tested`);
    const shown = sb.run(['show', w]);
    assert.equal(shown.env.data.record.maturity, 'tested');
    assert.equal(shown.env.data.version, 2);
    const last = shown.env.data.record.history.at(-1);
    assert.deepEqual([last.change, last.summary, last.version], ['maturity', 'workshop → tested (3 confirmed uses, 3 sessions)', 2]);
    assert.equal(shown.env.data.record.updated_at, '2026-11-29T12:00:00Z');
    assert.deepEqual(shown.env.data.maturity, { confirmed: 3, sessions: 3, corrections: 0, eligible_for: null });
  });

  it('firming is offered at tested when strength.firming is at_tested', () => {
    assert.equal(sb.run(['settings', 'set', 'strength.firming', 'at_tested', '--approved']).status, 0);
    assert.equal(sb.run(['settings', 'set', 'maturity.thresholds.tested.confirmed_uses', '1', '--approved']).status, 0);
    record(S1, w);
    const r = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.deepEqual(r.env.data.firming_offers, [w]);
    assert.match(r.env.data.text, new RegExp(`  Firmer version available: ${w} — offer firmer wording when it becomes stable`));
    assert.equal(sb.run(['settings', 'set', 'strength.firming', 'never_offer', '--approved']).status, 0);
    assert.deepEqual(sb.run(['checkpoint', 'show', '--session', S1]).env.data.firming_offers, []);
  });

  it('--promote of an ineligible principle is E_INVALID and commits nothing', () => {
    record(S1, w);
    const r = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', cp(S1), '--approved', '--promote', w]);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_INVALID');
    assert.equal(sb.ledger().length, 0);
    const shown = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([shown.entries.length, shown.due], [1, true]);
    assert.equal(sb.run(['show', w]).env.data.version, 1);
  });

  it('a maturity pin keeps a principle from being proposed', () => {
    sb.run(['settings', 'set', 'maturity.thresholds.tested.confirmed_uses', '1', '--approved']);
    const file = sb.principleFile(w);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\n---\n/, '\nmaturity_pin:\n  level: workshop\n  at: "2026-11-29T12:00:00Z"\n---\n'));
    record(S1, w);
    assert.deepEqual(sb.run(['checkpoint', 'show', '--session', S1]).env.data.promotions, []);
  });

  it('correct resets a tested principle to workshop, logs it, and asks what was wrong', () => {
    record(S1, t);
    const r = sb.run(['checkpoint', 'correct', t, '--session', S1, '--checkpoint', cp(S1), '--approved'], 'That was too broad here.');
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.env.data.message, `Noted: ${t} was wrong here; it is back to workshop`);
    assert.deepEqual(r.env.next, [CHECKPOINT_MESSAGES.askWhatWasWrong(t, r.env.data.version), CHECKPOINT_MESSAGES.showAgain(S1)]);
    const shown = sb.run(['show', t]);
    assert.equal(shown.env.data.record.maturity, 'workshop');
    assert.equal(shown.env.data.version, r.env.data.version);
    const last = shown.env.data.record.history.at(-1);
    assert.deepEqual([last.change, last.summary], ['maturity', 'correction: That was too broad here.']);
    assert.deepEqual(sb.ledger().map((e) => [e.id, e.outcome]), [[t, 'corrected']]);
    const afterCorrect = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([afterCorrect.entries.length, afterCorrect.due], [0, false]);
    assert.equal(sb.run(['pending']).env.data.held_count, 0);
    assert.equal(shown.env.data.maturity.corrections, 1);
    record(S1, w);
    const again = sb.run(['checkpoint', 'correct', w, '--session', S1, '--checkpoint', cp(S1), '--approved']);
    assert.equal(again.env.data.message, `Noted: ${w} was wrong here`);
    assert.equal(sb.run(['show', w]).env.data.record.history.length, 1);
    assert.equal(sb.run(['show', w]).env.data.maturity.corrections, 1);
  });

  it('defer changes nothing', () => {
    record(S1, w);
    const r = sb.run(['checkpoint', 'defer', '--session', S1, '--checkpoint', cp(S1)]);
    assert.equal(r.env.data.message, 'Kept for later review');
    const shown = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([shown.entries.length, shown.due], [1, true]);
  });

  it('session-end with hold keeps entries; pending lists them; a new session sees them', () => {
    record(S1, w, t);
    assert.equal(sb.run(['pending']).env.data.held_count, 2);
    const end = sb.run(['checkpoint', 'session-end', '--session', S1]);
    assert.equal(end.status, 0, end.stdout);
    assert.deepEqual([end.env.data.policy, end.env.data.held], ['hold', 2]);
    assert.equal(sb.run(['pending']).env.data.held_count, 2);

    sb.run(['principle', 'draft'], 'statement: Prefer one clear example.\nrationale: Because examples teach fast.\napplies_when:\n  summary: writing docs\n');
    const p = sb.run(['pending']);
    assert.deepEqual([p.env.data.due, p.env.data.held_count, p.env.data.held_ids, p.env.data.open_drafts.length], [true, 2, [w, t], 1]);
    assert.equal(p.env.data.text, 'Pending: 2 held checkpoint entries; 1 open drafts');

    record(S2, w);
    const show = sb.run(['checkpoint', 'show', '--session', S2]);
    assert.equal(show.env.data.entries.length, 3);
    assert.match(show.env.data.text, /^Principle checkpoint — since your last review\n/);
    assert.match(show.env.data.text, /\n  2 of these are held from earlier sessions\nCheckpoint [0-9a-f]{12}$/);
    const c = sb.run(['checkpoint', 'commit', '--session', S2, '--checkpoint', cp(S2), '--approved']);
    assert.equal(c.env.data.confirmed, 3);
    assert.equal(sb.run(['pending']).env.data.held_count, 0);
    assert.equal(sb.run(['pending']).env.data.text, 'Pending: 0 held checkpoint entries; 1 open drafts');
    const s1 = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([s1.entries.length, s1.due], [0, false]);
    assert.equal(sb.ledger().length, 3);
  });

  it('session-end with discard drops unreviewed entries; commit confirms them', () => {
    sb.run(['settings', 'set', 'checkpoint.unreviewed_at_session_end', 'discard', '--approved']);
    record(S1, w);
    const end = sb.run(['checkpoint', 'session-end', '--session', S1]);
    assert.deepEqual([end.env.data.policy, end.env.data.discarded], ['discard', 1]);
    const s1 = sb.run(['checkpoint', 'show', '--session', S1]).env.data;
    assert.deepEqual([s1.entries.length, s1.due], [0, false]);
    assert.equal(sb.run(['pending']).env.data.held_count, 0);
    assert.equal(sb.ledger().length, 0);

    sb.run(['settings', 'set', 'checkpoint.unreviewed_at_session_end', 'commit', '--approved']);
    record(S2, w, t);
    const c = sb.run(['checkpoint', 'session-end', '--session', S2]);
    assert.deepEqual([c.env.data.policy, c.env.data.confirmed], ['commit', 2]);
    assert.equal(sb.ledger().filter((e) => e.outcome === 'confirmed').length, 2);
    assert.equal(sb.run(['checkpoint', 'session-end', '--session', S2]).env.data.confirmed, 0);
  });

  it('session-end for a session that never recorded anything is a quiet no-op', () => {
    const r = sb.run(['checkpoint', 'session-end', '--session', S3]);
    assert.equal(r.status, 0);
    assert.equal(r.env.data.held, 0);
  });

  it('checkpoint.review=all reviews stable uses too', () => {
    sb.run(['settings', 'set', 'checkpoint.review', 'all', '--approved']);
    sb.setMaturity(w, 'stable');
    const r = record(S1, w);
    assert.equal(r.env.data.auto_logged, 0);
    assert.equal(sb.run(['checkpoint', 'show', '--session', S1]).env.data.due, true);
  });

  it('checkpoint show names the checkpoint by a 12-character id that follows the pending set', () => {
    record(S1, w);
    const before = cp(S1);
    assert.match(before, /^[0-9a-f]{12}$/);
    assert.equal(cp(S1), before);
    record(S1, t);
    assert.notEqual(cp(S1), before);
  });

  it('commit and defer need the id that was shown, and refuse one that went stale', () => {
    record(S1, w);
    const stale = cp(S1);
    record(S1, t);
    const missing = sb.run(['checkpoint', 'commit', '--session', S1, '--approved']);
    assert.equal(missing.env.errors[0]!.code, 'E_USAGE');
    const c = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', stale, '--approved']);
    assert.equal(c.status, 4, c.stdout);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.equal(c.env.errors[0]!.message, 'The checkpoint changed since it was shown');
    assert.equal(c.env.errors[0]!.hint, 'Run principles checkpoint show again and ask the user about the new one');
    assert.equal(sb.ledger().length, 0);
    assert.equal(sb.run(['checkpoint', 'defer', '--session', S1]).env.errors[0]!.code, 'E_USAGE');
    assert.equal(sb.run(['checkpoint', 'defer', '--session', S1, '--checkpoint', stale]).env.errors[0]!.code, 'E_VERSION_CONFLICT');
    assert.equal(sb.run(['checkpoint', 'defer', '--session', S1, '--checkpoint', cp(S1)]).env.ok, true);
  });

  it('--except must name principles of this checkpoint', () => {
    record(S1, w);
    const r = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', cp(S1), '--approved', '--except', t]);
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.env.errors[0]!.code, 'E_INVALID');
    assert.match(r.env.errors[0]!.message, new RegExp(t));
    assert.equal(sb.ledger().length, 0);
  });

  it('a correction whose write fails leaves the entry shown and the principle unchanged; a retry succeeds', { skip: process.getuid?.() === 0 }, () => {
    record(S1, t);
    const shown = cp(S1);
    const ledgerDir = join(sb.store, 'ledger');
    mkdirSync(ledgerDir, { recursive: true });
    chmodSync(ledgerDir, 0o555);
    let failed;
    try {
      failed = sb.run(['checkpoint', 'correct', t, '--session', S1, '--checkpoint', shown, '--approved'], 'That was too broad here.');
    } finally {
      chmodSync(ledgerDir, 0o755);
    }
    assert.notEqual(failed.status, 0);
    assert.equal(sb.run(['show', t]).env.data.record.maturity, 'tested');
    const after = showData(S1);
    assert.deepEqual(after.entries.map((e: { id: string }) => e.id), [t]);
    const r = sb.run(['checkpoint', 'correct', t, '--session', S1, '--checkpoint', after.checkpoint_id, '--approved'], 'That was too broad here.');
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(sb.ledger().map((e) => [e.id, e.outcome]), [[t, 'corrected']]);
    assert.equal(showData(S1).entries.length, 0);
  });

  it('correcting a principle that was merged into another resets nothing on the successor', () => {
    const u = sb.commitPrinciple('Prefer named constants over magic numbers in tests.');
    sb.setMaturity(u, 'tested');
    record(S1, t);
    const version = sb.run(['show', t]).env.data.version;
    const merged = sb.run(['principle', 'merge', t, '--into', u, '--expected-version', String(version)]);
    assert.equal(merged.status, 0, merged.stdout);
    assert.equal(sb.run(['commit', merged.env.data.token, '--approved']).status, 0);
    const r = sb.run(['checkpoint', 'correct', t, '--session', S1, '--checkpoint', cp(S1), '--approved'], 'wrong here');
    assert.equal(r.status, 0, r.stdout);
    assert.equal(sb.run(['show', u]).env.data.record.maturity, 'tested');
  });

  it('a promotion approved against an older meaning of the principle is a version conflict', () => {
    assert.equal(sb.run(['settings', 'set', 'maturity.thresholds.tested.confirmed_uses', '1', '--approved']).status, 0);
    record(S1, w);
    const shown = showData(S1);
    assert.deepEqual(shown.promotions.map((p: { id: string }) => p.id), [w]);
    const version = sb.run(['show', w]).env.data.version;
    const rev = sb.run(['principle', 'revise', w, '--expected-version', String(version)], 'statement: Prefer deleting dead code, after a review.\n');
    assert.equal(rev.status, 0, rev.stdout);
    assert.equal(sb.run(['commit', rev.env.data.token, '--approved']).status, 0);
    const c = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', shown.checkpoint_id, '--approved', '--promote', w]);
    assert.equal(c.status, 4);
    assert.equal(c.env.errors[0]!.code, 'E_VERSION_CONFLICT');
  });

  it('correct refuses a principle outside the checkpoint, and writes to the session that recorded the use', () => {
    record(S1, w);
    assert.equal(sb.run(['checkpoint', 'session-end', '--session', S1]).status, 0);
    record(S2, t);
    const other = sb.commitPrinciple('Prefer clear names.');
    const outside = sb.run(['checkpoint', 'correct', other, '--session', S2, '--checkpoint', cp(S2), '--approved']);
    assert.equal(outside.env.errors[0]!.code, 'E_NOT_FOUND');
    assert.equal(outside.env.errors[0]!.message, `${other} is not in this checkpoint`);
    assert.equal(sb.ledger().length, 0);
    const ok = sb.run(['checkpoint', 'correct', w, '--session', S2, '--checkpoint', cp(S2), '--approved'], 'wrong here');
    assert.equal(ok.status, 0, ok.stdout);
    assert.deepEqual(sb.ledger().map((e) => [e.id, e.outcome, e.session, e.mv]), [[w, 'corrected', S1, 1]]);
    assert.deepEqual(sb.run(['checkpoint', 'show', '--session', S1]).env.data.entries, []);
    assert.deepEqual(sb.run(['pending']).env.data.held_ids, [t]);
  });

  it('a promotion alone makes the checkpoint due, under a header that says so', () => {
    for (const s of [S1, S2, S3]) {
      record(s, w);
      assert.equal(sb.run(['checkpoint', 'commit', '--session', s, '--checkpoint', cp(s), '--approved']).status, 0);
    }
    const r = showData(S1);
    assert.deepEqual([r.entries.length, r.due], [0, true]);
    assert.deepEqual(r.promotions, [{ id: w, from: 'workshop', to: 'tested', confirmed: 3, sessions: 3 }]);
    assert.equal(r.text, `Principle checkpoint — promotions ready\n  Ready to promote: ${w} — 3 confirmed uses → tested\n${idLine(r.checkpoint_id)}`);
    const c = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', r.checkpoint_id, '--approved', '--promote', w]);
    assert.equal(c.status, 0, c.stdout);
    const after = showData(S1);
    assert.deepEqual([after.due, after.text], [false, `Principle checkpoint — nothing to review\n${idLine(after.checkpoint_id)}`]);
  });

  it('checkpoint.review=session_end: deferred uses are not due, and session end holds them', () => {
    sb.run(['settings', 'set', 'checkpoint.review', 'session_end', '--approved']);
    const r = record(S1, w);
    assert.equal(r.env.data.recorded[0].review, 'deferred');
    const shown = showData(S1);
    assert.deepEqual([shown.entries.length, shown.due], [0, false]);
    sb.run(['checkpoint', 'session-end', '--session', S1]);
    assert.deepEqual(sb.run(['pending']).env.data.held_ids, [w]);
  });

  it('after a semantic revise of a shown principle, the checkpoint still shows the cited statement, keeps its id, and commits', () => {
    record(S1, w);
    const shown = showData(S1);
    const version = sb.run(['show', w]).env.data.version;
    const rev = sb.run(['principle', 'revise', w, '--expected-version', String(version)], 'statement: Prefer deleting dead code, after a review.\n');
    assert.equal(rev.status, 0, rev.stdout);
    assert.equal(sb.run(['commit', rev.env.data.token, '--approved']).status, 0);
    const after = showData(S1);
    assert.equal(after.checkpoint_id, shown.checkpoint_id);
    assert.ok(after.text.includes(WORKSHOP));
    assert.ok(!after.text.includes('after a review'));
    const c = sb.run(['checkpoint', 'commit', '--session', S1, '--checkpoint', shown.checkpoint_id, '--approved']);
    assert.equal(c.status, 0, c.stdout);
  });

  it('the checkpoint shows the statement that was cited, not a later revision of it', () => {
    record(S1, w);
    const version = sb.run(['show', w]).env.data.version;
    const rev = sb.run(['principle', 'revise', w, '--expected-version', String(version)], 'statement: Prefer deleting dead code, after a review.\n');
    assert.equal(rev.status, 0, rev.stdout);
    assert.equal(sb.run(['commit', rev.env.data.token, '--approved']).status, 0);
    const text = showData(S1).text;
    assert.ok(text.includes(WORKSHOP));
    assert.ok(!text.includes('after a review'));
  });

  it('a journal line without a statement makes checkpoint show fail with E_STATE_DAMAGED', () => {
    record(S1, w);
    const file = join(sb.state, 'journal', `${S1}.jsonl`);
    const line = JSON.parse(readFileSync(file, 'utf8').trim()) as Record<string, unknown>;
    delete line.statement;
    writeFileSync(file, `${JSON.stringify(line)}\n`);
    const r = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_STATE_DAMAGED');
  });

  it('a journal written before the context fields existed still loads, and says the context was not recorded', () => {
    const file = join(sb.state, 'journal', `${S1}.jsonl`);
    mkdirSync(join(sb.state, 'journal'), { recursive: true });
    const old = { type: 'applied', at: '2026-11-29T12:00:00Z', session: S1, turn: 1, id: w, mv: 1, maturity: 'workshop', strength: 'should', statement: WORKSHOP, review: 'needed', status: 'unreviewed' };
    writeFileSync(file, `${JSON.stringify(old)}\n`);
    const r = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.equal(r.status, 0, r.stdout);
    assert.ok(r.env.data.text.includes('    Your message:  (not recorded)'));
    assert.ok(r.env.data.text.includes('    I wrote:       (not recorded)'));
    assert.ok(r.env.data.text.includes('    What changed:  (not recorded)'));
    assert.ok(!r.env.data.text.includes('Reason:'));
  });

  it('the checkpoint id is the same with and without the context fields', () => {
    record(S1, w);
    const file = join(sb.state, 'journal', `${S1}.jsonl`);
    const line = JSON.parse(readFileSync(file, 'utf8').trim()) as Record<string, unknown>;
    const without = { ...line };
    delete without.request;
    delete without.passage;
    delete without.rationale;
    writeFileSync(file, `${JSON.stringify(without)}\n`);
    const bare = cp(S1);
    writeFileSync(file, `${JSON.stringify({ ...without, request: 'Please keep it small', passage: 'Applying it here.', effect: 'so it stays small.', rationale: 'Because it helps.' })}\n`);
    assert.equal(cp(S1), bare);
  });

  it('the checkpoint shows the effect on its own line, and says none was stated when there is none', () => {
    record(S1, w);
    const file = join(sb.state, 'journal', `${S1}.jsonl`);
    const line = JSON.parse(readFileSync(file, 'utf8').trim()) as Record<string, unknown>;
    writeFileSync(file, `${JSON.stringify({ ...line, passage: 'Applying it here.' })}\n`);
    assert.ok(showData(S1).text.includes('    What changed:  (none stated: this may be a name-drop)'));
    writeFileSync(file, `${JSON.stringify({ ...line, passage: 'Applying it here.', effect: 'so it stays small.' })}\n`);
    assert.ok(showData(S1).text.includes('    What changed:  so it stays small.'));
  });

  it('a session whose turn_request is not a string is E_STATE_DAMAGED', () => {
    record(S1, w);
    const file = join(sb.state, 'sessions', `${S1}.json`);
    const s = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(file, `${JSON.stringify({ ...s, turn_request: 42 })}\n`);
    const r = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_STATE_DAMAGED');
    assert.match(r.env.errors[0]!.message, /turn_request is not a string/);
  });

  it('a session whose turn_automated is not a boolean is E_STATE_DAMAGED', () => {
    record(S1, w);
    const file = join(sb.state, 'sessions', `${S1}.json`);
    const s = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(file, `${JSON.stringify({ ...s, turn_automated: 'yes' })}\n`);
    const r = sb.run(['checkpoint', 'show', '--session', S1]);
    assert.equal(r.status, 2);
    assert.equal(r.env.errors[0]!.code, 'E_STATE_DAMAGED');
    assert.match(r.env.errors[0]!.message, /turn_automated is not a boolean/);
  });

  it('the checkpoint id is the same with and without the automated flag', () => {
    record(S1, w);
    const file = join(sb.state, 'journal', `${S1}.jsonl`);
    const line = JSON.parse(readFileSync(file, 'utf8').trim()) as Record<string, unknown>;
    const bare = cp(S1);
    writeFileSync(file, `${JSON.stringify({ ...line, automated: true })}\n`);
    assert.equal(cp(S1), bare);
  });

  it('an empty checkpoint and one with only a promotion have different ids', () => {
    const empty = cp(S1);
    for (const s of [S1, S2, S3]) {
      record(s, w);
      assert.equal(sb.run(['checkpoint', 'commit', '--session', s, '--checkpoint', cp(s), '--approved']).status, 0);
    }
    const promotion = showData(S1);
    assert.deepEqual([promotion.entries.length, promotion.promotions.length], [0, 1]);
    assert.notEqual(promotion.checkpoint_id, empty);
  });

  it('the same principle held from two sessions is corrected one entry at a time, by its key', () => {
    sb.run(['journal', 'record', '--session', S1, '--where', 'first use', w]);
    assert.equal(sb.run(['checkpoint', 'session-end', '--session', S1]).status, 0);
    sb.run(['journal', 'record', '--session', S2, '--where', 'second use', w]);
    const before = showData(S2);
    assert.deepEqual(before.entries.map((e: { key: string }) => e.key).sort(), [`${S1}:${w}`, `${S2}:${w}`].sort());
    const r = sb.run(['checkpoint', 'correct', `${S2}:${w}`, '--session', S2, '--checkpoint', before.checkpoint_id, '--approved'], 'wrong here');
    assert.equal(r.status, 0, r.stdout);
    const after = showData(S2);
    assert.deepEqual(after.entries.map((e: { key: string; where: string }) => [e.key, e.where]), [[`${S1}:${w}`, 'first use']]);
    const first = showData(S1);
    assert.deepEqual(first.entries.map((e: { key: string; where: string }) => [e.key, e.where]), [[`${S1}:${w}`, 'first use']]);
    assert.deepEqual(sb.ledger().map((e) => [e.id, e.outcome, e.session]), [[w, 'corrected', S2]]);
  });

  it('a bare principle id that names two entries is E_INVALID and lists their keys', () => {
    sb.run(['journal', 'record', '--session', S1, '--where', 'first use', w]);
    assert.equal(sb.run(['checkpoint', 'session-end', '--session', S1]).status, 0);
    sb.run(['journal', 'record', '--session', S2, '--where', 'second use', w]);
    const shown = showData(S2);
    const r = sb.run(['checkpoint', 'correct', w, '--session', S2, '--checkpoint', shown.checkpoint_id, '--approved'], 'wrong here');
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.env.errors[0]!.code, 'E_INVALID');
    assert.ok(r.env.errors[0]!.message.includes(`${S1}:${w}`) && r.env.errors[0]!.message.includes(`${S2}:${w}`));
    const ex = sb.run(['checkpoint', 'commit', '--session', S2, '--checkpoint', shown.checkpoint_id, '--approved', '--except', w]);
    assert.equal(ex.env.errors[0]!.code, 'E_INVALID');
    assert.equal(sb.ledger().length, 0);
  });

  it('--except takes a key, and names exactly that entry', () => {
    sb.run(['journal', 'record', '--session', S1, '--where', 'first use', w]);
    assert.equal(sb.run(['checkpoint', 'session-end', '--session', S1]).status, 0);
    sb.run(['journal', 'record', '--session', S2, '--where', 'second use', w]);
    const shown = showData(S2);
    const c = sb.run(['checkpoint', 'commit', '--session', S2, '--checkpoint', shown.checkpoint_id, '--approved', '--except', `${S1}:${w}`]);
    assert.equal(c.status, 0, c.stdout);
    assert.equal(c.env.data.confirmed, 1);
    assert.deepEqual(showData(S1).entries.map((e: { key: string }) => e.key), [`${S1}:${w}`]);
    assert.deepEqual(sb.ledger().map((e) => [e.id, e.outcome, e.session]), [[w, 'confirmed', S2]]);
  });
});

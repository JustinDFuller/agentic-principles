import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { sessionTag } from '../../src/records/ids.ts';
import { GATE_NEXT } from '../../src/vocabulary/vocabulary.ts';
import { Sandbox } from './harness.ts';

const S1 = sessionTag('one');
const STATEMENT = 'Prefer deleting dead code over hiding it behind flags.';

describe('gate and resolve (CLI)', () => {
  let sb: Sandbox;
  let p: string;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
    p = sb.commitPrinciple(STATEMENT, '  keywords:\n    - feature flag\n');
  });
  afterEach(() => sb.cleanup());

  const gate = (trigger: string, text: string, ...extra: string[]) => sb.run(['gate', '--trigger', trigger, '--session', S1, ...extra], text);
  const set = (k: string, v: string) => assert.equal(sb.run(['settings', 'set', k, v, '--approved']).status, 0);

  it('a requirement is routed to the plan, not drafted as a principle', () => {
    const r = gate('preference', 'The API returns 404 for missing users', '--kind-guess', 'requirement');
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.env.data.action, 'route_requirement');
    assert.deepEqual(r.env.next, [
      'Tell the user this looks like a requirement for this project, not a principle',
      'Offer to add it to the active plan or spec, and write it only if they agree (P-B)',
      'Then ask once why they want it; if the answer is a general belief, run principles gate again with --trigger preference and the same --session',
    ]);
  });

  it('usage: trigger and session are required, conflict needs --between', () => {
    assert.equal(sb.run(['gate', '--session', S1], 'x').env.errors[0]!.code, 'E_USAGE');
    assert.equal(sb.run(['gate', '--trigger', 'nope', '--session', S1], 'x').env.errors[0]!.code, 'E_USAGE');
    assert.equal(sb.run(['gate', '--trigger', 'fork'], 'x').env.errors[0]!.code, 'E_USAGE');
    const r = gate('conflict', 'a vs b');
    assert.equal(r.status, 1);
    assert.equal(r.env.errors[0]!.code, 'E_USAGE');
    assert.equal(gate('fork', 'x', '--blocking', 'maybe').env.errors[0]!.code, 'E_USAGE');
  });

  it('a conflict goes to resolve', () => {
    const q = sb.commitPrinciple('Prefer clear names.');
    const r = gate('conflict', 'naming vs removal', '--between', `${p},${q}`);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.env.data.action, 'resolve');
    assert.deepEqual([r.env.data.resolve.result, r.env.data.resolve.reason], ['unresolved', 'no_rule']);
    assert.equal(r.env.data.message, `Conflict: ${p} vs ${q} — no recorded relation or meta-principle decides this`);
    assert.match(r.env.next[0]!, /^Ask the user with these options:/);
    const rel = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${p}\nto: ${q}\nrationale: Removal comes first.\n`);
    sb.run(['commit', rel.env.data.token, '--approved']);
    const again = gate('conflict', 'naming vs removal', '--between', `${p},${q}`);
    assert.equal(again.env.data.resolve.winner, p);
    assert.match(again.env.data.message, /^Resolved: /);
  });

  it('a candidate rejected before is not proposed again', () => {
    const d = sb.run(['case', 'draft', '--session', S1], 'situation: User was asked to adopt a rule about commit message length.\ndecision: Always limit commit messages to 50 characters.\noutcome: rejected\n');
    assert.equal(d.status, 0, d.stdout);
    const c = sb.run(['commit', d.env.data.token, '--approved']);
    const r = gate('preference', 'Always limit commit messages to 50 characters please');
    assert.equal(r.env.data.action, 'none');
    assert.equal(r.env.data.reason, 'rejected before');
    assert.deepEqual(r.env.data.rejected, { case: c.env.data.id, decision: 'Always limit commit messages to 50 characters.' });
    assert.equal(gate('preference', 'Use tabs in Makefiles').env.data.action, 'elicit');
  });

  it('a correction against an existing principle is compared with it, not redrafted', () => {
    const r = gate('correction', 'No, a feature flag is fine here');
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual([r.env.data.action, r.env.data.mode, r.env.data.target, r.env.data.target_version], ['elicit', 'compare', p, 1]);
    assert.equal(r.env.data.matches[0].id, p);
    assert.equal(r.env.data.ask_now, true);
    assert.deepEqual(r.env.next, [
      `Compare the user's words with Applying ${p}: "${STATEMENT}".`,
      'If they agree, cite it as shown and record nothing new.',
      `If they differ, this is a revision: use the Skill tool to run principles:new with principles principle revise ${p} --expected-version 1.`,
      GATE_NEXT.recommend.cited_only,
      GATE_NEXT.confirm.single_step,
    ]);
    assert.equal(gate('boundary', 'this feature flag case is odd').env.data.mode, 'revise');
  });

  it('a fork or default mismatch matching an existing principle applies it, cited by maturity', () => {
    for (const trigger of ['fork', 'default_mismatch']) {
      const r = gate(trigger, 'Should I keep the feature flag?');
      assert.equal(r.env.data.action, 'apply_existing', trigger);
      assert.equal(r.env.data.matches[0].cite, `Applying ${p}: "${STATEMENT}"`);
      assert.deepEqual(r.env.next, ['Cite the principle in your reply exactly as data.matches[0].cite']);
    }
    sb.setMaturity(p, 'tested');
    assert.equal(gate('fork', 'Should I keep the feature flag?').env.data.matches[0].cite, `[${p}]`);
    sb.setMaturity(p, 'stable');
    assert.equal(gate('fork', 'Should I keep the feature flag?').env.data.matches[0].cite, `[${p}]`);
    const m = gate('fork', 'Should I keep the feature flag?').env.data.matches[0];
    assert.deepEqual(Object.keys(m).sort(), ['cite', 'id', 'maturity', 'score', 'statement', 'strength']);
  });

  it('a preference matching an existing principle is compared with it, whatever its maturity', () => {
    const r = gate('preference', 'Should I keep the feature flag?');
    assert.deepEqual([r.env.data.action, r.env.data.mode, r.env.data.target, r.env.data.target_version], ['elicit', 'compare', p, 1]);
    assert.equal(r.env.next[0], `Compare the user's words with Applying ${p}: "${STATEMENT}".`);
    sb.setMaturity(p, 'tested');
    assert.equal(gate('preference', 'Should I keep the feature flag?').env.next[0], `Compare the user's words with [${p}].`);
    sb.setMaturity(p, 'stable');
    const m = gate('preference', 'Should I keep the feature flag?');
    assert.equal(m.env.data.matches[0].cite, `[${p}]`);
    assert.deepEqual(Object.keys(m.env.data.matches[0]).sort(), ['cite', 'id', 'maturity', 'score', 'statement', 'strength']);
  });

  it('no match elicits a new principle', () => {
    const r = gate('preference', 'I like tabs more than spaces');
    assert.deepEqual([r.env.data.action, r.env.data.mode, r.env.data.matches], ['elicit', 'create', []]);
    assert.equal(r.env.next[0], 'Use the Skill tool now to run the principles:new skill, and follow its steps');
    assert.equal(r.env.next[1], `Draft it: principles principle draft --session ${S1}`);
    assert.equal(r.env.data.target, undefined);
    assert.equal(gate('correction', 'No, tabs please').env.data.mode, 'create');
  });

  it('recommend.mode and confirm.mode choose the card lines of an elicit', () => {
    const cited = 'Mark an option (Recommended) only if a principle or quoted evidence supports it, and cite it (R9)';
    const labeled = 'You may mark one option (Recommended) from your own judgment, but label it "(Recommended, model default)" unless a principle or quoted evidence supports it, in which case cite that';
    const free = 'You may mark one option (Recommended)';
    const single = 'When the user picks a card, that approves its wording: commit it';
    const two = 'After the user picks a card, show it once more and ask "Save this exact wording?" (Yes / Change it) before committing';
    const lines = () => {
      const r = gate('preference', 'I like tabs more than spaces');
      assert.equal(r.env.data.action, 'elicit');
      return [r.env.next[3], r.env.next[4]];
    };
    assert.deepEqual(lines(), [cited, single]);
    set('recommend.mode', 'labeled');
    assert.deepEqual(lines(), [labeled, single]);
    set('recommend.mode', 'free');
    assert.deepEqual(lines(), [free, single]);
    set('recommend.mode', 'cited_only');
    set('confirm.mode', 'two_step');
    assert.deepEqual(lines(), [cited, two]);
    const revise = gate('boundary', 'this feature flag case is odd');
    assert.deepEqual([revise.env.next[3], revise.env.next[4]], [cited, two]);
  });

  it('ask.policy decides ask_now', () => {
    assert.equal(gate('preference', 'tabs').env.data.ask_now, true);
    set('ask.policy', 'reversibility');
    assert.equal(gate('preference', 'tabs', '--blocking', 'no').env.data.ask_now, false);
    assert.equal(gate('preference', 'tabs').env.data.ask_now, false);
    assert.equal(gate('preference', 'tabs', '--blocking', 'yes').env.data.ask_now, true);
    set('ask.policy', 'batch');
    assert.equal(gate('preference', 'tabs', '--blocking', 'yes').env.data.ask_now, false);
  });

  it('headless follows ask.headless', () => {
    const halt = gate('fork', 'tabs', '--headless');
    assert.equal(halt.env.data.action, 'elicit');
    assert.equal(halt.env.data.halt, true);
    assert.equal(halt.env.data.ask_at_end, undefined);
    assert.equal(halt.env.data.proceed_with_assumption, undefined);
    assert.match(halt.env.next[1]!, /^No one can answer you here: do not answer, decide or recommend/);
    assert.equal(gate('fork', 'tabs').env.data.halt, undefined);
    assert.equal(gate('boundary', 'tabs', '--headless').env.data.halt, true);

    for (const trigger of ['correction', 'preference']) {
      const end = gate(trigger, 'tabs', '--headless');
      assert.equal(end.env.data.action, 'elicit');
      assert.equal(end.env.data.halt, undefined);
      assert.equal(end.env.data.ask_at_end, true);
      assert.match(end.env.next[1]!, /^Do what the user explicitly asked for this case\. Draft the cards \(principles:new §2–3, including Terms for ambiguous words\) but do not commit anything\./);
    }

    set('ask.headless', 'assume_and_flag');
    const assume = gate('preference', 'tabs', '--headless');
    assert.deepEqual([assume.env.data.action, assume.env.data.halt, assume.env.data.proceed_with_assumption], ['elicit', false, true]);

    set('ask.headless', 'apply_only');
    const apply = gate('preference', 'tabs', '--headless');
    assert.deepEqual([apply.env.data.action, apply.env.data.reason], ['none', 'headless apply_only']);
    assert.equal(gate('fork', 'Should I keep the feature flag?', '--headless').env.data.action, 'apply_existing');
  });

  it('resolve evaluates --tags and --project against relation conditions', () => {
    const q = sb.commitPrinciple('Prefer clear names.');
    const rel = sb.run(['relation', 'draft'], `type: precedes\nfrom: ${q}\nto: ${p}\nwhen:\n  tags_any:\n    - api\n  projects:\n    - web\nrationale: Names matter most in public APIs.\n`);
    const r1 = sb.run(['commit', rel.env.data.token, '--approved']).env.data.id;
    const hit = sb.run(['resolve', p, q, '--tags', 'api,x', '--project', 'web', '--paths', 'src/a.ts']);
    assert.equal(hit.status, 0, hit.stdout);
    assert.deepEqual([hit.env.data.result, hit.env.data.winner, hit.env.data.loser, hit.env.data.via, hit.env.data.derived], ['resolved', q, p, [r1], false]);
    assert.equal(hit.env.data.message, `Resolved: ${q} over ${p} (via ${r1})`);
    const miss = sb.run(['resolve', p, q, '--tags', 'api']);
    assert.equal(miss.env.data.result, 'unresolved');
    assert.equal(miss.env.next.length, 2);
    assert.equal(sb.run(['resolve', p, p]).env.errors[0]!.code, 'E_INVALID');
    assert.equal(sb.run(['resolve', p]).env.errors[0]!.code, 'E_USAGE');
  });

  it('confirm.mode=two_step: the compare mode carries the two-step line in next[]', () => {
    set('confirm.mode', 'two_step');
    const r = gate('correction', 'No, a feature flag is fine here');
    assert.equal(r.env.data.mode, 'compare');
    assert.ok(r.env.next.includes(GATE_NEXT.confirm.two_step), r.stdout);
  });
});

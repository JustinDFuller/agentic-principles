import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

describe('render, list and settings', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('render index truncates to the budget and says how many are omitted', () => {
    for (const s of ['Prefer small steps.', 'Prefer clear names.', 'Prefer tested code.', 'Prefer short functions.']) sb.commitPrinciple(s);
    const full = sb.run(['render', 'index']);
    assert.equal(full.env.data.omitted, 0);
    assert.equal(full.env.data.included, 4);
    assert.ok(full.env.data.text.startsWith('Principles index (4):\n'));
    const cut = sb.run(['render', 'index', '--budget', '150']);
    assert.ok(cut.env.data.omitted > 0, cut.stdout);
    assert.equal(cut.env.data.included + cut.env.data.omitted, 4);
    assert.match(cut.env.data.text, new RegExp(`… ${cut.env.data.omitted} more; run: principles search "<words>"$`));
    assert.ok(cut.env.data.text.length <= 150);
  });

  it('render index puts must strength first, then workshop, then the rest', () => {
    const a = sb.commitPrinciple('Prefer small steps.');
    const b = sb.commitPrinciple('Prefer clear names.');
    const d = sb.run(['principle', 'draft', '--firm-reason', 'user insisted'], 'statement: Prefer tested code.\nrationale: Because untested code breaks.\nstrength: must\napplies_when:\n  summary: any code\n');
    const m = sb.run(['commit', d.env.data.token, '--approved']).env.data.id;
    const lines = sb.run(['render', 'index']).env.data.text.split('\n').slice(1).map((l: string) => l.split(' ')[0]);
    assert.deepEqual(lines, [m, ...[a, b].sort()]);
  });

  it('render card works for a stored id', () => {
    const id = sb.commitPrinciple('Prefer small steps.');
    assert.match(sb.run(['render', 'card', id]).env.data.text, new RegExp(`^Principle ${id} — workshop`));
    assert.equal(sb.run(['render', 'card']).status, 1);
  });

  it('list filters by kind, status, tag and fields', () => {
    sb.commitPrinciple('Prefer small steps.', '  tags:\n    - delivery\n');
    sb.commitPrinciple('Prefer clear names.');
    assert.equal(sb.run(['list']).env.data.count, 2);
    const tagged = sb.run(['list', '--tag', 'delivery', '--fields', 'id,statement']);
    assert.equal(tagged.env.data.count, 1);
    assert.deepEqual(Object.keys(tagged.env.data.records[0]), ['id', 'statement']);
    assert.equal(sb.run(['list', '--kind', 'term']).env.data.count, 0);
    assert.equal(sb.run(['list', '--kind', 'bogus']).status, 1);
    const full = sb.run(['list']).env.data.records[0];
    assert.equal(full.source, 'user');
  });

  it('settings show gives the hands-on values', () => {
    const r = sb.run(['settings', 'show']);
    assert.equal(r.status, 0);
    const s = r.env.data.settings;
    assert.deepEqual(s['ask.policy'], { value: 'immediate', from: 'profile' });
    assert.equal(s['ask.headless'].value, 'halt');
    assert.equal(s['maturity.thresholds.stable.sessions'].value, 3);
    assert.equal(s['inject.index_max_chars'].value, 5500);
    assert.equal(s['inject.prompt_min_score'].value, 2.5);
    assert.equal(s['review.problem_threshold'].value, 3);
    assert.equal(Object.keys(s).length, 17);
  });

  it('settings set without --approved is refused with E_NEEDS_USER and changes nothing', () => {
    const before = sb.run(['settings', 'show']).env.data.settings['ask.policy'];
    const r = sb.run(['settings', 'set', 'ask.policy', 'batch']);
    assert.equal(r.status, 5);
    assert.equal(r.env.errors[0]!.code, 'E_NEEDS_USER');
    assert.deepEqual(sb.run(['settings', 'show']).env.data.settings['ask.policy'], before);
  });

  it('settings set persists an override; bad values and keys are E_INVALID', () => {
    const r = sb.run(['settings', 'set', 'ask.policy', 'batch', '--approved', '--basis', 'P-0000001']);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.env.next[0], 'Only run settings set after the user chose this value');
    const s = sb.run(['settings', 'show']).env.data.settings['ask.policy'];
    assert.deepEqual(s, { value: 'batch', from: 'config', basis: 'P-0000001' });
    assert.match(readFileSync(join(sb.home, 'config.yaml'), 'utf8'), /ask\.policy:/);
    sb.run(['settings', 'set', 'inject.prompt_top_k', '5', '--approved']);
    assert.equal(sb.run(['settings', 'show']).env.data.settings['inject.prompt_top_k'].value, 5);
    const bad = sb.run(['settings', 'set', 'ask.policy', 'sometimes', '--approved']);
    assert.equal(bad.status, 2);
    assert.equal(bad.env.errors[0]!.code, 'E_INVALID');
    assert.equal(sb.run(['settings', 'set', 'nope.key', 'x', '--approved']).env.errors[0]!.code, 'E_INVALID');
    assert.equal(sb.run(['settings', 'set', 'inject.prompt_top_k', 'many', '--approved']).status, 2);
  });

  it('settings set refuses numbers that would not read back as plain decimals or safe integers', () => {
    const tiny = sb.run(['settings', 'set', 'inject.prompt_min_score', '0.0000001', '--approved']);
    assert.equal(tiny.status, 2);
    assert.equal(tiny.env.errors[0]!.code, 'E_INVALID');
    const huge = sb.run(['settings', 'set', 'inject.prompt_top_k', '99999999999999999999', '--approved']);
    assert.equal(huge.status, 2);
    assert.equal(huge.env.errors[0]!.code, 'E_INVALID');
    const r = sb.run(['settings', 'show']);
    assert.equal(r.status, 0);
    assert.equal(r.env.data.settings['inject.prompt_top_k'].value, 3);
  });

  it('--human prints the card, and falls back to JSON', () => {
    const id = sb.commitPrinciple('Prefer small steps.');
    const shown = sb.run(['show', id, '--human']);
    assert.match(shown.stdout, /^Principle P-/);
    const status = sb.run(['status', '--human']);
    assert.equal(JSON.parse(status.stdout).ok, true);
    assert.equal(status.status, 0);
    const err = sb.run(['show', 'P-0000000', '--human']);
    assert.equal(err.status, 3);
  });
});

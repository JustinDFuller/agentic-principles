import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const ONBOARDING_SETTINGS = [
  'ask.policy',
  'ask.headless',
  'checkpoint.review',
  'checkpoint.unreviewed_at_session_end',
  'maturity.promotion',
  'maturity.thresholds.tested.confirmed_uses',
  'maturity.thresholds.stable.confirmed_uses',
  'maturity.thresholds.stable.sessions',
  'review.problem_threshold',
  'strength.firming',
  'inject.prompt_min_score',
];

function settingKeysIn(file: string): string[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  const keys = text.match(/`(?:ask|checkpoint|maturity|strength|inject)\.[a-z_.]+`/g) ?? [];
  return [...new Set(keys.map((k) => k.slice(1, -1)))];
}

describe('onboarding', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('settings show asks a question for every setting onboarding and review name', () => {
    const q = sb.run(['settings', 'show']).env.data.questions as Record<string, any>;
    assert.deepEqual(Object.keys(q).sort(), [...ONBOARDING_SETTINGS].sort());
    for (const file of ['skills/onboard/SKILL.md', 'skills/review/SKILL.md']) {
      for (const key of settingKeysIn(file)) assert.ok(q[key], `${file} names ${key} without a question`);
    }
    assert.ok(settingKeysIn('skills/onboard/SKILL.md').length > 0);
  });

  it('each question is plain, short-headed, and has 2 to 4 options that settings set accepts', () => {
    const q = sb.run(['settings', 'show']).env.data.questions as Record<string, any>;
    for (const [key, entry] of Object.entries(q)) {
      assert.ok(entry.question.endsWith('?'), key);
      assert.ok(entry.header.length > 0 && entry.header.length <= 12, `${key} header ${entry.header}`);
      assert.ok(entry.explain.length > 0, key);
      assert.ok(entry.options.length >= 2 && entry.options.length <= 4, key);
      for (const o of entry.options) {
        assert.ok(o.label && o.description, key);
        assert.doesNotMatch(`${o.label} ${o.description} ${entry.question} ${entry.explain}`, /\(Recommended|inject|relevance score/i, key);
        const r = sb.run(['settings', 'set', key, o.value, '--approved']);
        assert.equal(r.env.ok, true, `${key}=${o.value}: ${r.stdout}`);
      }
    }
  });

  it('the current value is marked in its option', () => {
    const before = sb.run(['settings', 'show']).env.data.questions['inject.prompt_min_score'];
    const current = before.options.filter((o: any) => o.description.startsWith('Current value.'));
    assert.deepEqual(current.map((o: any) => o.value), ['2.5']);
    sb.run(['settings', 'set', 'ask.policy', 'batch', '--approved']);
    const after = sb.run(['settings', 'show']).env.data.questions['ask.policy'];
    assert.deepEqual(after.options.filter((o: any) => o.description.startsWith('Current value.')).map((o: any) => o.value), ['batch']);
  });

  it('the guide renders from guide and render guide, with a plain-text form', () => {
    const r = sb.run(['guide']);
    assert.equal(r.status, 0);
    assert.match(r.env.data.text, /^How this works/);
    for (const word of ['principle check', 'checkpoint', 'workshop', 'tested', 'stable']) assert.ok(r.env.data.text.includes(word), word);
    assert.equal(sb.run(['render', 'guide']).env.data.text, r.env.data.text);
    const h = sb.run(['guide', '--human']);
    assert.ok(h.stdout.startsWith('How this works'));
    assert.ok(r.env.data.text.split('\n').every((l: string) => l.length <= 72));
  });

  it('a card with two examples wraps each and leaves the label blank on continuations', () => {
    const d = sb.run(
      ['principle', 'draft'],
      [
        'statement: Prefer deleting dead code over hiding it behind flags.',
        'rationale: Because flags left in place become untested permanent branches.',
        'applies_when:',
        '  summary: removing old behavior',
        'examples:',
        '  - polarity: good',
        '    text: When a feature is retired, remove its code and its tests in the same change instead of leaving it behind a switch.',
        '  - polarity: bad',
        '    text: Wrapping the old checkout path in a flag that nobody ever turns on again after the launch is over.',
        '',
      ].join('\n'),
    );
    assert.equal(d.env.ok, true, d.stdout);
    const lines = (sb.run(['render', 'card', d.env.data.token]).env.data.text as string).split('\n');
    const first = lines.findIndex((l) => l.startsWith('  Examples:'));
    assert.ok(first >= 0);
    assert.equal(lines.filter((l) => l.includes('Examples:')).length, 1);
    const block: string[] = [];
    for (let i = first; i < lines.length && !/^ {2}[A-Z][a-z]+:/.test(lines[i]!) || i === first; i++) block.push(lines[i]!);
    assert.ok(block.length >= 4, block.join('\n'));
    assert.ok(block.every((l) => l.length <= 72));
    assert.ok(block.slice(1).every((l) => l.startsWith(' '.repeat(13))), block.join('\n'));
    assert.ok(block.some((l) => l.includes('bad:')));
  });
});

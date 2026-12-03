import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from './harness.ts';

describe('help (CLI)', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
  });
  afterEach(() => sb.cleanup());

  it('lists every command with its usage and flags, sorted by path, without any config', () => {
    const r = sb.run(['help']);
    assert.equal(r.status, 0, r.stdout);
    const commands: Array<{ path: string; usage: string; flags: string[] }> = r.env.data.commands;
    const paths = commands.map((c) => c.path);
    assert.deepEqual(paths, [...paths].sort());
    const commit = commands.find((c) => c.path === 'commit')!;
    assert.deepEqual([...commit.flags].sort(), ['approval-quote', 'approved']);
    assert.ok(commit.usage.startsWith('commit '));
    assert.deepEqual(commands.find((c) => c.path === 'checkpoint show')!.flags, ['session']);
    assert.equal(sb.run(['help', '--json']).status, 0);
  });

  it('--human prints one usage line per command', () => {
    const count = sb.run(['help']).env.data.commands.length;
    const r = sb.run(['help', '--human']);
    assert.equal(r.status, 0);
    const lines = r.stdout.trimEnd().split('\n');
    assert.equal(lines.length, count);
    assert.ok(lines.every((l) => l.startsWith('principles ')));
    assert.ok(lines.includes(`principles commit <D-token> --approved [--approval-quote "<user's words>"]`));
  });
});

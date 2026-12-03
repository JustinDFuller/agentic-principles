import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Sandbox } from '../cli/harness.ts';

describe('the CLI path in rendered commands', () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = new Sandbox();
    sb.init();
  });
  afterEach(() => sb.cleanup());

  it('a plugin root with a space is single-quoted in the session-start context', () => {
    const dir = join(sb.root, 'plugin dir');
    mkdirSync(dir);
    const r = sb.hook('session-start', { session_id: 'sess-1', source: 'startup' }, { CLAUDE_PLUGIN_ROOT: dir });
    assert.equal(r.status, 0);
    const context = JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
    assert.ok(context.includes(`'${dir}/principles'`), context);
  });
});

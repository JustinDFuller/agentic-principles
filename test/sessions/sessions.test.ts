import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attendedFromEnv } from '../../src/sessions/sessions.ts';

test('attendedFromEnv reads the Claude Code session environment', () => {
  assert.equal(attendedFromEnv({}), true);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_SESSION_ATTENDED: '0' }), false);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), true);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), false);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_ENTRYPOINT: 'cli' }), true);
});

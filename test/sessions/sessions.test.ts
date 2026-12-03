import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionTag } from '../../src/records/ids.ts';
import { attendedFromEnv } from '../../src/sessions/sessions.ts';

test('attendedFromEnv reads the Claude Code session environment', () => {
  assert.equal(attendedFromEnv({}), true);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_SESSION_ATTENDED: '0' }), false);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), true);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), false);
  assert.equal(attendedFromEnv({ CLAUDE_CODE_ENTRYPOINT: 'cli' }), true);
});

test('the same harness session always gets the same tag', () => {
  assert.equal(sessionTag('harness-1'), sessionTag('harness-1'));
  assert.notEqual(sessionTag('harness-1'), sessionTag('harness-2'));
  assert.match(sessionTag('harness-1'), /^S-[0-9A-HJKMNP-TV-Z]{7}$/);
});

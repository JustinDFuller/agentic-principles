import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { join } from 'node:path';
import { JsonIndexBackend } from '../../src/store/backends/json-index.ts';
import { PrinciplesError } from '../../src/foundation/errors.ts';
import { cleanup, FAKE_NOW, makeStore, principle, tmpDir } from '../helpers.ts';

let root: string;

beforeEach(() => {
  process.env.PRINCIPLES_FAKE_NOW = FAKE_NOW;
  root = tmpDir();
  makeStore(join(root, 'store'));
});
afterEach(() => cleanup(root));

test('is read-only', () => {
  const index = new JsonIndexBackend({ path: join(root, 'cache', 'index-user.json'), scope: { level: 'user', key: 'local' } });
  assert.equal(index.describe().role, 'index');
  assert.throws(() => index.put({ kind: 'principle', entity: principle() }, null), (e) => e instanceof PrinciplesError && e.code === 'E_READ_ONLY');
  assert.throws(() => index.append('ledger', []), (e) => e instanceof PrinciplesError && e.code === 'E_READ_ONLY');
  assert.deepEqual(index.list('principle'), []);
});

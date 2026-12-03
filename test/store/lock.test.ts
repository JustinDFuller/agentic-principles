import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, tmpDir } from '../helpers.ts';
import { withLock, withStoreLocks } from '../../src/store/lock.ts';
import { PrinciplesError } from '../../src/foundation/errors.ts';

const OTHER = 'other-host.example:4242:0123456789abcdef:2026-11-29T12:00:00.000Z';

describe('the lock module', () => {
  let root: string;
  let store: string;
  beforeEach(() => {
    root = tmpDir();
    store = join(root, 'store');
    mkdirSync(store, { recursive: true });
  });
  afterEach(() => cleanup(root));

  it('release leaves a lock that now holds someone else\'s token alone', () => {
    const lock = join(store, '.principles.lock');
    withLock('store', store, () => {
      writeFileSync(lock, OTHER);
    });
    assert.equal(existsSync(lock), true);
    assert.equal(readFileSync(lock, 'utf8'), OTHER);
  });

  it('a failing body propagates its own error and still releases the lock', () => {
    const lock = join(store, '.principles.lock');
    assert.throws(
      () =>
        withLock('store', store, () => {
          throw new PrinciplesError('E_INVALID', 'the body failed');
        }),
      (e: unknown) => e instanceof PrinciplesError && e.code === 'E_INVALID' && e.message === 'the body failed',
    );
    assert.equal(existsSync(lock), false);
  });

  it('a lock file that disappears during the body is not an error at release', () => {
    const lock = join(store, '.principles.lock');
    assert.equal(
      withLock('store', store, () => {
        unlinkSync(lock);
        return 'done';
      }),
      'done',
    );
  });

  it('nested locks on the same directory re-enter without waiting', () => {
    assert.equal(
      withLock('store', store, () => withLock('store', store, () => 'inner')),
      'inner',
    );
    assert.equal(existsSync(join(store, '.principles.lock')), false);
  });

  it('withStoreLocks takes the lower store id first: a held later lock is never touched', () => {
    const early = join(root, 'early');
    const late = join(root, 'late');
    mkdirSync(early, { recursive: true });
    mkdirSync(late, { recursive: true });
    writeFileSync(join(early, '.principles.lock'), OTHER);
    const before = statSync(late).mtimeMs;
    assert.throws(
      () =>
        withStoreLocks(
          [
            { storeId: 'st_BBBBBBBB', root: late },
            { storeId: 'st_AAAAAAAA', root: early },
          ],
          () => 'never',
        ),
      (e: unknown) => e instanceof PrinciplesError && e.code === 'E_LOCKED',
    );
    assert.equal(statSync(late).mtimeMs, before);
    assert.equal(existsSync(join(late, '.principles.lock')), false);
  });
});

import { randomBytes } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { PrinciplesError } from '../foundation/errors.ts';
import { LOCK_MESSAGES } from '../vocabulary/vocabulary.ts';
import type { Paths } from './config.ts';

export type LockKind = 'store' | 'state' | 'config';

export interface StoreRoot {
  storeId: string;
  root: string;
}

interface Seen {
  content: string;
  mtimeMs: number;
}

interface Holder {
  host: string;
  pid: number;
}

const LOCK_FILES: Record<LockKind, string> = { store: '.principles.lock', state: '.state.lock', config: '.config.lock' };
const LEFTOVER_RE = /^\.(?:principles|state|config)\.lock(?:\.break\.tmp-[0-9a-f]+|\.break|\.tmp-[0-9a-f]+)$/;
const TOKEN_RE = /^([^:]+):(\d+):[0-9a-f]+:.+$/;
const DEFAULT_DEADLINE_MS = 5000;
const RETRY_MS = 50;

export const LOCK_IGNORE_PATTERN = '.principles.lock*';
export const STALE_AFTER_MS = 10 * 60 * 1000;
const BREAK_STALE_AFTER_MS = 10 * 1000;

let deadlineMs = DEFAULT_DEADLINE_MS;
const heldHere = new Set<string>();

export function setLockDeadline(ms: number): void {
  deadlineMs = ms;
}

export function isLockLeftover(name: string): boolean {
  return LEFTOVER_RE.test(name);
}

function errnoCode(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException).code;
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function parseHolder(content: string): Holder | null {
  const m = TOKEN_RE.exec(content);
  if (m === null) return null;
  const pid = Number(m[2]);
  return Number.isSafeInteger(pid) && pid > 0 ? { host: m[1]!, pid } : null;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errnoCode(e) !== 'ESRCH';
  }
}

function isStale(seen: Seen, maxAgeMs: number): boolean {
  const holder = parseHolder(seen.content);
  if (holder === null) return true;
  if (Date.now() - seen.mtimeMs > maxAgeMs) return true;
  return holder.host === hostname() && !pidAlive(holder.pid);
}

function observe(path: string): Seen | null {
  let st;
  try {
    st = lstatSync(path);
  } catch (e) {
    if (errnoCode(e) === 'ENOENT') return null;
    throw e;
  }
  if (!st.isFile()) throw new PrinciplesError('E_STORE_INVARIANT', LOCK_MESSAGES.notRegular(path), { hint: LOCK_MESSAGES.notRegularHint });
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch (e) {
    if (errnoCode(e) === 'ENOENT') return null;
    throw e;
  }
  return { content, mtimeMs: st.mtimeMs };
}

function unlinkIfPresent(path: string): void {
  try {
    unlinkSync(path);
  } catch (e) {
    if (errnoCode(e) !== 'ENOENT') throw e;
  }
}

function linkExclusive(path: string, token: string, nonce: string): boolean {
  const tmp = `${path}.tmp-${nonce}`;
  writeFileSync(tmp, token, { flag: 'wx' });
  try {
    linkSync(tmp, path);
    return true;
  } catch (e) {
    if (errnoCode(e) === 'EEXIST') return false;
    throw new PrinciplesError('E_STORE_INVARIANT', LOCK_MESSAGES.noHardLinks(dirname(path)), { hint: LOCK_MESSAGES.noHardLinksHint });
  } finally {
    unlinkIfPresent(tmp);
  }
}

function lockedError(what: string, path: string, seen: Seen | null): PrinciplesError {
  const holder = seen === null ? null : parseHolder(seen.content);
  return new PrinciplesError('E_LOCKED', LOCK_MESSAGES.held(what, holder), {
    hint: LOCK_MESSAGES.lockedHint(path),
    details: holder === null ? {} : { holder_host: holder.host, holder_pid: holder.pid },
  });
}

function release(path: string, token: string): void {
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch {
    return;
  }
  if (content !== token) return;
  try {
    unlinkSync(path);
  } catch {
    return;
  }
}

function acquireBreak(path: string, deadline: number, what: string): string {
  const nonce = randomBytes(8).toString('hex');
  const token = `${hostname()}:${process.pid}:${nonce}:${new Date().toISOString()}`;
  for (;;) {
    if (linkExclusive(path, token, nonce)) return token;
    const seen = observe(path);
    if (seen !== null && isStale(seen, BREAK_STALE_AFTER_MS)) {
      const again = observe(path);
      if (again !== null && again.content === seen.content) unlinkIfPresent(path);
      continue;
    }
    if (seen !== null) sleep(RETRY_MS);
    if (Date.now() >= deadline) throw lockedError(what, path, seen);
  }
}

function breakStale(path: string, stale: string, deadline: number, what: string): void {
  const brk = `${path}.break`;
  const token = acquireBreak(brk, deadline, what);
  try {
    const current = observe(path);
    if (current !== null && current.content === stale && isStale(current, STALE_AFTER_MS)) unlinkIfPresent(path);
  } finally {
    release(brk, token);
  }
}

function acquire(path: string, deadline: number, what: string): string {
  const nonce = randomBytes(8).toString('hex');
  const token = `${hostname()}:${process.pid}:${nonce}:${new Date().toISOString()}`;
  for (;;) {
    if (linkExclusive(path, token, nonce)) return token;
    const seen = observe(path);
    if (seen !== null && isStale(seen, STALE_AFTER_MS)) breakStale(path, seen.content, deadline, what);
    else if (seen !== null) sleep(RETRY_MS);
    if (Date.now() >= deadline) throw lockedError(what, path, seen);
  }
}

export function withLock<T>(kind: LockKind, dir: string, fn: () => T): T {
  const path = join(dir, LOCK_FILES[kind]);
  if (heldHere.has(path)) return fn();
  mkdirSync(dir, { recursive: true });
  const token = acquire(path, Date.now() + deadlineMs, LOCK_MESSAGES.targets[kind]);
  heldHere.add(path);
  try {
    return fn();
  } finally {
    heldHere.delete(path);
    release(path, token);
  }
}

export function withStoreLocks<T>(stores: readonly StoreRoot[], fn: () => T): T {
  const ordered = [...stores].sort((a, b) => (a.storeId < b.storeId ? -1 : a.storeId > b.storeId ? 1 : 0));
  const enter = (i: number): T => (i === ordered.length ? fn() : withLock('store', ordered[i]!.root, () => enter(i + 1)));
  return enter(0);
}

export function withStateLock<T>(paths: Paths, fn: () => T): T {
  return withLock('state', paths.stateDir, fn);
}

export function withConfigLock<T>(paths: Paths, fn: () => T): T {
  return withLock('config', paths.home, fn);
}

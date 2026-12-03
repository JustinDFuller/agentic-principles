import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PrinciplesError } from '../foundation/errors.ts';
import { STORE_MESSAGES } from '../vocabulary/vocabulary.ts';
import type { Paths } from './config.ts';

const RETRY_MS = 50;
const TIMEOUT_MS = 5000;

function errorCode(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException).code;
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function lockPathOf(paths: Paths, storeId: string): string {
  return join(paths.stateDir, 'locks', `${storeId}.lock`);
}

function tryCreate(path: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, 'wx');
  } catch (e) {
    if (errorCode(e) === 'EEXIST') return false;
    throw e;
  }
  try {
    writeSync(fd, String(process.pid));
  } finally {
    closeSync(fd);
  }
  return true;
}

function readHolder(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    if (errorCode(e) === 'ENOENT') return null;
    throw e;
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (errorCode(e) === 'ESRCH') return false;
    if (errorCode(e) === 'EPERM') return true;
    throw e;
  }
}

function removeStale(path: string, holder: string): void {
  if (readHolder(path) !== holder) return;
  try {
    unlinkSync(path);
  } catch (e) {
    if (errorCode(e) !== 'ENOENT') throw e;
  }
}

function acquire(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    if (tryCreate(path)) return;
    const holder = readHolder(path);
    if (holder === null) continue;
    const pid = Number(holder);
    if (Number.isInteger(pid) && pid > 0 && !isRunning(pid)) {
      removeStale(path, holder);
      continue;
    }
    if (Date.now() >= deadline) {
      throw new PrinciplesError('E_LOCKED', STORE_MESSAGES.locked(holder), { hint: STORE_MESSAGES.lockedHint(path) });
    }
    sleep(RETRY_MS);
  }
}

export function withStoreLock<T>(paths: Paths, storeId: string, fn: () => T): T {
  const path = lockPathOf(paths, storeId);
  acquire(path);
  try {
    return fn();
  } finally {
    unlinkSync(path);
  }
}

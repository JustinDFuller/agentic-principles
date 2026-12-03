import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '../foundation/atomic.ts';
import { now } from '../foundation/clock.ts';
import type { Paths } from '../store/config.ts';
import { withStateLock } from '../store/lock.ts';
import { PrinciplesError, parseStateJson } from '../foundation/errors.ts';
import { SESSION_MESSAGES } from '../vocabulary/vocabulary.ts';

export type SessionSource = 'startup' | 'resume' | 'clear' | 'compact';

export interface ConflictEntry {
  a: string;
  b: string;
  turn: number;
  at: string;
}

export interface Session {
  session: string;
  started_at: string;
  turn_started_at: string;
  turn: number;
  injected: string[];
  last_checkpoint_shown_at?: string;
  last_checkpoint_action_id?: string;
  conflicts?: ConflictEntry[];
  pairs?: Record<string, string>;
  attended?: boolean;
}

function pathOf(paths: Paths, tag: string): string {
  return join(paths.sessionsDir, `${tag}.json`);
}

function save(paths: Paths, s: Session): Session {
  writeFileAtomic(pathOf(paths, s.session), `${JSON.stringify(s, null, 2)}\n`);
  return s;
}

export function loadSession(paths: Paths, tag: string): Session | null {
  const p = pathOf(paths, tag);
  if (!existsSync(p)) return null;
  return parseStateJson(p, readFileSync(p, 'utf8')) as Session;
}

function fresh(tag: string): Session {
  const at = now();
  return { session: tag, started_at: at, turn_started_at: at, turn: 0, injected: [] };
}

const PAIR_MEMORY = 100;

export function lineDigest(line: string): string {
  return createHash('sha256').update(line).digest('hex').slice(0, 12);
}

export function startSession(paths: Paths, tag: string, source: SessionSource, attended: boolean): Session {
  return withStateLock(paths, () => {
    const existing = loadSession(paths, tag);
    if (existing === null) return save(paths, { ...fresh(tag), attended });
    const forgets = source === 'compact' || source === 'clear';
    const kept = forgets ? { ...existing, injected: [], pairs: {} } : existing;
    return save(paths, { ...kept, attended });
  });
}

export function attendedFromEnv(env: NodeJS.ProcessEnv): boolean {
  if (env.CLAUDE_CODE_SESSION_ATTENDED === '0') return false;
  if (env.CLAUDE_CODE_SESSION_ATTENDED === '1') return true;
  return env.CLAUDE_CODE_ENTRYPOINT !== 'sdk-cli';
}

export function assertCanApprove(paths: Paths, tag: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  const s = tag === undefined ? null : loadSession(paths, tag);
  if (env.CLAUDE_CODE_SESSION_ATTENDED === '0' || s?.attended === false) {
    throw new PrinciplesError('E_NEEDS_USER', SESSION_MESSAGES.unattended, { hint: SESSION_MESSAGES.unattendedHint });
  }
}

export function ensureSession(paths: Paths, tag: string): Session {
  return withStateLock(paths, () => loadSession(paths, tag) ?? save(paths, fresh(tag)));
}

export function beginTurn(paths: Paths, tag: string): Session {
  return withStateLock(paths, () => {
    const s = ensureSession(paths, tag);
    return save(paths, { ...s, turn: s.turn + 1, turn_started_at: now() });
  });
}

export function markInjected(paths: Paths, tag: string, ids: string[]): Session {
  return withStateLock(paths, () => {
    const s = ensureSession(paths, tag);
    const injected = [...s.injected];
    for (const id of ids) if (!injected.includes(id)) injected.push(id);
    return save(paths, { ...s, injected });
  });
}

export function markCheckpointShown(paths: Paths, tag: string): Session {
  return withStateLock(paths, () => {
    const s = ensureSession(paths, tag);
    return save(paths, { ...s, last_checkpoint_shown_at: now() });
  });
}

export function markCheckpointAction(paths: Paths, tag: string, checkpointId: string): Session {
  return withStateLock(paths, () => {
    const s = ensureSession(paths, tag);
    return save(paths, { ...s, last_checkpoint_action_id: checkpointId });
  });
}

const samePair = (c: Pick<ConflictEntry, 'a' | 'b'>, a: string, b: string): boolean => (c.a === a && c.b === b) || (c.a === b && c.b === a);

export function markPairLines(paths: Paths, tag: string, lines: Record<string, string>): Session {
  return withStateLock(paths, () => {
    const s = ensureSession(paths, tag);
    const pairs: Record<string, string> = { ...(s.pairs ?? {}) };
    for (const [key, line] of Object.entries(lines)) {
      delete pairs[key];
      pairs[key] = lineDigest(line);
    }
    for (const key of Object.keys(pairs).slice(0, Math.max(0, Object.keys(pairs).length - PAIR_MEMORY))) delete pairs[key];
    return save(paths, { ...s, pairs });
  });
}

export function recordConflict(paths: Paths, tag: string, a: string, b: string): Session {
  return withStateLock(paths, () => {
    const s = ensureSession(paths, tag);
    const rest = (s.conflicts ?? []).filter((c) => !samePair(c, a, b));
    return save(paths, { ...s, conflicts: [...rest, { a, b, turn: s.turn, at: now() }] });
  });
}

export function clearConflict(paths: Paths, tag: string, a: string, b: string): void {
  withStateLock(paths, () => {
    const s = loadSession(paths, tag);
    if (s === null || s.conflicts === undefined || !s.conflicts.some((c) => samePair(c, a, b))) return;
    save(paths, { ...s, conflicts: s.conflicts.filter((c) => !samePair(c, a, b)) });
  });
}

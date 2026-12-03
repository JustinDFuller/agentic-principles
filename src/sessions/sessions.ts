import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '../foundation/atomic.ts';
import { now } from '../foundation/clock.ts';
import type { Paths } from '../store/config.ts';

// Per-session bookkeeping in the state dir: the turn counter, which
// principles were already injected, and when a checkpoint was last shown.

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
  last_checkpoint_action_at?: string;
  conflicts?: ConflictEntry[];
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
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as Session;
  } catch {
    return null; // damaged bookkeeping is the same as none
  }
}

function fresh(tag: string): Session {
  const at = now();
  return { session: tag, started_at: at, turn_started_at: at, turn: 0, injected: [] };
}

// Creates the session, or after a compaction forgets what was injected (the
// model no longer has it in context). Any other source leaves it as it is.
export function startSession(paths: Paths, tag: string, source: SessionSource, attended?: boolean): Session {
  const existing = loadSession(paths, tag);
  if (existing === null) return save(paths, { ...fresh(tag), ...(attended !== undefined ? { attended } : {}) });
  if (source === 'compact') return save(paths, { ...existing, injected: [], ...(attended !== undefined ? { attended } : {}) });
  return existing;
}

// Claude Code sets CLAUDE_CODE_SESSION_ATTENDED=0 for unattended runs (claude -p, SDK) and
// CLAUDE_CODE_ENTRYPOINT=sdk-cli for print/SDK mode. Explicit ATTENDED wins; otherwise
// sdk-cli counts as unattended; anything else counts as attended.
export function attendedFromEnv(env: NodeJS.ProcessEnv): boolean {
  if (env.CLAUDE_CODE_SESSION_ATTENDED === '0') return false;
  if (env.CLAUDE_CODE_SESSION_ATTENDED === '1') return true;
  return env.CLAUDE_CODE_ENTRYPOINT !== 'sdk-cli';
}

// A hook may fire before SessionStart did (or its file was cleaned up), so
// every writer creates the session lazily.
export function ensureSession(paths: Paths, tag: string): Session {
  return loadSession(paths, tag) ?? save(paths, fresh(tag));
}

export function beginTurn(paths: Paths, tag: string): Session {
  const s = ensureSession(paths, tag);
  return save(paths, { ...s, turn: s.turn + 1, turn_started_at: now() });
}

export function markInjected(paths: Paths, tag: string, ids: string[]): Session {
  const s = ensureSession(paths, tag);
  const injected = [...s.injected];
  for (const id of ids) if (!injected.includes(id)) injected.push(id);
  return save(paths, { ...s, injected });
}

export function markCheckpointShown(paths: Paths, tag: string): Session {
  const s = ensureSession(paths, tag);
  return save(paths, { ...s, last_checkpoint_shown_at: now() });
}

// Commit, correct or defer: the checkpoint was acted on this turn.
export function markCheckpointAction(paths: Paths, tag: string): Session {
  const s = ensureSession(paths, tag);
  return save(paths, { ...s, last_checkpoint_action_at: now() });
}

const samePair = (c: Pick<ConflictEntry, 'a' | 'b'>, a: string, b: string): boolean => (c.a === a && c.b === b) || (c.a === b && c.b === a);

// Remembers a conflict the user has not settled yet, so the Stop hook can
// check the reply shows its Conflict line. Recording the same pair again
// refreshes it for the current turn.
export function recordConflict(paths: Paths, tag: string, a: string, b: string): Session {
  const s = ensureSession(paths, tag);
  const rest = (s.conflicts ?? []).filter((c) => !samePair(c, a, b));
  return save(paths, { ...s, conflicts: [...rest, { a, b, turn: s.turn, at: now() }] });
}

export function clearConflict(paths: Paths, tag: string, a: string, b: string): void {
  const s = loadSession(paths, tag);
  if (s === null || s.conflicts === undefined || !s.conflicts.some((c) => samePair(c, a, b))) return;
  save(paths, { ...s, conflicts: s.conflicts.filter((c) => !samePair(c, a, b)) });
}

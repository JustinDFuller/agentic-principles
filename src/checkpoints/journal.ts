import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '../foundation/atomic.ts';
import { now } from '../foundation/clock.ts';
import { getSetting } from '../settings/settings.ts';
import type { Config, Paths } from '../store/config.ts';
import type { Registry } from '../store/registry.ts';
import { ensureSession } from '../sessions/sessions.ts';

// The journal is internal bookkeeping: one JSONL file per session of the
// principle uses the agent reported. Only a reviewed use reaches the ledger
// (P-D, R7); stable uses are logged at once because they need no review.

export type ReviewKind = 'needed' | 'auto';
export type EntryStatus = 'unreviewed' | 'confirmed' | 'corrected' | 'held' | 'discarded';

export interface JournalEntry {
  type: 'applied';
  at: string;
  session: string;
  turn: number;
  id: string;
  mv: number;
  maturity: string;
  strength: string;
  where?: string;
  review: ReviewKind;
  status: EntryStatus;
}

// v1 has only user scope, so every ledger event goes to its primary.
export const LEDGER_LEVEL = 'user';

function pathOf(paths: Paths, tag: string): string {
  return join(paths.journalDir, `${tag}.jsonl`);
}

export function readJournal(paths: Paths, tag: string): JournalEntry[] {
  const p = pathOf(paths, tag);
  if (!existsSync(p)) return [];
  const out: JournalEntry[] = [];
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    try {
      out.push(JSON.parse(line) as JournalEntry);
    } catch {
      // a torn line is bookkeeping noise
    }
  }
  return out;
}

export function writeJournal(paths: Paths, tag: string, entries: JournalEntry[]): void {
  writeFileAtomic(pathOf(paths, tag), entries.map((e) => `${JSON.stringify(e)}\n`).join(''));
}

export function journalSessions(paths: Paths): string[] {
  if (!existsSync(paths.journalDir)) return [];
  return readdirSync(paths.journalDir)
    .filter((n) => /^S-[0-9A-Z]{7}\.jsonl$/.test(n))
    .map((n) => n.slice(0, -'.jsonl'.length))
    .sort();
}

// Rewrites one session's journal, changing the entries `change` returns a new
// status for. Returns how many changed.
export function updateStatuses(paths: Paths, tag: string, change: (e: JournalEntry) => EntryStatus | undefined): number {
  const entries = readJournal(paths, tag);
  let n = 0;
  const next = entries.map((e) => {
    const status = change(e);
    if (status === undefined || status === e.status) return e;
    n++;
    return { ...e, status };
  });
  if (n > 0) writeJournal(paths, tag, next);
  return n;
}

// Unreviewed or held entries, for one session or all of them.
export function pendingEntries(paths: Paths, tag?: string): JournalEntry[] {
  const tags = tag === undefined ? journalSessions(paths) : [tag];
  return tags.flatMap((t) => readJournal(paths, t)).filter((e) => e.status === 'unreviewed' || e.status === 'held');
}

export function reviewFor(config: Pick<Config, 'profile' | 'settings'>, maturity: string): ReviewKind {
  const rule = String(getSetting(config, 'checkpoint.review'));
  if (rule === 'by_maturity') return maturity === 'stable' ? 'auto' : 'needed';
  return 'needed'; // all, session_end
}

export interface RecordResult {
  recorded: Array<{ id: string; maturity: string; review: ReviewKind }>;
  skipped: Array<{ id: string; reason: string }>;
  auto_logged: number;
  warnings: string[];
}

export function recordApplied(
  registry: Registry,
  config: Pick<Config, 'profile' | 'settings'>,
  paths: Paths,
  tag: string,
  ids: string[],
  where?: string,
): RecordResult {
  const session = ensureSession(paths, tag);
  const existing = readJournal(paths, tag);
  const seen = new Set(existing.map((e) => e.id));
  const result: RecordResult = { recorded: [], skipped: [], auto_logged: 0, warnings: [] };
  const added: JournalEntry[] = [];
  const events: Array<{ at: string; session: string; id: string; mv: number; outcome: 'unchallenged' }> = [];
  const at = now();

  const skip = (id: string, reason: string): void => {
    result.skipped.push({ id, reason });
    result.warnings.push(`${id}: ${reason}`);
  };

  for (const input of ids) {
    let rec;
    try {
      rec = registry.get(input);
    } catch {
      skip(input, 'no such principle');
      continue;
    }
    const id = String(rec.entity.id);
    if (rec.kind !== 'principle') {
      skip(id, 'not a principle');
      continue;
    }
    if (rec.entity.status !== 'active' || !rec.valid) {
      skip(id, `not an active principle (${String(rec.entity.status)})`);
      continue;
    }
    if (seen.has(id)) {
      result.skipped.push({ id, reason: 'already recorded this session' });
      continue;
    }
    seen.add(id);
    const maturity = String(rec.entity.maturity);
    const mv = Number(rec.entity.meaning_version);
    const review = reviewFor(config, maturity);
    const entry: JournalEntry = {
      type: 'applied',
      at,
      session: tag,
      turn: session.turn,
      id,
      mv,
      maturity,
      strength: String(rec.entity.strength),
      ...(where !== undefined && where !== '' ? { where } : {}),
      review,
      status: review === 'auto' ? 'confirmed' : 'unreviewed',
    };
    added.push(entry);
    result.recorded.push({ id, maturity, review });
    if (review === 'auto') events.push({ at, session: tag, id, mv, outcome: 'unchallenged' });
  }

  // Ledger first: a crash between the two leaves an unrecorded use, never a
  // journal entry claiming a ledger event that does not exist.
  if (events.length > 0) registry.appendLedger(LEDGER_LEVEL, events);
  result.auto_logged = events.length;
  if (added.length > 0) writeJournal(paths, tag, [...existing, ...added]);
  return result;
}

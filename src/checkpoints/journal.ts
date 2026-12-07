import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '../foundation/atomic.ts';
import { now } from '../foundation/clock.ts';
import { PrinciplesError, stateDamaged } from '../foundation/errors.ts';
import { getSetting } from '../settings/settings.ts';
import { flat, truncate } from '../vocabulary/vocabulary.ts';
import type { Config, Paths } from '../store/config.ts';
import type { Registry, ResolvedRecord } from '../store/registry.ts';
import { ensureSession, type MeaningSnapshot } from '../sessions/sessions.ts';
import { withStateLock, withStoreLocks } from '../store/lock.ts';

export type ReviewKind = 'needed' | 'auto' | 'deferred';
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
  statement: string;
  where?: string;
  request?: string;
  automated?: boolean;
  passage?: string;
  effect?: string;
  rationale?: string;
  review: ReviewKind;
  status: EntryStatus;
}

export interface AppliedContext {
  request?: string;
  automated?: boolean;
  passages?: Record<string, string>;
  effects?: Record<string, string>;
}

const RATIONALE_MAX = 300;

export const LEDGER_LEVEL = 'user';

const REVIEW_KINDS = ['needed', 'auto', 'deferred'] as const;
const ENTRY_STATUSES = ['unreviewed', 'confirmed', 'corrected', 'held', 'discarded'] as const;

function isJournalEntry(v: unknown): v is JournalEntry {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const e = v as Record<string, unknown>;
  return (
    e.type === 'applied' &&
    ['at', 'session', 'id', 'maturity', 'strength', 'statement'].every((k) => typeof e[k] === 'string') &&
    typeof e.turn === 'number' &&
    typeof e.mv === 'number' &&
    (REVIEW_KINDS as readonly unknown[]).includes(e.review) &&
    (ENTRY_STATUSES as readonly unknown[]).includes(e.status) &&
    ['where', 'request', 'passage', 'effect', 'rationale'].every((k) => e[k] === undefined || typeof e[k] === 'string') &&
    (e.automated === undefined || typeof e.automated === 'boolean')
  );
}

export function journalPath(paths: Paths, tag: string): string {
  return join(paths.journalDir, `${tag}.jsonl`);
}

export function readJournal(paths: Paths, tag: string): JournalEntry[] {
  const p = journalPath(paths, tag);
  if (!existsSync(p)) return [];
  const out: JournalEntry[] = [];
  readFileSync(p, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (line.trim() === '') return;
      let v: unknown;
      try {
        v = JSON.parse(line);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        throw stateDamaged(p, `line ${i + 1} does not parse`);
      }
      if (!isJournalEntry(v)) throw stateDamaged(p, `line ${i + 1} is not a journal entry`);
      out.push(v);
    });
  return out;
}

export function writeJournal(paths: Paths, tag: string, entries: JournalEntry[]): void {
  writeFileAtomic(journalPath(paths, tag), entries.map((e) => `${JSON.stringify(e)}\n`).join(''));
}

export function journalSessions(paths: Paths): string[] {
  if (!existsSync(paths.journalDir)) return [];
  return readdirSync(paths.journalDir)
    .filter((n) => /^S-[0-9A-Z]{7}\.jsonl$/.test(n))
    .map((n) => n.slice(0, -'.jsonl'.length))
    .sort();
}

export function updateStatuses(paths: Paths, tag: string, change: (e: JournalEntry) => EntryStatus | undefined): number {
  return withStateLock(paths, () => {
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
  });
}

export function isPending(e: JournalEntry): boolean {
  return e.status === 'held' || (e.status === 'unreviewed' && e.review !== 'deferred');
}

export function pendingEntries(paths: Paths, tag?: string): JournalEntry[] {
  const tags = tag === undefined ? journalSessions(paths) : [tag];
  return tags.flatMap((t) => readJournal(paths, t)).filter(isPending);
}

export function reviewFor(config: Pick<Config, 'profile' | 'settings'>, maturity: string): ReviewKind {
  const rule = String(getSetting(config, 'checkpoint.review'));
  if (rule === 'session_end') return 'deferred';
  if (rule === 'by_maturity') return maturity === 'stable' ? 'auto' : 'needed';
  return 'needed';
}

export interface RecordResult {
  recorded: Array<{ id: string; maturity: string; review: ReviewKind }>;
  already_recorded: string[];
  auto_logged: number;
}

function activePrinciple(registry: Registry, input: string): ResolvedRecord | null {
  const rec = registry.find(input, { followMerges: false });
  return rec !== null && rec.kind === 'principle' && rec.entity.status === 'active' ? rec : null;
}

export function partitionActive(registry: Registry, ids: string[]): { active: string[]; inactive: string[] } {
  const active: string[] = [];
  const inactive: string[] = [];
  for (const input of ids) (activePrinciple(registry, input) === null ? inactive : active).push(input);
  return { active, inactive };
}

export function recordApplied(
  registry: Registry,
  config: Pick<Config, 'profile' | 'settings'>,
  paths: Paths,
  tag: string,
  ids: string[],
  where?: string,
  snapshots?: Record<string, MeaningSnapshot>,
  context?: AppliedContext,
): RecordResult {
  const { inactive } = partitionActive(registry, ids);
  if (inactive.length > 0) {
    throw new PrinciplesError('E_NOT_FOUND', `Not active principles: ${inactive.join(', ')}`, {
      hint: 'Cite only principle ids from the injected cards or principles list',
    });
  }
  const principles = ids.flatMap((input) => {
    const rec = activePrinciple(registry, input);
    return rec === null ? [] : [rec];
  });
  const injectedOf = (rec: ResolvedRecord): MeaningSnapshot | undefined => snapshots?.[String(rec.entity.id)];
  const maturityOf = (rec: ResolvedRecord): string => injectedOf(rec)?.maturity ?? String(rec.entity.maturity);

  const logsToLedger = principles.some((rec) => reviewFor(config, maturityOf(rec)) === 'auto');
  const stores = logsToLedger ? [registry.levelRoot(LEDGER_LEVEL)] : [];
  return withStoreLocks(stores, () =>
    withStateLock(paths, () => {
      const session = ensureSession(paths, tag);
      const existing = readJournal(paths, tag);
      const seen = new Set(existing.map((e) => e.id));
      const result: RecordResult = { recorded: [], already_recorded: [], auto_logged: 0 };
      const added: JournalEntry[] = [];
      const events: Array<{ at: string; session: string; id: string; mv: number; outcome: 'unchallenged' }> = [];
      const at = now();

      for (const rec of principles) {
        const id = String(rec.entity.id);
        if (seen.has(id)) {
          result.already_recorded.push(id);
          continue;
        }
        seen.add(id);
        const injected = injectedOf(rec);
        const maturity = maturityOf(rec);
        const strength = injected?.strength ?? String(rec.entity.strength);
        const mv = injected?.mv ?? Number(rec.entity.meaning_version);
        const statement = injected?.statement ?? String(rec.entity.statement);
        const review = reviewFor(config, maturity);
        const passage = context?.passages?.[id];
        const effect = context?.effects?.[id];
        const rationale = truncate(flat(String(rec.entity.rationale ?? '')), RATIONALE_MAX);
        const entry: JournalEntry = {
          type: 'applied',
          at,
          session: tag,
          turn: session.turn,
          id,
          mv,
          maturity,
          strength,
          statement,
          ...(where !== undefined && where !== '' ? { where } : {}),
          ...(context?.request ? { request: context.request } : {}),
          ...(context?.automated === true ? { automated: true } : {}),
          ...(passage ? { passage } : {}),
          ...(effect ? { effect } : {}),
          ...(rationale !== '' ? { rationale } : {}),
          review,
          status: review === 'auto' ? 'confirmed' : 'unreviewed',
        };
        added.push(entry);
        result.recorded.push({ id, maturity, review });
        if (review === 'auto') events.push({ at, session: tag, id, mv, outcome: 'unchallenged' });
      }

      if (events.length > 0) registry.appendLedger(LEDGER_LEVEL, events);
      result.auto_logged = events.length;
      if (added.length > 0) writeJournal(paths, tag, [...existing, ...added]);
      return result;
    }),
  );
}

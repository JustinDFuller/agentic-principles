import { createHash } from 'node:crypto';
import type { LedgerEvent } from '../store/backends/backend.ts';
import { now } from '../foundation/clock.ts';
import type { Config, Paths } from '../store/config.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import { LEDGER_LEVEL, isPending, journalPath, journalSessions, readJournal, updateStatuses, writeJournal, type JournalEntry } from './journal.ts';
import { maturityEvidence, thresholdsFrom, type Thresholds } from './maturity.ts';
import type { Registry } from '../store/registry.ts';
import { ensureSession, loadSession, markCheckpointShown } from '../sessions/sessions.ts';
import { withStateLock, withStoreLocks } from '../store/lock.ts';
import { getSetting } from '../settings/settings.ts';
import { CHECKPOINT_MESSAGES, CHECKPOINT_OPTIONS, renderCheckpoint } from '../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../foundation/yaml.ts';

export interface Ctx {
  paths: Paths;
  config: Config;
  registry: Registry;
}

export interface Promotion {
  id: string;
  from: string;
  to: string;
  confirmed: number;
  sessions: number;
  requires_save?: true;
}

export interface CheckpointEntry extends JournalEntry {
  statement: string;
}

export function neededEntries(paths: Paths, tag: string): JournalEntry[] {
  const held: JournalEntry[] = [];
  for (const t of journalSessions(paths)) {
    if (t === tag) continue;
    held.push(...readJournal(paths, t).filter((e) => e.status === 'held'));
  }
  const own = readJournal(paths, tag).filter(isPending);
  return [...held, ...own];
}

export function checkpointIdOf(entries: readonly JournalEntry[]): string {
  const keys = entries.map((e) => `${e.session}:${e.id}:${e.mv}`).sort();
  return createHash('sha256').update(keys.join('\n')).digest('hex').slice(0, 12);
}

export function assertCheckpoint(paths: Paths, tag: string, given: string | undefined): JournalEntry[] {
  if (given === undefined) {
    throw new PrinciplesError('E_USAGE', '--checkpoint <id> is required', {
      hint: 'Run principles checkpoint show --session <S-tag> and pass its data.checkpoint_id',
    });
  }
  const entries = neededEntries(paths, tag);
  if (given !== checkpointIdOf(entries)) {
    throw new PrinciplesError('E_VERSION_CONFLICT', 'The checkpoint changed since it was shown', {
      hint: 'Run principles checkpoint show again and ask the user about the new one',
    });
  }
  return entries;
}

function hasConfirmed(ledger: readonly LedgerEvent[], e: Pick<JournalEntry, 'session' | 'id' | 'mv'>): boolean {
  return ledger.some((l) => l.outcome === 'confirmed' && l.session === e.session && l.id === e.id && l.mv === e.mv);
}

function confirmEvents(entries: JournalEntry[], ledger: readonly LedgerEvent[], at: string): LedgerEvent[] {
  const out: LedgerEvent[] = [];
  for (const e of entries) {
    if (hasConfirmed(ledger, e) || hasConfirmed(out, e)) continue;
    out.push({ at, session: e.session, id: e.id, mv: e.mv, outcome: 'confirmed' });
  }
  return out;
}

function promotionsWith(registry: Registry, ledger: readonly LedgerEvent[], extra: LedgerEvent[], thresholds: Thresholds): Promotion[] {
  const all = [...ledger, ...extra];
  const out: Promotion[] = [];
  for (const r of registry.list('principle')) {
    if (r.entity.status !== 'active') continue;
    const ev = maturityEvidence(r.entity, all, thresholds);
    if (ev.eligible_for !== null) out.push({ id: String(r.entity.id), from: String(r.entity.maturity), to: ev.eligible_for, confirmed: ev.confirmed, sessions: ev.sessions });
  }
  return out;
}

export interface CheckpointData {
  due: boolean;
  checkpoint_id: string;
  text: string;
  entries: CheckpointEntry[];
  auto_logged_count: number;
  promotions: Promotion[];
  firming_offers: string[];
  options: readonly string[];
}

export function buildCheckpoint(ctx: Ctx, tag: string, opts: { markShown?: boolean } = {}): CheckpointData {
  const { paths, config, registry } = ctx;
  const session = ensureSession(paths, tag);
  const needed = neededEntries(paths, tag);
  const missing = needed.filter((e) => registry.find(e.id) === null);
  if (missing.length > 0) {
    const ids = [...new Set(missing.map((e) => e.id))];
    const files = [...new Set(missing.map((e) => journalPath(paths, e.session)))];
    throw new PrinciplesError('E_NOT_FOUND', `The journal names principles that are not in the store: ${ids.join(', ')} (journal: ${files.join(', ')})`, {
      hint: 'Restore those principles, or delete the journal file(s) named above; they hold only internal bookkeeping',
    });
  }
  const statements = new Map<string, string>();
  for (const id of new Set(needed.map((e) => e.id))) statements.set(id, String(registry.get(id).entity.statement));
  const entries: CheckpointEntry[] = needed.map((e) => ({ ...e, statement: statements.get(e.id)! }));
  const autoLogged = readJournal(paths, tag).filter((e) => e.review === 'auto').length;

  const ledger = registry.readLedger();
  const thresholds = thresholdsFrom(config);
  const assumed = confirmEvents(needed, ledger, now());
  const ledgerOnly = new Set(promotionsWith(registry, ledger, [], thresholds).map((p) => p.id));
  const promotions: Promotion[] = promotionsWith(registry, ledger, assumed, thresholds).map((p) => (ledgerOnly.has(p.id) ? p : { ...p, requires_save: true }));
  const firming = String(getSetting(config, 'strength.firming'));
  const firmingOffers = promotions.filter((p) => (firming === 'at_stable' ? p.to === 'stable' : firming === 'at_tested' ? p.to === 'tested' : false)).map((p) => p.id);

  const text = renderCheckpoint({
    entries: entries.map((e) => ({ id: e.id, maturity: e.maturity, statement: e.statement, ...(e.where !== undefined ? { where: e.where } : {}) })),
    sinceLastReview: entries.some((e) => e.session !== tag || e.turn < session.turn),
    autoLogged,
    promotions: promotions.map((p) => ({ id: p.id, confirmed: p.confirmed, to: p.to, requiresSave: p.requires_save === true })),
    firmingOffers,
    heldFromEarlierSessions: entries.filter((e) => e.session !== tag).length,
  });
  if (opts.markShown !== false) markCheckpointShown(paths, tag);
  return {
    due: entries.length > 0 || promotions.length > 0,
    checkpoint_id: checkpointIdOf(needed),
    text,
    entries,
    auto_logged_count: autoLogged,
    promotions,
    firming_offers: firmingOffers,
    options: CHECKPOINT_OPTIONS,
  };
}

function raiseMaturity(registry: Registry, id: string, to: 'workshop' | 'tested' | 'stable', summary: string): number {
  const rec = registry.get(id);
  const at = now();
  const version = rec.version + 1;
  const next: YamlMap = {
    ...structuredClone(rec.entity),
    maturity: to,
    version,
    updated_at: at,
    history: [
      ...(Array.isArray(rec.entity.history) ? rec.entity.history : []),
      { version, meaning_version: Number(rec.entity.meaning_version), at, change: 'maturity', summary: summary.length > 300 ? `${summary.slice(0, 299)}…` : summary },
    ] as YamlValue[],
  };
  return registry.write('principle', next, rec.version).version;
}

export interface CommitResult {
  confirmed: number;
  promoted: Array<{ id: string; from: string; to: string }>;
  message: string;
}

export interface CommitOptions {
  promote: string[];
  except: string[];
  checkpoint: string | undefined;
}

export function commitCheckpoint(ctx: Ctx, tag: string, opts: CommitOptions): CommitResult {
  const { paths, config, registry } = ctx;
  const shown = assertCheckpoint(paths, tag, opts.checkpoint);
  const shownIds = new Set(shown.map((e) => e.id));
  const exceptIds = opts.except.map((raw) => registry.find(raw)?.entity.id ?? raw).map(String);
  const outside = exceptIds.filter((id) => !shownIds.has(id));
  if (outside.length > 0) {
    throw new PrinciplesError('E_INVALID', `--except names principles that are not in this checkpoint: ${outside.join(', ')}`, {
      field: 'except',
      hint: 'Use only principle ids listed in data.entries of principles checkpoint show',
    });
  }
  const except = new Set(exceptIds);
  const entries = shown.filter((e) => !except.has(e.id));
  const ledger = registry.readLedger();
  const events = confirmEvents(entries, ledger, now());

  const thresholds = thresholdsFrom(config);
  const eligible = new Map(promotionsWith(registry, ledger, events, thresholds).map((p) => [p.id, p]));
  const wanted = new Set<string>();
  for (const raw of opts.promote) {
    const id = canonicalId(registry, raw, 'promote');
    if (!eligible.has(id)) {
      throw new PrinciplesError('E_INVALID', `${id} is not eligible for promotion after this checkpoint`, {
        field: 'promote',
        hint: 'Only principles listed in data.promotions can be promoted; run principles checkpoint show',
      });
    }
    wanted.add(id);
  }
  if (String(getSetting(config, 'maturity.promotion')) === 'auto') for (const id of eligible.keys()) wanted.add(id);

  if (events.length > 0) registry.appendLedger(LEDGER_LEVEL, events);
  const byTag = new Map<string, JournalEntry[]>();
  for (const e of entries) byTag.set(e.session, [...(byTag.get(e.session) ?? []), e]);
  for (const [t, es] of byTag) {
    const ids = new Set(es.map((e) => e.id));
    updateStatuses(paths, t, (e) => (ids.has(e.id) && (e.status === 'unreviewed' || e.status === 'held') ? 'confirmed' : undefined));
  }

  const promoted: CommitResult['promoted'] = [];
  for (const id of wanted) {
    const p = eligible.get(id)!;
    raiseMaturity(registry, id, p.to as 'tested' | 'stable', CHECKPOINT_MESSAGES.promotionSummary(p.from, p.to, p.confirmed, p.sessions));
    promoted.push({ id, from: p.from, to: p.to });
  }
  return { confirmed: entries.length, promoted, message: CHECKPOINT_MESSAGES.saved(entries.length, promoted) };
}

function canonicalId(registry: Registry, input: string, field: string): string {
  const rec = registry.find(input);
  if (rec === null) throw new PrinciplesError('E_NOT_FOUND', `no principle ${input}`, { field });
  return String(rec.entity.id);
}

export interface CorrectResult {
  id: string;
  reset: boolean;
  version: number;
  message: string;
  next: string[];
}

export function correctUse(ctx: Ctx, tag: string, idInput: string, note: string | undefined, checkpoint: string | undefined): CorrectResult {
  const { paths, registry } = ctx;
  const shown = assertCheckpoint(paths, tag, checkpoint);
  const rec = registry.get(idInput);
  if (rec.kind !== 'principle') throw new PrinciplesError('E_INVALID', `${idInput} is not a principle`);
  const id = String(rec.entity.id);
  const entry = shown.find((e) => e.id === id);
  if (entry === undefined) throw new PrinciplesError('E_NOT_FOUND', `${idInput} is not in this checkpoint`, { field: 'id' });
  updateStatuses(paths, entry.session, (e) => (e.id === id && isPending(e) ? 'corrected' : undefined));
  registry.appendLedger(LEDGER_LEVEL, [{ at: now(), session: entry.session, id, mv: entry.mv, outcome: 'corrected' }]);
  let version = rec.version;
  const reset = rec.entity.maturity !== 'workshop';
  if (reset) version = raiseMaturity(registry, id, 'workshop', CHECKPOINT_MESSAGES.correctionSummary(note?.trim()));
  return {
    id,
    reset,
    version,
    message: reset ? CHECKPOINT_MESSAGES.correctedWasReset(id) : CHECKPOINT_MESSAGES.corrected(id),
    next: [CHECKPOINT_MESSAGES.askWhatWasWrong(id, version), CHECKPOINT_MESSAGES.showAgain(tag)],
  };
}

export interface SessionEndResult {
  policy: string;
  held: number;
  confirmed: number;
  discarded: number;
}

export function endSession(ctx: Ctx, tag: string): SessionEndResult {
  const { paths, config, registry } = ctx;
  const policy = String(getSetting(config, 'checkpoint.unreviewed_at_session_end'));
  const out: SessionEndResult = { policy, held: 0, confirmed: 0, discarded: 0 };
  if (loadSession(paths, tag) === null && readJournal(paths, tag).length === 0) return out;
  if (policy === 'hold') out.held = updateStatuses(paths, tag, (e) => (e.status === 'unreviewed' ? 'held' : undefined));
  else if (policy === 'discard') out.discarded = updateStatuses(paths, tag, (e) => (e.status === 'unreviewed' ? 'discarded' : undefined));
  else {
    withStoreLocks([registry.levelRoot(LEDGER_LEVEL)], () =>
      withStateLock(paths, () => {
        const own = readJournal(paths, tag).filter((e) => e.status === 'unreviewed');
        if (own.length === 0) return;
        const events = confirmEvents(own, registry.readLedger(), now());
        if (events.length > 0) registry.appendLedger(LEDGER_LEVEL, events);
        out.confirmed = updateStatuses(paths, tag, (e) => (e.status === 'unreviewed' ? 'confirmed' : undefined));
      }),
    );
  }
  return out;
}

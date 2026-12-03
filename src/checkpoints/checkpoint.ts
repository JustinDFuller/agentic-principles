import type { LedgerEvent } from '../store/backends/backend.ts';
import { now } from '../foundation/clock.ts';
import type { Config, Paths } from '../store/config.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import { LEDGER_LEVEL, journalSessions, readJournal, updateStatuses, writeJournal, type JournalEntry } from './journal.ts';
import { maturityEvidence, thresholdsFrom, type Thresholds } from './maturity.ts';
import type { Registry } from '../store/registry.ts';
import { ensureSession, loadSession, markCheckpointShown } from '../sessions/sessions.ts';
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
}

export interface CheckpointEntry extends JournalEntry {
  statement: string;
}

// The entries a checkpoint asks about: this session's unreviewed ones, plus
// held ones from any session, oldest session first.
export function neededEntries(paths: Paths, tag: string): JournalEntry[] {
  const held: JournalEntry[] = [];
  for (const t of journalSessions(paths)) {
    if (t === tag) continue;
    held.push(...readJournal(paths, t).filter((e) => e.status === 'held'));
  }
  const own = readJournal(paths, tag).filter((e) => e.status === 'unreviewed' || e.status === 'held');
  return [...held, ...own];
}

function hasConfirmed(ledger: readonly LedgerEvent[], e: Pick<JournalEntry, 'session' | 'id' | 'mv'>): boolean {
  return ledger.some((l) => l.outcome === 'confirmed' && l.session === e.session && l.id === e.id && l.mv === e.mv);
}

// Events that confirming `entries` would add to the ledger (none for a use
// the ledger already holds as confirmed).
function confirmEvents(entries: JournalEntry[], ledger: readonly LedgerEvent[], at: string): LedgerEvent[] {
  const out: LedgerEvent[] = [];
  for (const e of entries) {
    if (hasConfirmed(ledger, e) || hasConfirmed(out, e)) continue;
    out.push({ at, session: e.session, id: e.id, mv: e.mv, outcome: 'confirmed' });
  }
  return out;
}

// Which active principles would be eligible for promotion if `extra` events
// were already in the ledger.
function promotionsWith(registry: Registry, ledger: readonly LedgerEvent[], extra: LedgerEvent[], thresholds: Thresholds): Promotion[] {
  const all = [...ledger, ...extra];
  const out: Promotion[] = [];
  for (const r of registry.list('principle')) {
    if (!r.valid || r.entity.status !== 'active') continue;
    const ev = maturityEvidence(r.entity, all, thresholds);
    if (ev.eligible_for !== null) out.push({ id: String(r.entity.id), from: String(r.entity.maturity), to: ev.eligible_for, confirmed: ev.confirmed, sessions: ev.sessions });
  }
  return out;
}

export interface CheckpointData {
  due: boolean;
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
  const statements = new Map<string, string>();
  const entries: CheckpointEntry[] = needed.map((e) => {
    if (!statements.has(e.id)) {
      let statement = '';
      try {
        statement = String(registry.get(e.id).entity.statement ?? '');
      } catch {
        // a principle that has since vanished is shown without its wording
      }
      statements.set(e.id, statement);
    }
    return { ...e, statement: statements.get(e.id)! };
  });
  const autoLogged = readJournal(paths, tag).filter((e) => e.review === 'auto').length;

  const ledger = registry.readLedger();
  const thresholds = thresholdsFrom(config);
  // Uses confirmed in this checkpoint count as if already confirmed; the
  // evidence ignores any whose meaning version is no longer current.
  const assumed = confirmEvents(needed, ledger, now());
  const promotions = promotionsWith(registry, ledger, assumed, thresholds);
  const firming = String(getSetting(config, 'strength.firming'));
  const firmingOffers = promotions.filter((p) => (firming === 'at_stable' ? p.to === 'stable' : firming === 'at_tested' ? p.to === 'tested' : false)).map((p) => p.id);

  const text = renderCheckpoint({
    entries: entries.map((e) => ({ id: e.id, maturity: e.maturity, statement: e.statement, ...(e.where !== undefined ? { where: e.where } : {}) })),
    sinceLastReview: entries.some((e) => e.session !== tag || e.turn < session.turn),
    autoLogged,
    promotions: promotions.map((p) => ({ id: p.id, confirmed: p.confirmed, to: p.to })),
    firmingOffers,
    heldFromEarlierSessions: entries.filter((e) => e.session !== tag).length,
  });
  if (opts.markShown !== false) markCheckpointShown(paths, tag);
  return {
    due: entries.length > 0,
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

export function commitCheckpoint(ctx: Ctx, tag: string, opts: { promote: string[]; except: string[] }): CommitResult {
  const { paths, config, registry } = ctx;
  const except = new Set(opts.except.map((id) => canonicalId(registry, id, 'except')));
  const entries = neededEntries(paths, tag).filter((e) => !except.has(e.id));
  const ledger = registry.readLedger();
  const events = confirmEvents(entries, ledger, now());

  // Validate every promotion before changing anything.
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
  try {
    return String(registry.get(input).entity.id);
  } catch {
    throw new PrinciplesError('E_NOT_FOUND', `no principle ${input}`, { field });
  }
}

export interface CorrectResult {
  id: string;
  reset: boolean;
  version: number;
  message: string;
  next: string[];
}

export function correctUse(ctx: Ctx, tag: string, idInput: string, note: string | undefined): CorrectResult {
  const { paths, registry } = ctx;
  const rec = registry.get(idInput);
  if (rec.kind !== 'principle') throw new PrinciplesError('E_INVALID', `${idInput} is not a principle`);
  const id = String(rec.entity.id);
  const entries = readJournal(paths, tag);
  const at = entries.map((e) => e.id).lastIndexOf(id);
  const mv = at >= 0 ? entries[at]!.mv : Number(rec.entity.meaning_version);
  if (at >= 0) writeJournal(paths, tag, entries.map((e, i) => (i === at ? { ...e, status: 'corrected' as const } : e)));
  registry.appendLedger(LEDGER_LEVEL, [{ at: now(), session: tag, id, mv, outcome: 'corrected' }]);
  let version = rec.version;
  const reset = rec.entity.maturity !== 'workshop';
  if (reset) version = raiseMaturity(registry, id, 'workshop', CHECKPOINT_MESSAGES.correctionSummary(note?.trim()));
  return {
    id,
    reset,
    version,
    message: reset ? CHECKPOINT_MESSAGES.correctedWasReset(id) : CHECKPOINT_MESSAGES.corrected(id),
    next: [CHECKPOINT_MESSAGES.askWhatWasWrong(id, version)],
  };
}

export interface SessionEndResult {
  policy: string;
  held: number;
  confirmed: number;
  discarded: number;
}

// Must finish inside the SessionEnd budget: it reads only this session's
// journal, and the ledger only when committing.
export function endSession(ctx: Ctx, tag: string): SessionEndResult {
  const { paths, config, registry } = ctx;
  const policy = String(getSetting(config, 'checkpoint.unreviewed_at_session_end'));
  const out: SessionEndResult = { policy, held: 0, confirmed: 0, discarded: 0 };
  if (loadSession(paths, tag) === null && readJournal(paths, tag).length === 0) return out;
  if (policy === 'hold') out.held = updateStatuses(paths, tag, (e) => (e.status === 'unreviewed' ? 'held' : undefined));
  else if (policy === 'discard') out.discarded = updateStatuses(paths, tag, (e) => (e.status === 'unreviewed' ? 'discarded' : undefined));
  else {
    const own = readJournal(paths, tag).filter((e) => e.status === 'unreviewed');
    if (own.length > 0) {
      const events = confirmEvents(own, registry.readLedger(), now());
      if (events.length > 0) registry.appendLedger(LEDGER_LEVEL, events);
      out.confirmed = updateStatuses(paths, tag, (e) => (e.status === 'unreviewed' ? 'confirmed' : undefined));
    }
  }
  return out;
}

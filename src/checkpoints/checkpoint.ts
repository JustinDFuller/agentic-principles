import { createHash } from 'node:crypto';
import type { LedgerEvent } from '../store/backends/backend.ts';
import { now } from '../foundation/clock.ts';
import type { Config, Paths } from '../store/config.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import { normalizeId } from '../records/ids.ts';
import { LEDGER_LEVEL, isPending, journalPath, journalSessions, readJournal, updateStatuses, type JournalEntry } from './journal.ts';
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
  key: string;
}

export function entryKey(e: Pick<JournalEntry, 'session' | 'id'>): string {
  return `${e.session}:${e.id}`;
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

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

function sortedJson<T>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const x = JSON.stringify(a);
    const y = JSON.stringify(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

export function checkpointIdOf(
  entries: readonly CheckpointEntry[],
  promotions: readonly Promotion[],
  firming: readonly string[],
  meaningOf: ReadonlyMap<string, number>,
): string {
  const canonical = {
    entries: sortedJson(entries.map((e) => [e.key, e.mv, e.status, digest(e.statement)])),
    promotions: sortedJson(promotions.map((p) => [p.id, p.from, p.to, meaningOf.get(p.id) ?? null])),
    firming: [...firming].sort(),
  };
  return digest(JSON.stringify(canonical)).slice(0, 12);
}

export interface Snapshot {
  entries: CheckpointEntry[];
  promotions: Promotion[];
  firming_offers: string[];
  checkpoint_id: string;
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

function snapshot(ctx: Ctx, tag: string): Snapshot {
  const { paths, config, registry } = ctx;
  const needed = neededEntries(paths, tag);
  const missing = needed.filter((e) => registry.find(e.id) === null);
  if (missing.length > 0) {
    const ids = [...new Set(missing.map((e) => e.id))];
    const files = [...new Set(missing.map((e) => journalPath(paths, e.session)))];
    throw new PrinciplesError('E_NOT_FOUND', `The journal names principles that are not in the store: ${ids.join(', ')} (journal: ${files.join(', ')})`, {
      hint: 'Restore those principles, or delete the journal file(s) named above; they hold only internal bookkeeping',
    });
  }
  const entries: CheckpointEntry[] = needed.map((e) => ({ ...e, key: entryKey(e) }));

  const ledger = registry.readLedger();
  const thresholds = thresholdsFrom(config);
  const assumed = confirmEvents(needed, ledger, now());
  const ledgerOnly = new Set(promotionsWith(registry, ledger, [], thresholds).map((p) => p.id));
  const promotions: Promotion[] = promotionsWith(registry, ledger, assumed, thresholds).map((p) => (ledgerOnly.has(p.id) ? p : { ...p, requires_save: true }));
  const firming = String(getSetting(config, 'strength.firming'));
  const firming_offers = promotions.filter((p) => (firming === 'at_stable' ? p.to === 'stable' : firming === 'at_tested' ? p.to === 'tested' : false)).map((p) => p.id);
  const meaningOf = new Map(registry.list('principle').map((r) => [String(r.entity.id), Number(r.entity.meaning_version)]));
  return { entries, promotions, firming_offers, checkpoint_id: checkpointIdOf(entries, promotions, firming_offers, meaningOf) };
}

export function buildCheckpoint(ctx: Ctx, tag: string, opts: { markShown?: boolean } = {}): CheckpointData {
  const { paths } = ctx;
  const session = ensureSession(paths, tag);
  const snap = snapshot(ctx, tag);
  const autoLogged = readJournal(paths, tag).filter((e) => e.review === 'auto').length;
  const text = renderCheckpoint({
    entries: snap.entries.map((e) => ({
      id: e.id,
      maturity: e.maturity,
      statement: e.statement,
      ...(e.where !== undefined ? { where: e.where } : {}),
      ...(e.request !== undefined ? { request: e.request } : {}),
      ...(e.automated !== undefined ? { automated: e.automated } : {}),
      ...(e.passage !== undefined ? { passage: e.passage } : {}),
      ...(e.effect !== undefined ? { effect: e.effect } : {}),
      ...(e.rationale !== undefined ? { rationale: e.rationale } : {}),
    })),
    sinceLastReview: snap.entries.some((e) => e.session !== tag || e.turn < session.turn),
    autoLogged,
    promotions: snap.promotions.map((p) => ({ id: p.id, confirmed: p.confirmed, to: p.to, requiresSave: p.requires_save === true })),
    firmingOffers: snap.firming_offers,
    heldFromEarlierSessions: snap.entries.filter((e) => e.session !== tag).length,
    checkpointId: snap.checkpoint_id,
  });
  if (opts.markShown !== false) markCheckpointShown(paths, tag);
  return {
    due: snap.entries.length > 0 || snap.promotions.length > 0,
    checkpoint_id: snap.checkpoint_id,
    text,
    entries: snap.entries,
    auto_logged_count: autoLogged,
    promotions: snap.promotions,
    firming_offers: snap.firming_offers,
    options: CHECKPOINT_OPTIONS,
  };
}

export function checkpointArg(given: string | undefined): string {
  if (given === undefined) {
    throw new PrinciplesError('E_USAGE', '--checkpoint <id> is required', {
      hint: 'Run principles checkpoint show --session <S-tag> and pass its data.checkpoint_id',
    });
  }
  return given;
}

export function assertCheckpoint(ctx: Ctx, tag: string, given: string | undefined): Snapshot {
  const id = checkpointArg(given);
  const snap = snapshot(ctx, tag);
  if (id !== snap.checkpoint_id) {
    throw new PrinciplesError('E_VERSION_CONFLICT', 'The checkpoint changed since it was shown', {
      hint: 'Run principles checkpoint show again and ask the user about the new one',
    });
  }
  return snap;
}

function keyOf(raw: string): string | null {
  const parts = raw.trim().split(':');
  if (parts.length !== 2) return null;
  const session = normalizeId(parts[0]!);
  const id = normalizeId(parts[1]!);
  return session === null || id === null ? null : `${session}:${id}`;
}

function namedEntries(entries: readonly CheckpointEntry[], raw: string): CheckpointEntry[] {
  const key = keyOf(raw);
  if (key !== null) return entries.filter((e) => e.key === key);
  const id = normalizeId(raw);
  if (id === null) throw new PrinciplesError('E_USAGE', CHECKPOINT_MESSAGES.notAKey(raw), { hint: CHECKPOINT_MESSAGES.notAKeyHint });
  return entries.filter((e) => e.id === id);
}

function namedEntry(entries: readonly CheckpointEntry[], raw: string, missing: () => PrinciplesError): CheckpointEntry {
  const found = namedEntries(entries, raw);
  if (found.length === 0) throw missing();
  if (found.length > 1) {
    throw new PrinciplesError('E_INVALID', CHECKPOINT_MESSAGES.ambiguous(found[0]!.id, found.map((e) => e.key)), {
      field: 'key',
      hint: CHECKPOINT_MESSAGES.ambiguousHint,
    });
  }
  return found[0]!;
}

function raiseMaturity(registry: Registry, id: string, to: 'workshop' | 'tested' | 'stable', summary: string): number {
  const rec = registry.get(id, { followMerges: false });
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
  const shown = assertCheckpoint(ctx, tag, opts.checkpoint);
  const except = new Set(
    opts.except.map((raw) =>
      namedEntry(shown.entries, raw, () => new PrinciplesError('E_INVALID', CHECKPOINT_MESSAGES.exceptNotInCheckpoint(raw), { field: 'except', hint: CHECKPOINT_MESSAGES.exceptNotInCheckpointHint })).key,
    ),
  );
  const entries = shown.entries.filter((e) => !except.has(e.key));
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
  const byTag = new Map<string, CheckpointEntry[]>();
  for (const e of entries) byTag.set(e.session, [...(byTag.get(e.session) ?? []), e]);
  for (const [t, es] of byTag) {
    const keys = new Set(es.map((e) => e.key));
    updateStatuses(paths, t, (e) => (keys.has(entryKey(e)) && (e.status === 'unreviewed' || e.status === 'held') ? 'confirmed' : undefined));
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
  const shown = assertCheckpoint(ctx, tag, checkpoint);
  const entry = namedEntry(shown.entries, idInput, () => new PrinciplesError('E_NOT_FOUND', CHECKPOINT_MESSAGES.unknownEntry(idInput), { field: 'id' }));
  const id = entry.id;
  const rec = registry.get(id, { followMerges: false });
  const ledger = registry.readLedger();
  if (!ledger.some((l) => l.outcome === 'corrected' && l.session === entry.session && l.id === id && l.mv === entry.mv)) {
    registry.appendLedger(LEDGER_LEVEL, [{ at: now(), session: entry.session, id, mv: entry.mv, outcome: 'corrected' }]);
  }
  const reset = rec.entity.status === 'active' && Number(rec.entity.meaning_version) === entry.mv && rec.entity.maturity !== 'workshop';
  let version = rec.version;
  if (reset) version = raiseMaturity(registry, id, 'workshop', CHECKPOINT_MESSAGES.correctionSummary(note?.trim()));
  updateStatuses(paths, entry.session, (e) => (e.id === id && isPending(e) ? 'corrected' : undefined));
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

import { now } from '../../foundation/clock.ts';
import { clearPending, discardDraft, listDrafts, loadDraft, markCommitted, markPending, isExpired, recentlyCommitted, type Draft, type DraftCommitted, type DraftPending } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import type { ScopeLevel } from '../../records/schema.ts';
import type { Paths } from '../../store/config.ts';
import type { Registry } from '../../store/registry.ts';
import { withStateLock, withStoreLocks, type StoreRoot } from '../../store/lock.ts';
import { assertCanApprove, clearConflict, loadSession, replaceInjectedMeaning } from '../../sessions/sessions.ts';
import { DRAFT_MESSAGES, MARKERS, MESSAGES } from '../../vocabulary/vocabulary.ts';
import { openProblems } from '../../problems/problems.ts';
import { getSetting } from '../../settings/settings.ts';
import type { Config } from '../../store/config.ts';
import type { YamlMap, YamlValue } from '../../foundation/yaml.ts';
import { asList, asMap, flag, openStore, parseCmd, str, summaryOf, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { checkTerms, renderDraftCard } from '../records.ts';
import { raiseFirm, raiseInvalid } from './principle.ts';
import { endpoint } from './relation.ts';

export const draftShowSpec: CommandSpec = {
  usage: 'draft show <D-token>',
  options: {},
};

export function draftShow(args: string[]): CommandResult {
  const { positionals } = parseCmd(args, draftShowSpec, { min: 1, max: 1 });
  const { paths, registry } = openStore();
  const d = loadDraft(paths, positionals[0]!);
  return { data: { draft: d, status: d.committed !== undefined ? 'committed' : 'open', card: renderDraftCard(d, registry) } };
}

function brief(d: Draft): Record<string, unknown> {
  return {
    token: d.token,
    op: d.op,
    kind: d.kind,
    ...(d.target_id !== undefined ? { target_id: d.target_id } : {}),
    summary: summaryOf(d.entity),
    status: d.committed !== undefined ? 'committed' : isExpired(d) ? 'expired' : 'open',
    created_at: d.created_at,
    expires_at: d.expires_at,
    ...(d.committed !== undefined ? { committed: d.committed } : {}),
  };
}

export const draftListSpec: CommandSpec = {
  usage: 'draft list [--all]',
  options: { all: { type: 'boolean' } },
};

export function draftList(args: string[]): CommandResult {
  const { values } = parseCmd(args, draftListSpec);
  const { paths } = openStore();
  const all = flag(values, 'all');
  const drafts = all
    ? listDrafts(paths)
    : [...listDrafts(paths).filter((d) => d.committed === undefined && !isExpired(d)), ...recentlyCommitted(paths)];
  return { data: { drafts: drafts.map(brief) } };
}

export const draftDiscardSpec: CommandSpec = {
  usage: 'draft discard <D-token> [--abandon]',
  options: { abandon: { type: 'boolean' } },
};

export function draftDiscard(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, draftDiscardSpec, { min: 1, max: 1 });
  const { paths } = openStore();
  const d = discardDraft(paths, positionals[0]!, { abandon: flag(values, 'abandon') });
  return { data: { discarded: d.token, message: `Discarded draft ${d.token}` } };
}

function appendQuote(entity: YamlMap, text: string, session: string | undefined): void {
  const prov = asMap(entity.provenance) ?? {};
  const quote: YamlMap = { text, at: now() };
  if (session !== undefined) quote.session = session;
  entity.provenance = { ...prov, quotes: [...asList(prov.quotes), quote] as YamlValue[] };
}

function createdText(kind: Draft['kind'], entity: YamlMap): string {
  if (kind === 'principle') return String(entity.statement);
  if (kind === 'term') return String(entity.term);
  if (kind === 'case') return String(entity.situation);
  return `${String(asMap(entity.from)?.id)} ${String(entity.type)} ${String(asMap(entity.to)?.id)}`;
}

function clearSettledConflicts(paths: Paths, session: string, entity: YamlMap): void {
  const s = loadSession(paths, session);
  if (s === null || s.conflicts === undefined) return;
  const ids = asList(entity.principles).map((p) => String(asMap(p)?.id));
  for (const c of s.conflicts) if (ids.includes(c.a) && ids.includes(c.b)) clearConflict(paths, session, c.a, c.b);
}

export const commitSpec: CommandSpec = {
  usage: 'commit <D-token> --approved [--approval-quote "<user\'s words>"]',
  options: { approved: { type: 'boolean' }, 'approval-quote': { type: 'string' } },
};

function firmWanted(draft: Draft): boolean {
  if (draft.kind !== 'principle') return false;
  if (draft.op === 'create') return true;
  if (draft.op !== 'revise') return false;
  const changed = asList(asMap(draft.change)?.changed_fields);
  return changed.includes('statement') || changed.includes('strength');
}

function requireActive(registry: Registry, id: string): void {
  const rec = registry.get(id, { followMerges: false });
  if (rec.entity.status !== 'active') {
    throw new PrinciplesError('E_INVALID', DRAFT_MESSAGES.notActive(String(rec.entity.id)), { hint: DRAFT_MESSAGES.notActiveHint });
  }
}

function requireMergeTarget(registry: Registry, into: string): void {
  requireActive(registry, into);
  if (registry.get(into, { followMerges: false }).entity.successor !== undefined) {
    throw new PrinciplesError('E_INVALID', DRAFT_MESSAGES.hasSuccessor(into), { field: 'into', hint: DRAFT_MESSAGES.hasSuccessorHint });
  }
}

function levelOf(draft: Draft): ScopeLevel {
  return asMap(draft.entity.scope)?.level as ScopeLevel;
}

function storeRootsFor(registry: Registry, draft: Draft): StoreRoot[] {
  return draft.op === 'merge' ? registry.primaryRoots() : [registry.levelRoot(levelOf(draft))];
}

function committedResult(draft: Draft, c: DraftCommitted): CommandResult {
  return {
    data: { id: c.id, version: c.version, kind: draft.kind, op: draft.op, message: c.message, already_committed: true },
    next: ['Paste data.message to the user verbatim'],
  };
}

function messageFor(draft: Draft, id: string, entity: YamlMap): string {
  if (draft.op === 'create') return MARKERS.recorded(id, createdText(draft.kind, entity));
  const change = asMap(draft.change) ?? {};
  if (draft.op === 'retire') return MESSAGES.retired(id, String(change.reason));
  if (draft.op === 'merge') return MESSAGES.merged(id, String(change.into));
  return MARKERS.updated(id, change.type === 'editorial' ? 'editorial' : 'semantic', String(change.summary));
}

function versionConflict(id: string, current: number, base: number): PrinciplesError {
  return new PrinciplesError('E_VERSION_CONFLICT', DRAFT_MESSAGES.versionChanged(id, current, base), {
    details: { current },
    hint: DRAFT_MESSAGES.versionChangedHint(current),
  });
}

function assertBaseVersion(registry: Registry, draft: Draft, id: string): void {
  if (draft.base_version === undefined) return;
  const current = registry.get(id, { followMerges: false }).version;
  if (current !== draft.base_version) throw versionConflict(id, current, draft.base_version);
}

function writeAtBase(registry: Registry, draft: Draft, entity: YamlMap, id: string): ReturnType<Registry['write']> {
  try {
    return registry.write(draft.kind, entity, draft.base_version ?? null);
  } catch (e) {
    if (e instanceof PrinciplesError && e.code === 'E_VERSION_CONFLICT') throw versionConflict(id, Number(e.details.current ?? 0), draft.base_version ?? 0);
    throw e;
  }
}

function reservedIds(paths: Paths, token: string): Set<string> {
  return new Set(listDrafts(paths).flatMap((d) => (d.token !== token && d.pending !== undefined ? [d.pending.id] : [])));
}

function touchedIds(draft: Draft): Set<string> {
  const into = asMap(draft.change)?.into;
  return new Set([draft.target_id, into].filter((id): id is string => typeof id === 'string'));
}

function assertNoUnfinishedOverlap(paths: Paths, draft: Draft): void {
  if (draft.pending !== undefined) return;
  const mine = touchedIds(draft);
  for (const other of listDrafts(paths)) {
    if (other.token === draft.token || other.pending === undefined) continue;
    const shared = [...touchedIds(other)].find((id) => mine.has(id));
    if (shared === undefined) continue;
    throw new PrinciplesError('E_VERSION_CONFLICT', `Draft ${other.token} has an unfinished commit that touches ${shared}`, {
      hint: `Finish it first: principles commit ${other.token} --approved. If it can no longer finish, run: principles draft discard ${other.token} --abandon`,
    });
  }
}

function landedVersion(registry: Registry, draft: Draft, pending: DraftPending): number | null {
  if (draft.op === 'create' && draft.kind === 'case') {
    const rec = registry.find(pending.id, { followMerges: false });
    return rec !== null && rec.entity.created_at === pending.at ? rec.version : null;
  }
  const rec = registry.find(draft.op === 'create' ? pending.id : String(draft.target_id), { followMerges: false });
  if (rec === null) return null;
  const entry = asList(rec.entity.history).map(asMap).find((h) => h?.draft === draft.token);
  return entry === undefined ? null : Number(entry.version);
}

function stampHistory(entity: YamlMap, token: string): void {
  const history = asList(entity.history);
  const last = asMap(history[history.length - 1]);
  if (last !== undefined) last.draft = token;
}

function recheckReferences(registry: Registry, draft: Draft, entity: YamlMap): void {
  if (draft.op !== 'create' && draft.op !== 'revise') return;
  if (draft.kind === 'principle') checkTerms(registry, asList(entity.terms));
  if (draft.kind === 'relation') {
    endpoint(registry, asMap(entity.from)?.id, 'from');
    endpoint(registry, asMap(entity.to)?.id, 'to');
  }
  if (draft.kind === 'case') {
    asList(entity.principles).forEach((p, i) => {
      const id = String(asMap(p)?.id);
      if (registry.find(id) === null) {
        throw new PrinciplesError('E_NOT_FOUND', `principles[${i}].id: no principle with id "${id}"`, {
          field: `principles[${i}].id`,
          hint: 'Draft the principle again, or remove it from the case',
        });
      }
    });
  }
}

function assertRepointsDrafted(registry: Registry, draft: Draft, merged: string): void {
  const drafted = draft.repoints ?? [];
  const moved = registry.mergedInto(merged).map((r) => String(r.entity.id));
  if (moved.some((id) => !drafted.includes(id))) {
    throw new PrinciplesError('E_VERSION_CONFLICT', `Records were merged into ${merged} after this merge was drafted`, {
      hint: 'Draft the merge again so its card shows every record it moves',
    });
  }
}

function repointSuccessors(registry: Registry, merged: string, into: string, at: string): void {
  for (const rec of registry.mergedInto(merged)) {
    const version = rec.version + 1;
    const next: YamlMap = {
      ...structuredClone(rec.entity),
      successor: { ...asMap(rec.entity.successor), id: into },
      version,
      updated_at: at,
      history: [
        ...asList(rec.entity.history),
        { version, meaning_version: Number(rec.entity.meaning_version), at, change: 'status', summary: MESSAGES.successorMoved(into, merged) },
      ] as YamlValue[],
    };
    registry.write('principle', next, rec.version);
  }
}

function finishCommit(paths: Paths, draft: Draft, entity: YamlMap, committed: DraftCommitted): CommandResult {
  markCommitted(paths, draft, committed);
  if (draft.kind === 'case' && draft.session !== undefined) clearSettledConflicts(paths, draft.session, entity);
  if (draft.kind === 'principle' && draft.op === 'revise' && draft.session !== undefined) {
    replaceInjectedMeaning(paths, draft.session, committed.id, {
      mv: Number(entity.meaning_version),
      statement: String(entity.statement),
      maturity: String(entity.maturity),
      strength: String(entity.strength),
    });
  }
  return {
    data: { id: committed.id, version: committed.version, kind: draft.kind, op: draft.op, message: committed.message },
    next: ['Paste data.message to the user verbatim'],
  };
}

function commitDraft(paths: Paths, registry: Registry, draft: Draft, quote: string | undefined): CommandResult {
  if (quote !== undefined && draft.kind === 'case') {
    throw new PrinciplesError('E_USAGE', '--approval-quote applies to principles, terms and relations, not cases', {
      hint: 'Drop --approval-quote when committing a case draft',
    });
  }

  assertNoUnfinishedOverlap(paths, draft);

  const entity: YamlMap = structuredClone(draft.entity);
  if (quote !== undefined && quote.trim() !== '') appendQuote(entity, quote.trim(), draft.session);

  if (draft.pending !== undefined) {
    const version = landedVersion(registry, draft, draft.pending);
    if (version !== null) {
      const { id, at } = draft.pending;
      return finishCommit(paths, draft, entity, { id, version, at, message: messageFor(draft, id, entity) });
    }
  }

  const pending: DraftPending = draft.pending ?? {
    id: draft.op === 'create' ? registry.allocateId(draft.kind, undefined, reservedIds(paths, draft.token)) : String(draft.target_id),
    at: now(),
  };
  const { id, at } = pending;
  entity.updated_at = at;
  if (draft.op === 'create') {
    entity.id = id;
    entity.created_at = at;
  } else {
    requireActive(registry, id);
    if (draft.op === 'merge') requireMergeTarget(registry, String(asMap(draft.change)?.into));
  }

  raiseInvalid(draft.kind, entity, `${draft.kind} ${id}`);
  recheckReferences(registry, draft, entity);
  if (firmWanted(draft)) raiseFirm(entity, draft.firm_reason);
  stampHistory(entity, draft.token);

  if (draft.pending === undefined) markPending(paths, draft, pending);
  const message = messageFor(draft, id, entity);
  let landed: DraftCommitted;
  try {
    if (draft.op === 'create') {
      landed = { id, version: registry.write(draft.kind, entity, null).version, at, message };
    } else {
      if (draft.op === 'merge') {
        assertBaseVersion(registry, draft, id);
        assertRepointsDrafted(registry, draft, id);
        repointSuccessors(registry, id, String(asMap(draft.change)?.into), at);
      }
      landed = { id, version: writeAtBase(registry, draft, entity, id).version, at, message };
    }
  } catch (e) {
    if (draft.pending === undefined) clearPending(paths, draft);
    throw e;
  }
  return finishCommit(paths, draft, entity, landed);
}

function withProblems(config: Config, registry: Registry, draft: Draft, result: CommandResult): CommandResult {
  if (draft.kind !== 'case' || draft.entity.outcome !== 'corrected') return result;
  const threshold = Number(getSetting(config, 'review.problem_threshold'));
  const problems = asList(draft.entity.principles).flatMap((p) => {
    const applied = asMap(p);
    if (applied === undefined || applied.role !== 'applied' || typeof applied.id !== 'string') return [];
    const open = openProblems(registry, applied.id).reduce((n, g) => n + g.open.length, 0);
    return open >= threshold ? [{ id: applied.id, open, threshold }] : [];
  });
  if (problems.length === 0) return result;
  return {
    ...result,
    data: { ...result.data, problems },
    next: [...(result.next ?? []), ...problems.map((p) => MESSAGES.problemsNudge(p.id, p.open, p.threshold))],
  };
}

export function commit(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, commitSpec, { min: 1, max: 1 });
  if (!flag(values, 'approved')) {
    throw new PrinciplesError('E_NEEDS_USER', 'a store write needs the user\'s approval of the exact wording', {
      hint: 'Show the card to the user first; commit only after they approve it (R4).',
    });
  }
  const token = positionals[0]!;
  const { paths, config, registry } = openStore();
  const first = loadDraft(paths, token);
  if (first.committed !== undefined) return withProblems(config, registry, first, committedResult(first, first.committed));
  assertCanApprove(paths, first.session);
  const quote = str(values, 'approval-quote');
  return withStoreLocks(storeRootsFor(registry, first), () =>
    withStateLock(paths, () => {
      registry.refresh();
      const draft = loadDraft(paths, token);
      if (draft.committed !== undefined) return withProblems(config, registry, draft, committedResult(draft, draft.committed));
      return withProblems(config, registry, draft, commitDraft(paths, registry, draft, quote));
    }),
  );
}

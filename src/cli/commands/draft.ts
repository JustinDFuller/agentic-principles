import { now } from '../../foundation/clock.ts';
import { discardDraft, listDrafts, loadDraft, markCommitted, isExpired, recentlyCommitted, type Draft } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import type { ScopeLevel } from '../../records/schema.ts';
import type { Paths } from '../../store/config.ts';
import type { Registry } from '../../store/registry.ts';
import { withStoreLock } from '../../store/lock.ts';
import { assertAttended, clearConflict, loadSession } from '../../sessions/sessions.ts';
import { DRAFT_MESSAGES, MARKERS, MESSAGES } from '../../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../../foundation/yaml.ts';
import { asList, asMap, flag, openStore, parseCmd, str, summaryOf, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { renderCard } from '../records.ts';
import { raiseFirm, raiseInvalid } from './principle.ts';

export const draftShowSpec: CommandSpec = {
  usage: 'draft show <D-token>',
  options: {},
};

export function draftShow(args: string[]): CommandResult {
  const { positionals } = parseCmd(args, draftShowSpec, { min: 1, max: 1 });
  const { paths, registry } = openStore();
  const d = loadDraft(paths, positionals[0]!);
  return { data: { draft: d, status: d.committed !== undefined ? 'committed' : 'open', card: renderCard(d.kind, d.entity, registry, d.token) } };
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
  usage: 'draft discard <D-token>',
  options: {},
};

export function draftDiscard(args: string[]): CommandResult {
  const { positionals } = parseCmd(args, draftDiscardSpec, { min: 1, max: 1 });
  const { paths } = openStore();
  const d = discardDraft(paths, positionals[0]!);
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

function commitDraft(paths: Paths, registry: Registry, draft: Draft, quote: string | undefined): CommandResult {
  if (draft.committed !== undefined) {
    const c = draft.committed;
    return { data: { id: c.id, version: c.version, kind: draft.kind, op: draft.op, message: c.message, already_committed: true }, next: ['Paste data.message to the user verbatim'] };
  }
  assertAttended(paths, draft.session);
  if (quote !== undefined && draft.kind === 'case') {
    throw new PrinciplesError('E_USAGE', '--approval-quote applies to principles, terms and relations, not cases', {
      hint: 'Drop --approval-quote when committing a case draft',
    });
  }

  const entity: YamlMap = structuredClone(draft.entity);
  if (quote !== undefined && quote.trim() !== '') appendQuote(entity, quote.trim(), draft.session);
  const at = now();
  entity.updated_at = at;

  let id: string;
  if (draft.op === 'create') {
    id = registry.allocateId(draft.kind);
    entity.id = id;
    entity.created_at = at;
  } else {
    id = String(draft.target_id);
    requireActive(registry, id);
    if (draft.op === 'merge') requireActive(registry, String(asMap(draft.change)?.into));
  }

  raiseInvalid(draft.kind, entity, `${draft.kind} ${id}`);
  if (firmWanted(draft)) raiseFirm(entity, draft.firm_reason);

  let result;
  let message: string;
  if (draft.op === 'create') {
    result = registry.write(draft.kind, entity, null);
    message = MARKERS.recorded(id, createdText(draft.kind, entity));
  } else {
    try {
      result = registry.write(draft.kind, entity, draft.base_version ?? null);
    } catch (e) {
      if (e instanceof PrinciplesError && e.code === 'E_VERSION_CONFLICT') {
        throw new PrinciplesError('E_VERSION_CONFLICT', e.message, {
          details: e.details,
          hint: `The record changed after this draft was built; rebuild the draft against version ${String(e.details.current ?? 'current')}`,
        });
      }
      throw e;
    }
    const change = asMap(draft.change) ?? {};
    if (draft.op === 'retire') message = MESSAGES.retired(id, String(change.reason));
    else if (draft.op === 'merge') message = MESSAGES.merged(id, String(change.into));
    else message = MARKERS.updated(id, change.type === 'editorial' ? 'editorial' : 'semantic', String(change.summary));
  }
  markCommitted(paths, draft, { id, version: result.version, at, message });
  if (draft.kind === 'case' && draft.session !== undefined) clearSettledConflicts(paths, draft.session, entity);
  return {
    data: { id, version: result.version, kind: draft.kind, op: draft.op, message },
    next: ['Paste data.message to the user verbatim'],
  };
}

export function commit(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, commitSpec, { min: 1, max: 1 });
  if (!flag(values, 'approved')) {
    throw new PrinciplesError('E_NEEDS_USER', 'a store write needs the user\'s approval of the exact wording', {
      hint: 'Show the card to the user first; commit only after they approve it (R4).',
    });
  }
  const { paths, registry } = openStore();
  const level = asMap(loadDraft(paths, positionals[0]!).entity.scope)?.level as ScopeLevel;
  const storeId = registry.primaryFor(level).backend.describe().store_id;
  return withStoreLock(paths, storeId, () => {
    registry.refresh();
    return commitDraft(paths, registry, loadDraft(paths, positionals[0]!), str(values, 'approval-quote'));
  });
}

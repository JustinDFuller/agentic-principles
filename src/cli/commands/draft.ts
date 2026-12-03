import { now } from '../../foundation/clock.ts';
import { discardDraft, listDrafts, loadDraft, markCommitted, isExpired, recentlyCommitted, type Draft } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import type { Paths } from '../../store/config.ts';
import { clearConflict, loadSession } from '../../sessions/sessions.ts';
import { MARKERS, MESSAGES } from '../../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../../foundation/yaml.ts';
import { asList, asMap, flag, openStore, parseCmd, str, summaryOf } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { renderCard } from '../records.ts';

export function draftShow(args: string[]): CommandResult {
  const { positionals } = parseCmd(args, {}, 'draft show <D-token>', { min: 1, max: 1 });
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

export function draftList(args: string[]): CommandResult {
  const { values } = parseCmd(args, { all: { type: 'boolean' } }, 'draft list [--all]');
  const { paths } = openStore();
  const all = flag(values, 'all');
  const drafts = all
    ? listDrafts(paths)
    : [...listDrafts(paths).filter((d) => d.committed === undefined && !isExpired(d)), ...recentlyCommitted(paths)];
  return { data: { drafts: drafts.map(brief) } };
}

export function draftDiscard(args: string[]): CommandResult {
  const { positionals } = parseCmd(args, {}, 'draft discard <D-token>', { min: 1, max: 1 });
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

// A committed case that names both principles of a pending conflict settles it.
function clearSettledConflicts(paths: Paths, session: string, entity: YamlMap): void {
  const s = loadSession(paths, session);
  if (s === null || s.conflicts === undefined) return;
  const ids = asList(entity.principles).map((p) => String(asMap(p)?.id));
  for (const c of s.conflicts) if (ids.includes(c.a) && ids.includes(c.b)) clearConflict(paths, session, c.a, c.b);
}

export function commit(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(
    args,
    { approved: { type: 'boolean' }, 'approval-quote': { type: 'string' } },
    'commit <D-token> --approved [--approval-quote "<user\'s words>"]',
    { min: 1, max: 1 },
  );
  if (!flag(values, 'approved')) {
    throw new PrinciplesError('E_NEEDS_USER', 'a store write needs the user\'s approval of the exact wording', {
      hint: 'Show the card to the user first; commit only after they approve it (R4).',
    });
  }
  const { paths, registry } = openStore();
  const draft = loadDraft(paths, positionals[0]!);
  if (draft.committed !== undefined) {
    const c = draft.committed;
    return { data: { id: c.id, version: c.version, kind: draft.kind, op: draft.op, message: c.message, already_committed: true }, next: ['Paste data.message to the user verbatim'] };
  }

  const entity: YamlMap = structuredClone(draft.entity);
  const warnings: string[] = [];
  const quote = str(values, 'approval-quote');
  if (quote !== undefined && quote.trim() !== '') {
    if (draft.kind === 'case') warnings.push('--approval-quote is stored only on principles, terms and relations; it was ignored');
    else appendQuote(entity, quote.trim(), draft.session);
  }
  const at = now();
  entity.updated_at = at;

  let id: string;
  let message: string;
  let result;
  if (draft.op === 'create') {
    id = registry.allocateId(draft.kind);
    entity.id = id;
    entity.created_at = at;
    result = registry.write(draft.kind, entity, null);
    message = MARKERS.recorded(id, createdText(draft.kind, entity));
  } else {
    id = String(draft.target_id);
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
    warnings,
    next: ['Paste data.message to the user verbatim'],
  };
}

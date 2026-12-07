import { now } from '../foundation/clock.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import type { RecordKind } from '../records/ids.ts';
import type { Config } from '../store/config.ts';
import type { Registry } from '../store/registry.ts';
import { confirmNext } from '../gate/gate.ts';
import { getSetting } from '../settings/settings.ts';
import type { Draft } from '../drafts/drafts.ts';
import { MESSAGES, renderCaseSummary, renderChangedLine, renderPrincipleCard, renderRelationCard, renderTermCard } from '../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../foundation/yaml.ts';
import { asList, asMap } from './common.ts';

export const PLACEHOLDER: Record<RecordKind, string> = {
  principle: 'P-0000000',
  term: 'T-0000000',
  relation: 'R-0000000',
  case: 'C-0000000',
};

export function termMap(entity: YamlMap, registry: Registry): Map<string, YamlMap> {
  const out = new Map<string, YamlMap>();
  for (const t of asList(entity.terms)) {
    if (typeof t !== 'string') continue;
    out.set(t, registry.get(t).entity);
  }
  return out;
}

export function renderCard(kind: RecordKind, entity: YamlMap, registry: Registry, draftToken?: string): string {
  const opts = draftToken === undefined ? {} : { draftToken };
  switch (kind) {
    case 'principle':
      return renderPrincipleCard(entity, { ...opts, terms: termMap(entity, registry) });
    case 'term':
      return renderTermCard(entity, opts);
    case 'relation':
      return renderRelationCard(entity, draftToken);
    case 'case':
      return renderCaseSummary(entity, opts);
  }
}

function changeValues(kind: RecordKind, entity: YamlMap): Record<string, YamlValue | undefined> {
  if (kind === 'principle') {
    const aw = asMap(entity.applies_when);
    return {
      statement: entity.statement,
      rationale: entity.rationale,
      strength: entity.strength,
      'applies_when.summary': aw?.summary,
      'applies_when.tags': aw?.tags,
      'applies_when.keywords': aw?.keywords,
      'applies_when.paths': aw?.paths,
      exceptions: entity.exceptions,
      examples: entity.examples,
      terms: entity.terms,
    };
  }
  if (kind === 'term') {
    return { term: entity.term, definition: entity.definition, includes: entity.includes, excludes: entity.excludes, examples: entity.examples };
  }
  return {};
}

function changedFields(draft: Draft, registry: Registry): string[] {
  if (draft.op !== 'revise' || draft.target_id === undefined) return [];
  const base = registry.find(draft.target_id, { followMerges: false });
  if (base === null) return [];
  const before = changeValues(draft.kind, base.entity);
  const after = changeValues(draft.kind, draft.entity);
  return Object.keys(after).filter((k) => stable(before[k]) !== stable(after[k]));
}

export function renderDraftCard(draft: Draft, registry: Registry): string {
  const lines = [renderCard(draft.kind, draft.entity, registry, draft.token)];
  const changed = changedFields(draft, registry);
  if (changed.length > 0) lines.push(renderChangedLine(changed));
  const repoints = draft.repoints ?? [];
  if (draft.op === 'merge' && repoints.length > 0) {
    lines.push(MESSAGES.alsoPoints(repoints, String(asMap(draft.change)?.into), String(draft.target_id)));
  }
  return lines.join('\n');
}

export function checkTerms(registry: Registry, ids: unknown[]): void {
  ids.forEach((raw, i) => {
    const field = `terms[${i}]`;
    if (typeof raw !== 'string') return;
    let found;
    try {
      found = registry.get(raw);
    } catch (e) {
      if (e instanceof PrinciplesError && e.code === 'E_NOT_FOUND') {
        throw new PrinciplesError('E_NOT_FOUND', `${field}: no term with id "${raw}"`, {
          field,
          details: e.details,
          hint: 'Draft the term first with: principles term draft, and commit it',
        });
      }
      throw e;
    }
    if (found.kind !== 'term' || found.entity.status !== 'active') {
      throw new PrinciplesError('E_NOT_FOUND', `${field}: ${raw} is not an active term`, { field });
    }
  });
}

export function buildQuotes(raw: unknown, session: string | undefined, field = 'quotes'): YamlMap[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new PrinciplesError('E_INVALID', `${field} must be a list`, { field });
  return raw.map((q, i) => {
    const m = typeof q === 'string' ? { text: q } : asMap(q);
    if (m === undefined || typeof m.text !== 'string') {
      throw new PrinciplesError('E_INVALID', `${field}[${i}] needs a "text"`, { field: `${field}[${i}]` });
    }
    const out: YamlMap = { text: m.text, at: typeof m.at === 'string' ? m.at : now() };
    if (session !== undefined) out.session = session;
    return out;
  });
}

export function stable(v: YamlValue | undefined): string {
  const norm = (x: YamlValue | undefined): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (typeof x === 'object' && x !== null) {
      return Object.fromEntries(Object.keys(x).sort().map((k) => [k, norm(x[k])]));
    }
    return x === undefined ? null : x;
  };
  return JSON.stringify(norm(v));
}

export function commitNext(token: string, config: Config): string[] {
  const first =
    getSetting(config, 'confirm.mode') === 'two_step'
      ? `Show data.card to the user in a Principle check; commit only after the confirm step below: principles commit ${token} --approved`
      : `Show data.card to the user in a Principle check, then run: principles commit ${token} --approved`;
  return [
    first,
    `If the user declines, run: principles draft discard ${token}`,
    'If the user amends the wording, rebuild the draft and show the new card again',
    confirmNext(config),
  ];
}

export function truncateSummary(s: string, max = 300): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

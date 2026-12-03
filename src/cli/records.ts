import { now } from '../foundation/clock.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import type { RecordKind } from '../records/ids.ts';
import type { Registry } from '../store/registry.ts';
import { renderCaseSummary, renderPrincipleCard, renderRelationLine, renderTermCard } from '../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../foundation/yaml.ts';
import { asList, asMap } from './common.ts';

// Helpers shared by the draft-producing commands.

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
    try {
      out.set(t, registry.get(t).entity);
    } catch {
      // an unresolved term id is shown as the bare id
    }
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
      return renderRelationLine(entity);
    case 'case':
      return renderCaseSummary(entity, opts);
  }
}

// Every term id must resolve to an active term; the error names terms[i].
export function checkTerms(registry: Registry, ids: unknown[]): void {
  ids.forEach((raw, i) => {
    const field = `terms[${i}]`;
    if (typeof raw !== 'string') return; // validate() reports the type error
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

// `quotes` input: strings or {text, at?} maps, turned into stored quotes.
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

// Order-independent comparison of two YAML values.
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

export function commitNext(token: string): string[] {
  return [
    `Show data.card to the user in a Principle check, then run: principles commit ${token} --approved`,
    `If the user declines, run: principles draft discard ${token}`,
    'If the user amends the wording, rebuild the draft and show the new card again',
  ];
}

export function truncateSummary(s: string, max = 300): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

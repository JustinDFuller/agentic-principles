import { now } from '../../foundation/clock.ts';
import { createDraft } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { SCHEMAS, validate } from '../../records/schema.ts';
import { slugify } from '../../drafts/similar.ts';
import { describeChange } from '../../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../../foundation/yaml.ts';
import { asList, asMap, onlyKeys, openStore, parseCmd, parseInput, readStdin, requireText, requireVersion, sessionFlag, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { PLACEHOLDER, buildQuotes, commitNext, renderCard, stable, truncateSummary } from '../records.ts';
import { loadTarget, raiseMultiline } from './principle.ts';

const SEMANTIC_FIELDS = ['term', 'definition', 'includes', 'excludes'];

export const termDraftSpec: CommandSpec = {
  usage: 'term draft [--session S-…] [--model <name>]',
  options: { session: { type: 'string' }, model: { type: 'string' } },
};

export function termDraft(args: string[]): CommandResult {
  const { values } = parseCmd(args, termDraftSpec);
  const session = sessionFlag(str(values, 'session'));
  const input = parseInput(readStdin(), 'term draft', 'term');
  onlyKeys(input, ['term', 'definition', 'includes', 'excludes', 'examples', 'quotes', 'origin']);
  raiseMultiline('term', input, 'term draft');
  const { paths, config, registry } = openStore();
  const primary = registry.primaryFor('user');
  const existing = registry.list('term');
  const name = typeof input.term === 'string' ? input.term.trim().toLowerCase() : '';
  const dup = existing.find((r) => r.entity.status === 'active' && typeof r.entity.term === 'string' && r.entity.term.trim().toLowerCase() === name && name !== '');
  if (dup !== undefined) {
    throw new PrinciplesError('E_ALREADY_EXISTS', `the term "${String(input.term)}" already exists as ${String(dup.entity.id)}`, {
      hint: `Use principles term revise ${String(dup.entity.id)} --expected-version ${dup.version} to change it`,
    });
  }
  const at = now();
  const provenance: YamlMap = { origin: input.origin ?? 'elicited', origin_store: primary.backend.describe().store_id };
  const model = str(values, 'model');
  if (model !== undefined) provenance.drafted_by_model = model;
  const quotes = buildQuotes(input.quotes, session);
  if (quotes.length > 0) provenance.quotes = quotes;
  const slug = slugify(typeof input.term === 'string' ? input.term : '', 'term', new Set(existing.map((r) => String(r.entity.slug ?? ''))));
  const entity: YamlMap = {
    schema: SCHEMAS.term,
    id: PLACEHOLDER.term,
    slug,
    ...(input.term !== undefined ? { term: input.term } : {}),
    status: 'active',
    scope: { level: 'user', key: config.user.key },
    ...(input.definition !== undefined ? { definition: input.definition } : {}),
    ...(input.includes !== undefined ? { includes: input.includes } : {}),
    ...(input.excludes !== undefined ? { excludes: input.excludes } : {}),
    ...(input.examples !== undefined ? { examples: input.examples } : {}),
    meaning_version: 1,
    version: 1,
    provenance,
    history: [{ version: 1, meaning_version: 1, at, change: 'created', summary: 'Created' }],
    created_at: at,
    updated_at: at,
  };
  const issues = validate('term', entity);
  if (issues.length > 0) throw new PrinciplesError('E_INVALID', 'term draft is invalid', { issues });
  delete entity.id;
  const draft = createDraft(paths, { op: 'create', kind: 'term', entity, ...(session !== undefined ? { session } : {}) });
  return {
    data: { token: draft.token, op: 'create', kind: 'term', card: renderCard('term', entity, registry, draft.token), expires_at: draft.expires_at },
    next: commitNext(draft.token, config),
  };
}

export const termReviseSpec: CommandSpec = {
  usage: 'term revise <id> --expected-version N [--editorial "<reason>"]',
  options: { 'expected-version': { type: 'string' }, editorial: { type: 'string' }, session: { type: 'string' } },
};

export function termRevise(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, termReviseSpec, { min: 1, max: 1 });
  const expected = requireVersion(str(values, 'expected-version'));
  const session = sessionFlag(str(values, 'session'));
  const patch = parseInput(readStdin(), `term revise ${positionals[0]} --expected-version ${expected}`, 'term');
  onlyKeys(patch, ['term', 'definition', 'includes', 'excludes', 'examples', 'quotes'], 'the patch');
  raiseMultiline('term', patch, 'term revise');
  const { paths, config, registry } = openStore();
  const current = loadTarget(registry, positionals[0]!, expected, 'term');
  const id = String(current.entity.id);
  const next: YamlMap = structuredClone(current.entity);
  const changed: string[] = [];
  for (const k of ['term', 'definition', 'includes', 'excludes', 'examples'] as const) {
    if (patch[k] === undefined) continue;
    if (stable(patch[k]) !== stable(current.entity[k])) changed.push(k);
    next[k] = patch[k] as YamlValue;
  }
  const newQuotes = buildQuotes(patch.quotes, session);
  if (newQuotes.length > 0) {
    const prov = asMap(next.provenance) ?? {};
    next.provenance = { ...prov, quotes: [...asList(prov.quotes), ...newQuotes] as YamlValue[] };
    changed.push('quotes');
  }
  if (changed.length === 0) throw new PrinciplesError('E_INVALID', 'the patch changes nothing', { hint: 'Send only the fields whose values should change' });

  const semanticFields = changed.filter((f) => SEMANTIC_FIELDS.includes(f));
  const semantic = semanticFields.length > 0;
  const at = now();
  let summary: string;
  if (semantic) {
    next.meaning_version = Number(current.entity.meaning_version) + 1;
    summary = describeChange('semantic', semanticFields);
  } else {
    const reason = str(values, 'editorial');
    if (reason === undefined || reason.trim() === '') {
      throw new PrinciplesError('E_USAGE', 'this change is editorial but no reason was given', { hint: 'This change is editorial; pass --editorial "<reason>"' });
    }
    summary = describeChange('editorial', changed, requireText(reason, '--editorial'));
  }
  const change = semantic ? 'semantic' : 'editorial';
  next.version = current.version + 1;
  next.updated_at = at;
  const entry: YamlMap = { version: current.version + 1, meaning_version: Number(next.meaning_version), at, change, summary: truncateSummary(summary) };
  next.history = [...asList(next.history), entry] as YamlValue[];
  const issues = validate('term', next);
  if (issues.length > 0) throw new PrinciplesError('E_INVALID', 'revised term is invalid', { issues });
  const draft = createDraft(paths, {
    op: 'revise',
    kind: 'term',
    entity: next,
    target_id: id,
    base_version: current.version,
    change: { type: change, changed_fields: changed, summary },
    ...(session !== undefined ? { session } : {}),
  });
  return {
    data: { token: draft.token, op: 'revise', change, changed_fields: changed, card: renderCard('term', next, registry, draft.token), expires_at: draft.expires_at },
    next: commitNext(draft.token, config),
  };
}

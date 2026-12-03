import { now } from '../../foundation/clock.ts';
import { createDraft } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { normalizeId } from '../../records/ids.ts';
import { SCHEMAS, SCOPE_LEVELS, firmnessIssues, multilineIssues, validate, type ScopeLevel } from '../../records/schema.ts';
import { recommendNext } from '../../gate/gate.ts';
import type { Registry, ResolvedRecord } from '../../store/registry.ts';
import { findSimilar, slugify } from '../../drafts/similar.ts';
import { MESSAGES, describeChange } from '../../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../../foundation/yaml.ts';
import { asList, asMap, onlyKeys, openStore, parseCmd, parseInput, readStdin, requireText, requireVersion, sessionFlag, str, flag, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { PLACEHOLDER, buildQuotes, checkTerms, commitNext, renderCard, stable, truncateSummary } from '../records.ts';

const FIRM_HINT = 'New principles start at should/prefer with hedged wording (R8, P-E). Reword, or pass --firm-reason "<why the user wants it firm now>"';
const SEMANTIC_FIELDS = ['statement', 'strength', 'applies_when', 'exceptions', 'kind', 'resolver'];

export function raiseInvalid(kind: 'principle' | 'term' | 'relation' | 'case', entity: YamlMap, what: string): void {
  const issues = validate(kind, entity);
  if (issues.length > 0) throw new PrinciplesError('E_INVALID', `${what} is invalid`, { issues });
}

export function raiseMultiline(kind: 'principle' | 'term' | 'relation', input: YamlMap, what: string): void {
  const issues = multilineIssues(kind, input);
  if (issues.length > 0) throw new PrinciplesError('E_INVALID', `${what} is invalid`, { issues });
}

export function raiseFirm(entity: YamlMap, firmReason: string | undefined): void {
  if (firmReason !== undefined) return;
  const issues = firmnessIssues(entity);
  if (issues.length === 0) return;
  throw new PrinciplesError('E_FIRM_TOO_EARLY', issues.map((i) => i.message).join('; '), { field: issues[0]!.field, hint: FIRM_HINT });
}

function firmSuffix(reason: string | undefined): string {
  return reason === undefined ? '' : ` (firm now: ${reason})`;
}

export const principleDraftSpec: CommandSpec = {
  usage: 'principle draft [--session S-…] [--model <name>] [--firm-reason "<reason>"]',
  options: { session: { type: 'string' }, model: { type: 'string' }, 'firm-reason': { type: 'string' } },
};

export function principleDraft(args: string[]): CommandResult {
  const { values } = parseCmd(args, principleDraftSpec);
  const session = sessionFlag(str(values, 'session'));
  const firmRaw = str(values, 'firm-reason');
  const firmReason = firmRaw === undefined ? undefined : requireText(firmRaw, '--firm-reason');
  const input = parseInput(readStdin(), 'principle draft', 'principle');
  onlyKeys(input, ['statement', 'rationale', 'applies_when', 'kind', 'strength', 'exceptions', 'examples', 'terms', 'resolver', 'quotes', 'evidence', 'origin', 'scope_level']);
  raiseMultiline('principle', input, 'principle draft');
  const { paths, config, registry } = openStore();

  const level = (input.scope_level ?? 'user') as ScopeLevel;
  if (!(SCOPE_LEVELS as readonly unknown[]).includes(level)) {
    throw new PrinciplesError('E_INVALID', `scope_level must be one of: ${SCOPE_LEVELS.join(', ')}`, { field: 'scope_level' });
  }
  const primary = registry.primaryFor(level);
  const taken = new Set(registry.list('principle').map((r) => String(r.entity.slug ?? '')));
  const slug = slugify(typeof input.statement === 'string' ? input.statement : '', 'principle', taken);

  const aw = asMap(input.applies_when);
  if (input.applies_when !== undefined && aw === undefined) throw new PrinciplesError('E_INVALID', 'applies_when must be a mapping', { field: 'applies_when' });
  if (aw !== undefined) onlyKeys(aw, ['summary', 'tags', 'keywords', 'paths'], 'applies_when');

  const at = now();
  const provenance: YamlMap = { origin: input.origin ?? 'elicited', origin_store: primary.backend.describe().store_id };
  const model = str(values, 'model');
  if (model !== undefined) provenance.drafted_by_model = model;
  const quotes = buildQuotes(input.quotes, session);
  if (quotes.length > 0) provenance.quotes = quotes;
  if (input.evidence !== undefined) provenance.evidence = input.evidence;

  const entity: YamlMap = {
    schema: SCHEMAS.principle,
    id: PLACEHOLDER.principle,
    slug,
    kind: input.kind ?? 'principle',
    status: 'active',
    scope: { level, key: config.user.key },
    ...(input.statement !== undefined ? { statement: input.statement } : {}),
    ...(input.rationale !== undefined ? { rationale: input.rationale } : {}),
    strength: input.strength ?? 'should',
    maturity: 'workshop',
    ...(aw !== undefined ? { applies_when: aw } : {}),
    ...(input.exceptions !== undefined ? { exceptions: input.exceptions } : {}),
    ...(input.examples !== undefined ? { examples: input.examples } : {}),
    ...(input.terms !== undefined ? { terms: input.terms } : {}),
    ...(input.resolver !== undefined ? { resolver: input.resolver } : {}),
    meaning_version: 1,
    version: 1,
    provenance,
    history: [{ version: 1, meaning_version: 1, at, change: 'created', summary: `Created${firmSuffix(firmReason)}` }],
    created_at: at,
    updated_at: at,
  };
  raiseInvalid('principle', entity, 'principle draft');
  checkTerms(registry, asList(entity.terms));
  raiseFirm(entity, firmReason);

  delete entity.id;
  const draft = createDraft(paths, {
    op: 'create',
    kind: 'principle',
    entity,
    ...(session !== undefined ? { session } : {}),
    ...(firmReason !== undefined ? { firm_reason: firmReason } : {}),
  });
  const similar = findSimilar(String(entity.statement), registry.list('principle'));
  return {
    data: {
      token: draft.token,
      op: 'create',
      kind: 'principle',
      card: renderCard('principle', entity, registry, draft.token),
      similar,
      expires_at: draft.expires_at,
    },
    next: [...commitNext(draft.token, config), recommendNext(config), ...(similar.length > 0 ? similar.map((s) => `Offer "refine ${s.id} instead" as an option`) : [])],
  };
}

export function loadTarget(registry: Registry, idInput: string, expected: number, kind: 'principle' | 'term' | 'relation', opts: { requireActive?: boolean } = {}): ResolvedRecord {
  const rec = registry.get(idInput, { followMerges: false });
  if (rec.kind !== kind) throw new PrinciplesError('E_USAGE', `${idInput} is a ${rec.kind}, not a ${kind}`);
  if (opts.requireActive !== false && rec.entity.status !== 'active') {
    throw new PrinciplesError('E_INVALID', `${String(rec.entity.id)} is ${String(rec.entity.status)}, not active`, { hint: 'Only active records can be changed' });
  }
  if (rec.version !== expected) {
    throw new PrinciplesError('E_VERSION_CONFLICT', `${String(rec.entity.id)} is at version ${rec.version}, not ${expected}`, {
      details: { current: rec.version },
      hint: `Re-read with principles show ${String(rec.entity.id)} and build the change again with --expected-version ${rec.version}`,
    });
  }
  return rec;
}

export const principleReviseSpec: CommandSpec = {
  usage: 'principle revise <id> --expected-version N [--editorial "<reason>"] [--firming] [--firm-reason "<reason>"]',
  options: {
    'expected-version': { type: 'string' },
    editorial: { type: 'string' },
    firming: { type: 'boolean' },
    'firm-reason': { type: 'string' },
    session: { type: 'string' },
  },
};

export function principleRevise(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, principleReviseSpec, { min: 1, max: 1 });
  const expected = requireVersion(str(values, 'expected-version'));
  const session = sessionFlag(str(values, 'session'));
  const firmRaw = str(values, 'firm-reason');
  const firmReason = firmRaw === undefined ? undefined : requireText(firmRaw, '--firm-reason');
  const patch = parseInput(readStdin(), `principle revise ${positionals[0]} --expected-version ${expected}`, 'principle');
  onlyKeys(patch, ['statement', 'rationale', 'strength', 'applies_when', 'exceptions', 'examples', 'terms', 'resolver', 'quotes'], 'the patch');
  raiseMultiline('principle', patch, 'principle revise');
  const { paths, config, registry } = openStore();
  const current = loadTarget(registry, positionals[0]!, expected, 'principle');
  const id = String(current.entity.id);

  const next: YamlMap = structuredClone(current.entity);
  const changed: string[] = [];
  for (const k of ['statement', 'rationale', 'strength', 'exceptions', 'examples', 'terms', 'resolver'] as const) {
    if (patch[k] === undefined) continue;
    if (stable(patch[k]) !== stable(current.entity[k])) changed.push(k);
    next[k] = patch[k] as YamlValue;
  }
  if (patch.applies_when !== undefined) {
    const aw = asMap(patch.applies_when);
    if (aw === undefined) throw new PrinciplesError('E_INVALID', 'applies_when must be a mapping', { field: 'applies_when' });
    onlyKeys(aw, ['summary', 'tags', 'keywords', 'paths'], 'applies_when');
    const merged = { ...(asMap(current.entity.applies_when) ?? {}), ...aw };
    if (stable(merged) !== stable(current.entity.applies_when)) changed.push('applies_when');
    next.applies_when = merged;
  }
  const newQuotes = buildQuotes(patch.quotes, session);
  if (newQuotes.length > 0) {
    const prov = asMap(next.provenance) ?? {};
    next.provenance = { ...prov, quotes: [...asList(prov.quotes), ...newQuotes] as YamlValue[] };
    changed.push('quotes');
  }
  if (changed.length === 0) {
    throw new PrinciplesError('E_INVALID', 'the patch changes nothing', { hint: 'Send only the fields whose values should change' });
  }

  const firming = flag(values, 'firming');
  const semanticFields = changed.filter((f) => SEMANTIC_FIELDS.includes(f));
  const semantic = semanticFields.length > 0;
  const baseMv = Number(current.entity.meaning_version);
  const at = now();
  let change: 'semantic' | 'editorial' | 'firming';
  let summary: string;
  if (firming && current.entity.maturity === 'workshop') {
    throw new PrinciplesError('E_INVALID', '--firming applies only to a tested or stable principle', {
      hint: 'A workshop principle is still being shaped; send a normal semantic change without --firming',
    });
  }
  if (firming && !semantic) {
    throw new PrinciplesError('E_INVALID', '--firming needs a change of meaning (statement, strength, applies_when, exceptions or resolver)');
  }
  if (semantic) {
    change = firming ? 'firming' : 'semantic';
    next.meaning_version = baseMv + 1;
    if (!firming) next.maturity = 'workshop';
    summary = describeChange(change, semanticFields);
  } else {
    const reason = str(values, 'editorial');
    if (reason === undefined || reason.trim() === '') {
      throw new PrinciplesError('E_USAGE', 'this change is editorial but no reason was given', { hint: 'This change is editorial; pass --editorial "<reason>"' });
    }
    change = 'editorial';
    summary = describeChange('editorial', changed, requireText(reason, '--editorial'));
  }
  next.version = current.version + 1;
  next.updated_at = at;
  const entry: YamlMap = {
    version: current.version + 1,
    meaning_version: Number(next.meaning_version),
    at,
    change,
    summary: truncateSummary(`${summary}${firmSuffix(firmReason)}`),
  };
  if (semantic && changed.includes('statement')) entry.previous_statement = String(current.entity.statement);
  next.history = [...asList(next.history), entry] as YamlValue[];

  raiseInvalid('principle', next, 'revised principle');
  if (changed.includes('terms')) checkTerms(registry, asList(next.terms));
  if (next.maturity === 'workshop' && (changed.includes('statement') || changed.includes('strength'))) raiseFirm(next, firmReason);

  const draft = createDraft(paths, {
    op: 'revise',
    kind: 'principle',
    entity: next,
    target_id: id,
    base_version: current.version,
    change: { type: change, changed_fields: changed, summary },
    ...(session !== undefined ? { session } : {}),
    ...(firmReason !== undefined ? { firm_reason: firmReason } : {}),
  });
  return {
    data: { token: draft.token, op: 'revise', change, changed_fields: changed, card: renderCard('principle', next, registry, draft.token), expires_at: draft.expires_at },
    next: [...commitNext(draft.token, config), recommendNext(config)],
  };
}

export const principleRetireSpec: CommandSpec = {
  usage: 'principle retire <id> --expected-version N --reason "<text>"',
  options: { 'expected-version': { type: 'string' }, reason: { type: 'string' }, session: { type: 'string' } },
};

export function principleRetire(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, principleRetireSpec, { min: 1, max: 1 });
  const expected = requireVersion(str(values, 'expected-version'));
  const reason = requireText(str(values, 'reason'), '--reason');
  const session = sessionFlag(str(values, 'session'));
  const { paths, config, registry } = openStore();
  const current = loadTarget(registry, positionals[0]!, expected, 'principle');
  const at = now();
  const summary = MESSAGES.retired(String(current.entity.id), reason);
  const next: YamlMap = {
    ...structuredClone(current.entity),
    status: 'retired',
    retired: { at, reason },
    version: current.version + 1,
    updated_at: at,
    history: [
      ...asList(current.entity.history),
      { version: current.version + 1, meaning_version: Number(current.entity.meaning_version), at, change: 'status', summary: truncateSummary(summary) },
    ] as YamlValue[],
  };
  raiseInvalid('principle', next, 'retired principle');
  const draft = createDraft(paths, {
    op: 'retire',
    kind: 'principle',
    entity: next,
    target_id: String(current.entity.id),
    base_version: current.version,
    change: { type: 'status', reason },
    ...(session !== undefined ? { session } : {}),
  });
  return {
    data: { token: draft.token, op: 'retire', kind: 'principle', card: renderCard('principle', next, registry, draft.token), expires_at: draft.expires_at },
    next: commitNext(draft.token, config),
  };
}

export const principleMergeSpec: CommandSpec = {
  usage: 'principle merge <id> --into <id2> --expected-version N',
  options: { 'expected-version': { type: 'string' }, into: { type: 'string' }, session: { type: 'string' } },
};

export function principleMerge(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, principleMergeSpec, { min: 1, max: 1 });
  const expected = requireVersion(str(values, 'expected-version'));
  const intoRaw = str(values, 'into');
  if (intoRaw === undefined) throw new PrinciplesError('E_USAGE', '--into <id> is required', { hint: 'Usage: principles principle merge <id> --into <id2> --expected-version N' });
  const session = sessionFlag(str(values, 'session'));
  const { paths, config, registry } = openStore();
  const current = loadTarget(registry, positionals[0]!, expected, 'principle');
  const target = registry.get(intoRaw, { followMerges: false });
  const intoId = String(target.entity.id);
  if (target.kind !== 'principle' || target.entity.status !== 'active') {
    throw new PrinciplesError('E_INVALID', `${intoId} must be an active principle to merge into`, { field: 'into' });
  }
  if (intoId === String(current.entity.id) || normalizeId(intoRaw) === current.entity.id) {
    throw new PrinciplesError('E_INVALID', 'a principle cannot be merged into itself', { field: 'into' });
  }
  const at = now();
  const summary = MESSAGES.merged(String(current.entity.id), intoId);
  const next: YamlMap = {
    ...structuredClone(current.entity),
    status: 'merged',
    successor: { id: intoId, kind: 'merged_into' },
    version: current.version + 1,
    updated_at: at,
    history: [
      ...asList(current.entity.history),
      { version: current.version + 1, meaning_version: Number(current.entity.meaning_version), at, change: 'status', summary: truncateSummary(summary) },
    ] as YamlValue[],
  };
  raiseInvalid('principle', next, 'merged principle');
  const mergedId = String(current.entity.id);
  const alsoPoints = registry.mergedInto(mergedId).map((r) => String(r.entity.id));
  const draft = createDraft(paths, {
    op: 'merge',
    kind: 'principle',
    entity: next,
    target_id: String(current.entity.id),
    base_version: current.version,
    change: { type: 'status', into: intoId },
    repoints: [...alsoPoints].sort(),
    ...(session !== undefined ? { session } : {}),
  });
  const card = [renderCard('principle', next, registry, draft.token), ...(alsoPoints.length > 0 ? [MESSAGES.alsoPoints(alsoPoints, intoId, mergedId)] : [])].join('\n');
  return {
    data: { token: draft.token, op: 'merge', kind: 'principle', card, also_points: alsoPoints, expires_at: draft.expires_at },
    next: commitNext(draft.token, config),
  };
}

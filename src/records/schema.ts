import type { ErrorDetail } from '../foundation/errors.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import { isId, type RecordKind } from './ids.ts';
import type { YamlMap, YamlValue } from '../foundation/yaml.ts';
import { RECORD_MESSAGES } from '../vocabulary/vocabulary.ts';

export const SCOPE_LEVELS = ['org', 'user', 'project', 'project_local'] as const;
export const PRINCIPLE_KINDS = ['principle', 'meta'] as const;
export const STATUSES = ['active', 'retired', 'superseded', 'merged', 'moved'] as const;
export const STRENGTHS = ['must', 'should', 'prefer'] as const;
export const MATURITIES = ['workshop', 'tested', 'stable'] as const;
export const ORIGINS = ['user_stated', 'elicited', 'inferred_from_correction', 'mined', 'imported'] as const;
export const HISTORY_CHANGES = ['created', 'semantic', 'editorial', 'status', 'maturity', 'firming'] as const;
export const SUCCESSOR_KINDS = ['merged_into', 'superseded_by', 'moved_to'] as const;
export const POLARITIES = ['good', 'bad'] as const;
export const RELATION_TYPES = ['precedes', 'refines', 'tension'] as const;
export const RELATION_STATUSES = ['active', 'retired'] as const;
export const RELATION_ORIGINS = ['user_decision', 'imported'] as const;
export const CASE_ROLES = ['applied', 'prevailed', 'yielded', 'conflicting', 'considered'] as const;
export const RESOLUTION_METHODS = ['relation', 'meta', 'user', 'precedent', 'none'] as const;
export const OUTCOMES = ['confirmed', 'corrected', 'rejected', 'unresolved'] as const;
export const RESOLVER_TYPES = ['specificity', 'strength', 'scope_order', 'recency', 'maturity', 'ask'] as const;

export type ScopeLevel = (typeof SCOPE_LEVELS)[number];
export type Strength = (typeof STRENGTHS)[number];
export type Maturity = (typeof MATURITIES)[number];
export type Status = (typeof STATUSES)[number];

export const SCHEMAS: Record<RecordKind, string> = {
  principle: 'principles/principle@1',
  term: 'principles/term@1',
  relation: 'principles/relation@1',
  case: 'principles/case@1',
};

export interface Scope { level: ScopeLevel; key: string }
export interface Quote { text: string; at: string; session?: string }
export interface Evidence { source: string; locator: string; excerpt: string }
export interface HistoryEntry {
  version: number;
  meaning_version?: number;
  at: string;
  change: (typeof HISTORY_CHANGES)[number];
  summary: string;
  previous_statement?: string;
  draft?: string;
}
export interface Ref { id: string; meaning_version: number }

export interface Principle {
  schema: string;
  id: string;
  slug: string;
  kind: (typeof PRINCIPLE_KINDS)[number];
  status: Status;
  scope: Scope;
  statement: string;
  rationale: string;
  strength: Strength;
  maturity: Maturity;
  maturity_pin?: { level: Maturity; at: string };
  applies_when: { summary: string; tags?: string[]; keywords?: string[]; paths?: string[] };
  exceptions?: string[];
  examples?: Array<{ polarity: (typeof POLARITIES)[number]; text: string }>;
  terms?: string[];
  resolver?: { type: (typeof RESOLVER_TYPES)[number]; params?: YamlMap };
  meaning_version: number;
  version: number;
  provenance: {
    origin: (typeof ORIGINS)[number];
    origin_store: string;
    drafted_by_model?: string;
    quotes?: Quote[];
    evidence?: Evidence[];
  };
  successor?: { id: string; kind: (typeof SUCCESSOR_KINDS)[number]; scope?: Scope };
  retired?: { at: string; reason: string };
  history: HistoryEntry[];
  created_at: string;
  updated_at: string;
  ext?: YamlMap;
}

export interface Term {
  schema: string;
  id: string;
  slug: string;
  term: string;
  status: Status;
  scope: Scope;
  definition: string;
  includes?: string[];
  excludes?: string[];
  examples?: string[];
  meaning_version: number;
  version: number;
  provenance: { origin: (typeof ORIGINS)[number]; origin_store: string; drafted_by_model?: string; quotes?: Quote[] };
  successor?: { id: string; kind: (typeof SUCCESSOR_KINDS)[number]; scope?: Scope };
  retired?: { at: string; reason: string };
  history: HistoryEntry[];
  created_at: string;
  updated_at: string;
  ext?: YamlMap;
}

export interface Relation {
  schema: string;
  id: string;
  type: (typeof RELATION_TYPES)[number];
  status: (typeof RELATION_STATUSES)[number];
  scope: Scope;
  from: Ref;
  to: Ref;
  when?: { tags_any?: string[]; tags_all?: string[]; projects?: string[]; note?: string };
  rationale: string;
  version: number;
  provenance: { origin: (typeof RELATION_ORIGINS)[number]; origin_store: string; case?: string; quotes?: Quote[] };
  history: HistoryEntry[];
  created_at: string;
  updated_at: string;
  ext?: YamlMap;
}

export interface Case {
  schema: string;
  id: string;
  at: string;
  session?: string;
  scope: Scope;
  context?: { project?: string; tags?: string[]; refs?: string[] };
  situation: string;
  principles: Array<{ id: string; meaning_version: number; role: (typeof CASE_ROLES)[number] }>;
  decision: string;
  resolution?: { method: (typeof RESOLUTION_METHODS)[number]; via?: string; note?: string };
  outcome: (typeof OUTCOMES)[number];
  feedback_quote?: string;
  produced?: string[];
  visibility: 'private' | 'shareable';
  version: number;
  provenance: { origin_store: string };
  created_at: string;
  updated_at: string;
  ext?: YamlMap;
}

export type AnyRecord = Principle | Term | Relation | Case;

interface Order { keys: string[]; children?: Record<string, Order>; items?: Record<string, Order> }

const SCOPE_ORDER: Order = { keys: ['level', 'key'] };
const QUOTE_ORDER: Order = { keys: ['text', 'at', 'session'] };
const HISTORY_ORDER: Order = { keys: ['version', 'meaning_version', 'at', 'change', 'summary', 'previous_statement', 'draft'] };
const SUCCESSOR_ORDER: Order = { keys: ['id', 'kind', 'scope'], children: { scope: SCOPE_ORDER } };
const REF_ORDER: Order = { keys: ['id', 'meaning_version'] };

const ORDERS: Record<RecordKind, Order> = {
  principle: {
    keys: [
      'schema', 'id', 'slug', 'kind', 'status', 'scope', 'statement', 'rationale', 'strength', 'maturity',
      'maturity_pin', 'applies_when', 'exceptions', 'examples', 'terms', 'resolver', 'meaning_version', 'version',
      'provenance', 'successor', 'retired', 'history', 'created_at', 'updated_at', 'ext',
    ],
    children: {
      scope: SCOPE_ORDER,
      maturity_pin: { keys: ['level', 'at'] },
      applies_when: { keys: ['summary', 'tags', 'keywords', 'paths'] },
      resolver: { keys: ['type', 'params'] },
      provenance: { keys: ['origin', 'origin_store', 'drafted_by_model', 'quotes', 'evidence'] },
      successor: SUCCESSOR_ORDER,
      retired: { keys: ['at', 'reason'] },
    },
    items: {
      examples: { keys: ['polarity', 'text'] },
      history: HISTORY_ORDER,
      'provenance.quotes': QUOTE_ORDER,
      'provenance.evidence': { keys: ['source', 'locator', 'excerpt'] },
    },
  },
  term: {
    keys: [
      'schema', 'id', 'slug', 'term', 'status', 'scope', 'definition', 'includes', 'excludes', 'examples',
      'meaning_version', 'version', 'provenance', 'successor', 'retired', 'history', 'created_at', 'updated_at', 'ext',
    ],
    children: {
      scope: SCOPE_ORDER,
      provenance: { keys: ['origin', 'origin_store', 'drafted_by_model', 'quotes'] },
      successor: SUCCESSOR_ORDER,
      retired: { keys: ['at', 'reason'] },
    },
    items: { history: HISTORY_ORDER, 'provenance.quotes': QUOTE_ORDER },
  },
  relation: {
    keys: [
      'schema', 'id', 'type', 'status', 'scope', 'from', 'to', 'when', 'rationale', 'version', 'provenance', 'history',
      'created_at', 'updated_at', 'ext',
    ],
    children: {
      scope: SCOPE_ORDER,
      from: REF_ORDER,
      to: REF_ORDER,
      when: { keys: ['tags_any', 'tags_all', 'projects', 'note'] },
      provenance: { keys: ['origin', 'origin_store', 'case', 'quotes'] },
    },
    items: { history: HISTORY_ORDER, 'provenance.quotes': QUOTE_ORDER },
  },
  case: {
    keys: [
      'schema', 'id', 'at', 'session', 'scope', 'context', 'situation', 'principles', 'decision', 'resolution',
      'outcome', 'feedback_quote', 'produced', 'visibility', 'version', 'provenance', 'created_at', 'updated_at', 'ext',
    ],
    children: {
      scope: SCOPE_ORDER,
      context: { keys: ['project', 'tags', 'refs'] },
      resolution: { keys: ['method', 'via', 'note'] },
      provenance: { keys: ['origin_store'] },
    },
    items: { principles: { keys: ['id', 'meaning_version', 'role'] } },
  },
};

function isPlainMap(v: unknown): v is YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function reorder(value: YamlMap, order: Order, itemOrders: Record<string, Order>, path: string): YamlMap {
  const out: YamlMap = {};
  const known = new Set(order.keys);
  const keys = [...order.keys.filter((k) => k in value), ...Object.keys(value).filter((k) => !known.has(k)).sort()];
  for (const k of keys) {
    const v = value[k];
    if (v === undefined) continue;
    const childPath = path === '' ? k : `${path}.${k}`;
    const childOrder = order.children?.[k];
    const itemOrder = itemOrders[childPath];
    if (isPlainMap(v) && childOrder !== undefined) out[k] = reorder(v, childOrder, itemOrders, childPath);
    else if (Array.isArray(v) && itemOrder !== undefined) {
      out[k] = v.map((item) => (isPlainMap(item) ? reorder(item, itemOrder, itemOrders, childPath) : item));
    } else out[k] = v;
  }
  return out;
}

export function canonicalize<T extends AnyRecord>(kind: RecordKind, record: T): T {
  const order = ORDERS[kind];
  return reorder(record as unknown as YamlMap, order, order.items ?? {}, '') as unknown as T;
}

export function knownTopLevelKeys(kind: RecordKind): string[] {
  return [...ORDERS[kind].keys];
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TAG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const STORE_ID_RE = /^st_[0-9A-Z]{8}$/;
const WHEN_KEYS = ['tags_any', 'tags_all', 'projects', 'note'];

export function isTimestamp(v: unknown): boolean {
  return typeof v === 'string' && TIMESTAMP_RE.test(v);
}

export function isStoreId(v: unknown): boolean {
  return typeof v === 'string' && STORE_ID_RE.test(v);
}

class Checker {
  readonly issues: ErrorDetail[] = [];
  private readonly root: YamlMap;
  constructor(root: YamlMap) {
    this.root = root;
  }

  get(path: string): YamlValue | undefined {
    let cur: YamlValue | undefined = this.root;
    for (const part of path.split('.')) {
      if (!isPlainMap(cur)) return undefined;
      cur = cur[part];
    }
    return cur;
  }

  add(field: string, message: string, hint?: string): void {
    const d: ErrorDetail = { code: 'E_INVALID', field, message };
    if (hint !== undefined) d.hint = hint;
    this.issues.push(d);
  }

  required(path: string): YamlValue | undefined {
    const v = this.get(path);
    if (v === undefined || v === null) this.add(path, 'is required');
    return v ?? undefined;
  }

  str(path: string, opts: { required?: boolean; max?: number; min?: number; pattern?: RegExp; hint?: string; oneLine?: boolean } = {}): void {
    const v = opts.required === false ? this.get(path) : this.required(path);
    if (v === undefined || v === null) return;
    if (typeof v !== 'string') return this.add(path, 'must be a string');
    if (opts.min !== undefined && v.trim().length < opts.min) this.add(path, `must be at least ${opts.min} characters`, opts.hint);
    if (opts.max !== undefined && v.length > opts.max) this.add(path, `must be at most ${opts.max} characters (got ${v.length})`, opts.hint);
    if (opts.pattern !== undefined && !opts.pattern.test(v)) this.add(path, `has an invalid format`, opts.hint);
    if (opts.oneLine === true && v.includes('\n')) this.add(path, 'must be a single line', opts.hint);
  }

  enumOf(path: string, values: readonly string[], required = true): void {
    const v = required ? this.required(path) : this.get(path);
    if (v === undefined || v === null) return;
    if (typeof v !== 'string' || !values.includes(v)) this.add(path, `must be one of: ${values.join(', ')}`);
  }

  int(path: string, min: number, required = true): void {
    const v = required ? this.required(path) : this.get(path);
    if (v === undefined || v === null) return;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min) this.add(path, `must be an integer >= ${min}`);
  }

  timestamp(path: string, required = true): void {
    this.str(path, { required, pattern: TIMESTAMP_RE, hint: 'Use RFC3339 UTC, e.g. 2026-11-29T15:04:00Z' });
  }

  id(path: string, kind: 'principle' | 'term' | 'relation' | 'case' | 'session', required = true): void {
    const v = required ? this.required(path) : this.get(path);
    if (v === undefined || v === null) return;
    if (!isId(v, kind)) this.add(path, `must be a ${kind} id`);
  }

  strList(path: string, opts: { pattern?: RegExp; max?: number; itemMax?: number; hint?: string; idKind?: 'principle' | 'term' | 'relation' | 'case' } = {}): void {
    const v = this.get(path);
    if (v === undefined || v === null) return;
    if (!Array.isArray(v)) return this.add(path, 'must be a list');
    if (opts.max !== undefined && v.length > opts.max) this.add(path, `must have at most ${opts.max} items`);
    v.forEach((item, i) => {
      const p = `${path}[${i}]`;
      if (typeof item !== 'string') return this.add(p, 'must be a string');
      if (opts.pattern !== undefined && !opts.pattern.test(item)) this.add(p, 'has an invalid format', opts.hint);
      if (opts.itemMax !== undefined && item.length > opts.itemMax) this.add(p, `must be at most ${opts.itemMax} characters`);
      if (opts.idKind !== undefined && !isId(item, opts.idKind)) this.add(p, `must be a ${opts.idKind} id`);
    });
  }

  list(path: string, each: (itemPath: string, item: YamlValue) => void, opts: { required?: boolean; max?: number; min?: number } = {}): void {
    const v = opts.required === true ? this.required(path) : this.get(path);
    if (v === undefined || v === null) return;
    if (!Array.isArray(v)) return this.add(path, 'must be a list');
    if (opts.min !== undefined && v.length < opts.min) this.add(path, `must have at least ${opts.min} items`);
    if (opts.max !== undefined && v.length > opts.max) this.add(path, `must have at most ${opts.max} items`);
    v.forEach((item, i) => each(`${path}[${i}]`, item));
  }

  sub(path: string): Checker {
    const value = path.endsWith(']') ? this.itemAt(path) : this.get(path);
    const child = new Checker(isPlainMap(value) ? value : {});
    const parent = this;
    child.add = (field: string, message: string, hint?: string) => parent.add(`${path}.${field}`, message, hint);
    return child;
  }

  private itemAt(path: string): YamlValue | undefined {
    const m = /^(.*)\[(\d+)\]$/.exec(path);
    if (!m) return undefined;
    const list = this.get(m[1]!);
    return Array.isArray(list) ? list[Number(m[2])] : undefined;
  }
}

function checkCommon(c: Checker, kind: RecordKind, opts: { history: boolean }): void {
  const schema = c.get('schema');
  if (schema !== SCHEMAS[kind]) c.add('schema', `must be "${SCHEMAS[kind]}"`);
  c.id('id', kind);
  c.enumOf('scope.level', SCOPE_LEVELS);
  c.str('scope.key', { min: 1 });
  c.int('version', 1);
  c.timestamp('created_at');
  c.timestamp('updated_at');
  c.str('provenance.origin_store', { pattern: STORE_ID_RE, hint: 'A store id looks like st_ABCD1234' });
  const ext = c.get('ext');
  if (ext !== undefined && !isPlainMap(ext)) c.add('ext', 'must be a mapping');
  if (opts.history) {
    c.list('history', (p) => {
      const h = c.sub(p);
      h.int('version', 1);
      h.int('meaning_version', 1, false);
      h.timestamp('at');
      h.enumOf('change', HISTORY_CHANGES);
      h.str('summary', { min: 1, max: 300 });
      h.str('previous_statement', { required: false, max: 600 });
      h.str('draft', { required: false, pattern: /^D-[0-9A-HJKMNP-TV-Z]{7}$/ });
    }, { required: true, min: 1 });
  }
}

function checkQuotes(c: Checker, path: string): void {
  c.list(path, (p) => {
    const q = c.sub(p);
    q.str('text', { min: 1, max: 1000 });
    q.timestamp('at');
    q.id('session', 'session', false);
  });
}

function checkLifecycle(c: Checker): void {
  c.enumOf('status', STATUSES);
  const status = c.get('status');
  if (status === 'merged' || status === 'superseded' || status === 'moved') {
    c.required('successor');
    c.enumOf('successor.kind', SUCCESSOR_KINDS);
    const succ = c.get('successor.id');
    if (succ !== undefined && !isId(succ)) c.add('successor.id', 'must be an id');
  }
  if (status === 'retired') {
    c.timestamp('retired.at');
    c.str('retired.reason', { min: 1, max: 400 });
  }
}

export function validatePrinciple(record: YamlMap): ErrorDetail[] {
  const c = new Checker(record);
  checkCommon(c, 'principle', { history: true });
  c.str('slug', { max: 48, pattern: SLUG_RE, hint: 'Use lowercase words joined by hyphens' });
  c.enumOf('kind', PRINCIPLE_KINDS);
  checkLifecycle(c);
  c.str('statement', { min: 1, max: 200, oneLine: true, hint: 'One sentence, at most 200 characters' });
  c.str('rationale', { min: 1, max: 600, pattern: /^Because\b/, hint: 'Start with "Because" and stay under 600 characters' });
  c.enumOf('strength', STRENGTHS);
  c.enumOf('maturity', MATURITIES);
  if (c.get('maturity_pin') !== undefined) {
    c.enumOf('maturity_pin.level', MATURITIES);
    c.timestamp('maturity_pin.at');
  }
  c.str('applies_when.summary', { min: 1, max: 300 });
  c.strList('applies_when.tags', { pattern: TAG_RE, max: 12, hint: 'Tags are lowercase words joined by hyphens' });
  c.strList('applies_when.keywords', { max: 20, itemMax: 60 });
  c.strList('applies_when.paths', { max: 20, itemMax: 200 });
  c.strList('exceptions', { max: 10, itemMax: 300 });
  c.list('examples', (p) => {
    const e = c.sub(p);
    e.enumOf('polarity', POLARITIES);
    e.str('text', { min: 1, max: 400 });
  }, { max: 4 });
  c.strList('terms', { idKind: 'term', max: 12 });
  if (c.get('kind') === 'meta' && c.get('resolver') !== undefined) {
    c.enumOf('resolver.type', RESOLVER_TYPES);
    const params = c.get('resolver.params');
    if (params !== undefined && !isPlainMap(params)) c.add('resolver.params', 'must be a mapping');
  } else if (c.get('resolver') !== undefined) {
    c.add('resolver', 'only meta-principles may have a resolver');
  }
  c.int('meaning_version', 1);
  c.enumOf('provenance.origin', ORIGINS);
  c.str('provenance.drafted_by_model', { required: false, max: 100 });
  checkQuotes(c, 'provenance.quotes');
  c.list('provenance.evidence', (p) => {
    const e = c.sub(p);
    e.str('source', { min: 1, max: 300 });
    e.str('locator', { min: 1, max: 300 });
    e.str('excerpt', { min: 1, max: 1000 });
  });
  return c.issues;
}

export function validateTerm(record: YamlMap): ErrorDetail[] {
  const c = new Checker(record);
  checkCommon(c, 'term', { history: true });
  c.str('slug', { max: 48, pattern: SLUG_RE, hint: 'Use lowercase words joined by hyphens' });
  c.str('term', { min: 1, max: 80, oneLine: true });
  checkLifecycle(c);
  c.str('definition', { min: 1, max: 600 });
  c.strList('includes', { max: 20, itemMax: 300 });
  c.strList('excludes', { max: 20, itemMax: 300 });
  c.strList('examples', { max: 10, itemMax: 300 });
  c.int('meaning_version', 1);
  c.enumOf('provenance.origin', ORIGINS);
  checkQuotes(c, 'provenance.quotes');
  return c.issues;
}

export function validateRelation(record: YamlMap): ErrorDetail[] {
  const c = new Checker(record);
  checkCommon(c, 'relation', { history: true });
  c.enumOf('type', RELATION_TYPES);
  c.enumOf('status', RELATION_STATUSES);
  for (const end of ['from', 'to']) {
    c.id(`${end}.id`, 'principle');
    c.int(`${end}.meaning_version`, 1);
  }
  if (c.get('from.id') !== undefined && c.get('from.id') === c.get('to.id')) c.add('to.id', 'must differ from from.id');
  if (c.get('type') === 'tension') {
    const a = c.get('from.id');
    const b = c.get('to.id');
    if (typeof a === 'string' && typeof b === 'string' && a > b) c.add('from.id', 'tension relations store the lower id in "from"');
  }
  const when = c.get('when');
  if (when !== undefined) {
    if (!isPlainMap(when) || Object.keys(when).some((k) => !WHEN_KEYS.includes(k))) c.add('when', RECORD_MESSAGES.whenShape);
  }
  c.strList('when.tags_any', { pattern: TAG_RE });
  c.strList('when.tags_all', { pattern: TAG_RE });
  c.strList('when.projects', { itemMax: 200 });
  c.str('when.note', { required: false, max: 300 });
  c.str('rationale', { min: 1, max: 400 });
  c.enumOf('provenance.origin', RELATION_ORIGINS);
  c.id('provenance.case', 'case', false);
  checkQuotes(c, 'provenance.quotes');
  return c.issues;
}

export function validateCase(record: YamlMap): ErrorDetail[] {
  const c = new Checker(record);
  checkCommon(c, 'case', { history: false });
  c.timestamp('at');
  c.id('session', 'session', false);
  c.str('context.project', { required: false, max: 200 });
  c.strList('context.tags', { pattern: TAG_RE });
  c.strList('context.refs', { itemMax: 300 });
  c.str('situation', { min: 1, max: 600 });
  c.list('principles', (p) => {
    const e = c.sub(p);
    e.id('id', 'principle');
    e.int('meaning_version', 1);
    e.enumOf('role', CASE_ROLES);
  }, { required: true });
  c.str('decision', { min: 1, max: 400 });
  if (c.get('resolution') !== undefined) {
    c.enumOf('resolution.method', RESOLUTION_METHODS);
    c.str('resolution.via', { required: false, max: 100 });
    c.str('resolution.note', { required: false, max: 400 });
  }
  c.enumOf('outcome', OUTCOMES);
  c.str('feedback_quote', { required: false, max: 1000 });
  c.strList('produced', { max: 20 });
  c.enumOf('visibility', ['private', 'shareable']);
  return c.issues;
}

const VALIDATORS: Record<RecordKind, (r: YamlMap) => ErrorDetail[]> = {
  principle: validatePrinciple,
  term: validateTerm,
  relation: validateRelation,
  case: validateCase,
};

export function validate(kind: RecordKind, record: YamlMap): ErrorDetail[] {
  return VALIDATORS[kind](record);
}

export function assertValid(kind: RecordKind, record: YamlMap): void {
  const issues = validate(kind, record);
  if (issues.length > 0) {
    throw new PrinciplesError('E_INVALID', `${kind} ${String(record.id ?? '')} is invalid`, { issues });
  }
}

const MULTILINE_RE = /[\n\r\u2028\u2029]/;

function multilineValues(kind: RecordKind, input: YamlMap): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  const listOf = (field: string, v: unknown): void => {
    if (Array.isArray(v)) v.forEach((x, i) => out.push([`${field}[${i}]`, x]));
  };
  if (kind === 'principle') {
    out.push(['rationale', input.rationale]);
    listOf('exceptions', input.exceptions);
    if (Array.isArray(input.examples)) input.examples.forEach((e, i) => out.push([`examples[${i}].text`, isPlainMap(e) ? e.text : undefined]));
    out.push(['applies_when.summary', isPlainMap(input.applies_when) ? input.applies_when.summary : undefined]);
  } else if (kind === 'term') {
    out.push(['definition', input.definition]);
    listOf('includes', input.includes);
    listOf('excludes', input.excludes);
    listOf('examples', input.examples);
  } else if (kind === 'relation') {
    out.push(['when.note', isPlainMap(input.when) ? input.when.note : undefined]);
  }
  return out;
}

export function multilineFieldsOf(kind: RecordKind, input: YamlMap): string[] {
  return multilineValues(kind, input).flatMap(([field, value]) => (typeof value === 'string' && MULTILINE_RE.test(value) ? [field] : []));
}

export function multilineIssues(kind: RecordKind, input: YamlMap): ErrorDetail[] {
  return multilineFieldsOf(kind, input).map((field) => ({ code: 'E_INVALID', field, message: RECORD_MESSAGES.multiline, hint: RECORD_MESSAGES.multilineHint }));
}

export function unknownTopLevelKeys(kind: RecordKind, record: YamlMap): string[] {
  const known = new Set(ORDERS[kind].keys);
  known.add('ext');
  return Object.keys(record).filter((k) => !known.has(k));
}

const ABSOLUTE_WORDS = ['always', 'never', 'must', 'every', 'none', 'all', 'nothing', 'everything', 'nobody', 'forbidden', 'mandatory'];
const ABSOLUTE_RE = new RegExp(`\\b(${ABSOLUTE_WORDS.join('|')})\\b`, 'gi');

export function absoluteWords(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(ABSOLUTE_RE)) found.add(m[1]!.toLowerCase());
  return [...found];
}

export interface FirmnessIssue { field: string; message: string }

export function firmnessIssues(p: { statement?: unknown; strength?: unknown; maturity?: unknown }): FirmnessIssue[] {
  if (p.maturity !== undefined && p.maturity !== 'workshop') return [];
  const issues: FirmnessIssue[] = [];
  if (p.strength === 'must') issues.push({ field: 'strength', message: 'strength "must" on a new (workshop) principle' });
  if (typeof p.statement === 'string') {
    const words = absoluteWords(p.statement);
    if (words.length > 0) issues.push({ field: 'statement', message: `absolute wording on a new principle: ${words.join(', ')}` });
  }
  return issues;
}

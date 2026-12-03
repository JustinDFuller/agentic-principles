import { PrinciplesError } from '../foundation/errors.ts';
import { STORE_MESSAGES } from '../vocabulary/vocabulary.ts';
import type { RecordKind } from '../records/ids.ts';
import type { ScannedFile, StoredRecord } from './backends/backend.ts';
import { allScans, lineageKey, type Registry, type RegistrySource } from './registry.ts';
import type { YamlMap, YamlValue } from '../foundation/yaml.ts';

export type ViolationCode =
  | 'MISSING_SOURCE'
  | 'UNPARSEABLE'
  | 'UNREADABLE'
  | 'INVALID'
  | 'MISSING_ID'
  | 'COLLISION'
  | 'DANGLING_REFERENCE'
  | 'INDEX_DAMAGED'
  | 'INVALID_SOURCE'
  | 'SUCCESSOR_CYCLE'
  | 'LEDGER_DAMAGED';

const MAX_SUCCESSOR_HOPS = 5;

export interface StoreViolation {
  code: ViolationCode;
  source: string;
  locator?: string;
  id?: string;
  message: string;
}

interface Entry {
  source: string;
  locator: string;
  record: StoredRecord;
}

function asMap(v: YamlValue | undefined): YamlMap | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : undefined;
}

function asList(v: YamlValue | undefined): YamlValue[] {
  return Array.isArray(v) ? v : [];
}

function scanSource(registry: Registry, source: RegistrySource, violations: StoreViolation[]): ScannedFile[] {
  const idx = registry.indexFor(source);
  if (idx === null) return allScans(source.backend);
  const state = idx.index.state();
  if (state.status === 'damaged') {
    violations.push({
      code: 'INDEX_DAMAGED',
      source: idx.source.config.name,
      locator: idx.index.path,
      message: `the index is damaged: ${state.message}; delete ${idx.index.path}, it is rebuilt from the store`,
    });
    return allScans(source.backend);
  }
  const fingerprint = registry.fingerprintOf(source);
  if (state.status === 'ok' && state.fingerprint === fingerprint) return state.files;
  const files = allScans(source.backend);
  idx.index.rebuild(files, fingerprint);
  return files;
}

function collisions(entries: Entry[]): StoreViolation[] {
  const byId = new Map<string, Entry[]>();
  for (const e of entries) byId.set(e.record.id, [...(byId.get(e.record.id) ?? []), e]);
  const out: StoreViolation[] = [];
  for (const [id, group] of byId) {
    const first = group[0]!;
    const clash = group.some((e) => e !== first && (e.source === first.source || lineageKey(e.record) !== lineageKey(first.record)));
    if (!clash) continue;
    const names = [...new Set(group.map((e) => e.source))].join(', ');
    out.push({
      code: 'COLLISION',
      source: first.source,
      locator: first.locator,
      id,
      message: `${id} names unrelated records in ${names}; an id must name one record, with one origin_store and created_at`,
    });
  }
  return out;
}

function references(entries: Entry[]): StoreViolation[] {
  const kinds = new Map<string, RecordKind>();
  for (const e of entries) kinds.set(e.record.id, e.record.kind);
  const out: StoreViolation[] = [];
  const check = (e: Entry, field: string, id: string, want: RecordKind | 'any'): void => {
    const found = want === 'any' ? kinds.has(id) : kinds.get(id) === want;
    if (found) return;
    out.push({
      code: 'DANGLING_REFERENCE',
      source: e.source,
      locator: e.locator,
      id: e.record.id,
      message: `${field} refers to ${id}, which is not ${want === 'any' ? 'a record in the store' : `a ${want} in the store`}`,
    });
  };
  for (const e of entries) {
    const entity = e.record.entity;
    if (e.record.kind === 'principle') {
      asList(entity.terms).forEach((t, i) => {
        if (typeof t === 'string') check(e, `terms[${i}]`, t, 'term');
      });
    }
    if (e.record.kind === 'relation') {
      for (const end of ['from', 'to'] as const) {
        const id = asMap(entity[end])?.id;
        if (typeof id === 'string') check(e, `${end}.id`, id, 'principle');
      }
    }
    if (e.record.kind === 'case') {
      asList(entity.principles).forEach((p, i) => {
        const id = asMap(p)?.id;
        if (typeof id === 'string') check(e, `principles[${i}].id`, id, 'principle');
      });
    }
    const successor = asMap(entity.successor)?.id;
    if (typeof successor === 'string') check(e, 'successor.id', successor, 'any');
  }
  return out;
}

function successorCycles(entries: Entry[]): StoreViolation[] {
  const next = new Map<string, string>();
  for (const e of entries) {
    const successor = asMap(e.record.entity.successor)?.id;
    if (typeof successor === 'string' && !next.has(e.record.id)) next.set(e.record.id, successor);
  }
  const out: StoreViolation[] = [];
  for (const e of entries) {
    if (!next.has(e.record.id)) continue;
    const seen = new Set<string>([e.record.id]);
    let cur = next.get(e.record.id);
    let hops = 0;
    let broken = false;
    while (cur !== undefined) {
      hops += 1;
      if (seen.has(cur) || hops > MAX_SUCCESSOR_HOPS) {
        broken = true;
        break;
      }
      seen.add(cur);
      cur = next.get(cur);
    }
    if (broken) {
      out.push({ code: 'SUCCESSOR_CYCLE', source: e.source, locator: e.locator, id: e.record.id, message: STORE_MESSAGES.successorCycle(e.record.id) });
    }
  }
  return out;
}

export function checkStoreInvariants(registry: Registry): StoreViolation[] {
  const violations: StoreViolation[] = [];
  const entries: Entry[] = [];
  for (const source of registry.readable()) {
    const name = source.config.name;
    const problem = source.backend.sourceProblem();
    if (problem !== null) {
      violations.push({ code: 'MISSING_SOURCE', source: name, locator: 'SOURCE.yaml', message: problem });
      continue;
    }
    for (const issue of source.backend.integrityIssues()) {
      violations.push({ code: issue.code, source: name, locator: issue.locator, message: issue.message });
    }
    for (const file of scanSource(registry, source, violations)) {
      for (const p of file.problems) violations.push({ code: p.code, source: name, locator: file.locator, message: p.message });
      if (file.record !== null) entries.push({ source: name, locator: file.locator, record: file.record });
    }
  }
  return [...violations, ...collisions(entries), ...references(entries), ...successorCycles(entries)];
}

export function assertStoreInvariants(registry: Registry): void {
  const violations = checkStoreInvariants(registry);
  if (violations.length === 0) return;
  const first = violations[0]!;
  throw new PrinciplesError('E_STORE_INVARIANT', `The principle store has ${violations.length} problem(s). First: ${first.locator ?? first.id ?? first.source}: ${first.message}`, {
    hint: 'Run principles doctor to see every problem and fix what it can',
    details: { violations },
  });
}

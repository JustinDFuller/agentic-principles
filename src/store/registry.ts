import { FilesBackend } from './backends/files.ts';
import { JsonIndexBackend, filterRecords } from './backends/json-index.ts';
import type { Backend, LedgerEvent, ListFilter, PutResult, SourceRole, StoredRecord } from './backends/backend.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import { PREFIXES, RECORD_KINDS, didYouMean, generateId, normalizeId, recordKindOfId, type IdKind, type RecordKind } from '../records/ids.ts';
import type { Scope, ScopeLevel } from '../records/schema.ts';
import type { YamlMap } from '../foundation/yaml.ts';

// Composes several sources into one view: routes writes to the scope's
// primary, merges reads, follows merge forwarding, and reports collisions and
// divergence. Index-role sources are derived caches: they serve list() for the
// source they index while fresh, and are never written directly. Untrusted
// sources are ignored entirely.

export interface SourceConfig {
  name: string;
  backend: 'files' | 'json-index';
  role: SourceRole;
  scope: { level: ScopeLevel; key?: string };
  indexes?: string; // for an index source: the name of the source it caches
  path: string; // absolute; "~/" is expanded by the caller
  trusted: boolean;
}

export interface ResolvedRecord extends StoredRecord {
  source: string;
  scope: Scope;
  forwarded_from: string[];
  warnings: string[];
}

export interface RegistrySource {
  config: SourceConfig;
  backend: Backend;
}

const MAX_FORWARD_HOPS = 5;
const MAX_ID_TRIES = 10;

interface Hit {
  source: RegistrySource;
  record: StoredRecord;
}

function asMap(v: unknown): YamlMap | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : undefined;
}

function lineageKey(rec: StoredRecord): string {
  const origin = asMap(rec.entity.provenance)?.origin_store;
  return JSON.stringify([origin ?? null, rec.entity.created_at ?? null]);
}

export class Registry {
  private readonly sources: RegistrySource[];
  // Primary fingerprints are a directory walk, so each is computed once per
  // registry and dropped whenever this registry writes.
  private readonly fingerprints = new Map<RegistrySource, string>();

  constructor(sources: RegistrySource[]) {
    this.sources = sources.filter((s) => s.config.trusted);
  }

  static fromConfigs(configs: SourceConfig[]): Registry {
    const sources: RegistrySource[] = [];
    for (const config of configs) {
      if (!config.trusted) continue;
      const backend =
        config.backend === 'json-index'
          ? new JsonIndexBackend({ path: config.path, scope: { level: config.scope.level, key: config.scope.key ?? '' }, role: config.role })
          : new FilesBackend({ root: config.path, role: config.role });
      sources.push({ config, backend });
    }
    return new Registry(sources);
  }

  sourceNames(): string[] {
    return this.sources.map((s) => s.config.name);
  }

  private indexFor(source: RegistrySource): { source: RegistrySource; index: JsonIndexBackend } | null {
    const found = this.sources.find((s) => s.config.role === 'index' && s.config.indexes === source.config.name);
    return found !== undefined && found.backend instanceof JsonIndexBackend ? { source: found, index: found.backend } : null;
  }

  private fingerprintOf(source: RegistrySource): string {
    let fp = this.fingerprints.get(source);
    if (fp === undefined) {
      fp = source.backend.fingerprint();
      this.fingerprints.set(source, fp);
    }
    return fp;
  }

  // Serves a list from the index while its fingerprint matches the primary's;
  // otherwise reads the primary and refreshes the index. A failed rebuild
  // never fails the read.
  private recordsFrom(source: RegistrySource, kind: RecordKind, filter?: ListFilter): StoredRecord[] {
    const idx = this.indexFor(source);
    if (idx === null) return source.backend.list(kind, filter);
    let fp: string;
    try {
      fp = this.fingerprintOf(source);
      if (idx.index.indexedFingerprint() === fp) return idx.index.list(kind, filter);
    } catch {
      return source.backend.list(kind, filter);
    }
    const all = RECORD_KINDS.flatMap((k) => source.backend.list(k));
    try {
      idx.index.rebuild(all, fp);
    } catch {
      // best effort
    }
    return filterRecords(all, kind, filter);
  }

  // Forces every index to be rebuilt from its primary.
  rebuildIndexes(): Array<{ index: string; indexes: string; records: number; path: string }> {
    const out: Array<{ index: string; indexes: string; records: number; path: string }> = [];
    for (const source of this.readable()) {
      const idx = this.indexFor(source);
      if (idx === null) continue;
      const fp = source.backend.fingerprint();
      const all = RECORD_KINDS.flatMap((k) => source.backend.list(k));
      idx.index.rebuild(all, fp);
      this.fingerprints.set(source, fp);
      out.push({ index: idx.source.config.name, indexes: source.config.name, records: all.length, path: idx.index.path });
    }
    return out;
  }

  // Sources that serve reads: everything trusted except indexes.
  private readable(): RegistrySource[] {
    return this.sources.filter((s) => s.config.role !== 'index');
  }

  primaryFor(level: ScopeLevel): RegistrySource {
    const found = this.sources.find((s) => s.config.role === 'primary' && s.config.scope.level === level);
    if (found === undefined) {
      throw new PrinciplesError('E_NO_WRITABLE_SOURCE', `no primary source is configured for scope "${level}"`, {
        hint: 'Add a trusted source with role "primary" for this scope to config.yaml',
        details: { level },
      });
    }
    return found;
  }

  allocateId(kind: IdKind, generate: (kind: IdKind) => string = generateId): string {
    const prefix = PREFIXES[kind];
    const kinds = RECORD_KINDS.filter((k) => PREFIXES[k] === prefix);
    for (let i = 0; i < MAX_ID_TRIES; i++) {
      const id = generate(kind);
      const taken = this.readable().some((s) => kinds.some((k) => s.backend.get(k, id) !== null));
      if (!taken) return id;
    }
    throw new PrinciplesError('E_INTERNAL', `could not allocate a free ${kind} id after ${MAX_ID_TRIES} tries`);
  }

  private knownIds(): string[] {
    const ids = new Set<string>();
    for (const s of this.readable()) {
      for (const k of RECORD_KINDS) for (const r of s.backend.list(k)) if (typeof r.entity.id === 'string') ids.add(r.entity.id);
    }
    return [...ids];
  }

  private notFound(input: string): PrinciplesError {
    return new PrinciplesError('E_NOT_FOUND', `no record with id "${input}"`, {
      details: { did_you_mean: didYouMean(input, this.knownIds()) },
    });
  }

  // Picks the winning hit among the hits for one id (no forwarding).
  private resolveHits(id: string, kind: RecordKind, hits: Hit[]): ResolvedRecord {
    // Records that failed validation have no trustworthy lineage, so they take
    // part in lineage and winner selection only when nothing valid exists.
    const valid = hits.filter((h) => h.record.valid);
    const candidates = valid.length > 0 ? valid : hits;

    if (valid.length > 1) {
      const first = lineageKey(valid[0]!.record);
      if (valid.some((h) => lineageKey(h.record) !== first)) {
        throw new PrinciplesError('E_COLLISION', `${id} refers to different records in different sources`, {
          hint: 'Two unrelated records share this id; resolve it with doctor',
          details: { id, sources: valid.map((h) => h.source.config.name) },
        });
      }
    }

    const live = candidates.filter((h) => h.record.entity.status !== 'moved');
    const pool = live.length > 0 ? live : candidates;

    const rank = (h: Hit): [number, number] => [h.source.config.role === 'primary' ? 1 : 0, h.record.version];
    const winner = pool.reduce((best, h) => {
      const [bp, bv] = rank(best);
      const [hp, hv] = rank(h);
      return hp > bp || (hp === bp && hv > bv) ? h : best;
    });

    const warnings: string[] = [];
    for (const h of pool) {
      if (h !== winner && h.record.version !== winner.record.version) {
        warnings.push(
          `divergent: ${h.source.config.name} has version ${h.record.version}, ${winner.source.config.name} has ${winner.record.version}`,
        );
      }
    }
    if (!winner.record.valid) {
      warnings.push(`invalid: ${winner.record.errors[0]?.message ?? 'record failed validation'}`);
    }

    const scope = asMap(winner.record.entity.scope);
    return {
      ...winner.record,
      kind,
      source: winner.source.config.name,
      scope: {
        level: (scope?.level ?? winner.source.config.scope.level) as ScopeLevel,
        key: String(scope?.key ?? winner.source.config.scope.key ?? ''),
      },
      forwarded_from: [],
      warnings,
    };
  }

  private lookup(id: string, kind: RecordKind): ResolvedRecord | null {
    const hits: Hit[] = [];
    for (const source of this.readable()) {
      const record = source.backend.get(kind, id);
      if (record !== null) hits.push({ source, record });
    }
    if (hits.length === 0) return null;
    return this.resolveHits(id, kind, hits);
  }

  get(idInput: string, opts: { followMerges?: boolean } = {}): ResolvedRecord {
    const followMerges = opts.followMerges ?? true;
    const normalized = normalizeId(idInput);
    const kind = normalized === null ? null : recordKindOfId(normalized);
    if (normalized === null || kind === null) throw this.notFound(idInput);

    const first = this.lookup(normalized, kind);
    if (first === null) throw this.notFound(idInput);
    let current: ResolvedRecord = first;

    const chain: string[] = [];
    const seen = new Set<string>([normalized]);
    while (followMerges && current.entity.status === 'merged') {
      const nextId: unknown = asMap(current.entity.successor)?.id;
      if (typeof nextId !== 'string') break;
      const currentId = String(current.entity.id);
      if (seen.has(nextId)) {
        throw new PrinciplesError('E_INTERNAL', `merge forwarding cycle at ${nextId}`, { details: { chain: [...chain, currentId] } });
      }
      if (chain.length >= MAX_FORWARD_HOPS) {
        throw new PrinciplesError('E_INTERNAL', `merge forwarding exceeds ${MAX_FORWARD_HOPS} hops`, { details: { chain: [...chain, currentId] } });
      }
      const nextKind = recordKindOfId(nextId);
      const next: ResolvedRecord | null = nextKind === null ? null : this.lookup(nextId, nextKind);
      if (next === null) throw this.notFound(nextId);
      chain.push(currentId);
      seen.add(nextId);
      current = next;
    }
    current.forwarded_from = chain;
    return current;
  }

  // A colliding id is returned marked invalid with a "collision:" warning instead of throwing, so one bad record cannot break listings (callers skip invalid records; doctor reports them).
  list(kind: RecordKind, filter?: ListFilter): ResolvedRecord[] {
    const byId = new Map<string, Hit[]>();
    for (const source of this.readable()) {
      for (const record of this.recordsFrom(source, kind, filter)) {
        const id = record.entity.id;
        if (typeof id !== 'string') continue;
        const hits = byId.get(id) ?? [];
        hits.push({ source, record });
        byId.set(id, hits);
      }
    }
    return [...byId.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, hits]) => {
        try {
          return this.resolveHits(id, kind, hits);
        } catch (e) {
          if (!(e instanceof PrinciplesError && e.code === 'E_COLLISION')) throw e;
          const hit = hits.find((h) => h.source.config.role === 'primary') ?? hits[0]!;
          return {
            ...hit.record,
            kind,
            valid: false,
            source: hit.source.config.name,
            scope: { level: hit.source.config.scope.level, key: String(hit.source.config.scope.key ?? '') },
            forwarded_from: [],
            warnings: [`collision: ${e.message}`],
          };
        }
      });
  }

  write(kind: RecordKind, entity: YamlMap, expectedVersion: number | null, body?: string): PutResult & { source: string } {
    const level = asMap(entity.scope)?.level;
    if (typeof level !== 'string') {
      throw new PrinciplesError('E_INVALID', 'record has no scope.level', { field: 'scope.level' });
    }
    const target = this.primaryFor(level as ScopeLevel);
    const prov = { ...(asMap(entity.provenance) ?? {}) };
    if (prov.origin_store === undefined || prov.origin_store === null || prov.origin_store === '') {
      prov.origin_store = target.backend.describe().store_id;
    }
    const prepared: YamlMap = { ...entity, provenance: prov };
    const result = target.backend.put({ kind, entity: prepared, ...(body === undefined ? {} : { body }) }, expectedVersion);
    this.fingerprints.clear();
    this.fanOut(target, kind, prepared, result);
    return { ...result, source: target.config.name };
  }

  // v1 does not mirror. When mirrors and indexes are added, this pushes the
  // written snapshot to every `mirror` source with the same scope (best effort,
  // via an outbox) and refreshes indexes. Failures must never fail the write.
  private fanOut(_primary: RegistrySource, _kind: RecordKind, _entity: YamlMap, _result: PutResult): void {
    // intentionally a no-op in v1
  }

  appendLedger(level: ScopeLevel, events: LedgerEvent[]): void {
    this.primaryFor(level).backend.append('ledger', events);
    this.fingerprints.clear();
  }

  readLedger(since?: string): LedgerEvent[] {
    const all: LedgerEvent[] = [];
    for (const s of this.readable()) all.push(...s.backend.readStream('ledger', since));
    return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  }
}

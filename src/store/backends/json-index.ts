import { existsSync, readFileSync } from 'node:fs';
import { writeFileAtomic } from '../../foundation/atomic.ts';
import { now } from '../../foundation/clock.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import type { RecordKind } from '../../records/ids.ts';
import type { Scope } from '../../records/schema.ts';
import type { YamlMap } from '../../foundation/yaml.ts';
import type { Backend, Capabilities, LedgerEvent, ListFilter, PutInput, PutResult, SourceDescription, SourceRole, StoredRecord } from './backend.ts';

// A derived, read-optimized cache of another source's records. It is
// bookkeeping: it can be deleted at any time and rebuilt from the primary. It
// is only fresh while its stored fingerprint matches the primary's.

export const INDEX_FORMAT_VERSION = 1;

const CAPABILITIES: Capabilities = {
  write: false,
  optimistic_concurrency: false,
  filter_pushdown: true,
  search_lexical: false,
  search_semantic: false,
  append_log: false,
  change_feed: false,
  history: false,
  human_editable: false,
  durable: false,
  purge: false,
};

interface IndexFile {
  fingerprint: string;
  built_at: string;
  records: StoredRecord[];
}

export interface JsonIndexOptions {
  path: string;
  scope: Scope;
  role?: SourceRole;
}

// Same semantics as FilesBackend.list, so serving from the index never
// changes what a caller sees.
export function filterRecords(records: StoredRecord[], kind: RecordKind, filter: ListFilter = {}): StoredRecord[] {
  return records
    .filter((r) => r.kind === kind)
    .filter((r) => filter.ids === undefined || filter.ids.includes(String(r.entity.id)))
    .filter((r) => filter.status === undefined || filter.status.includes(String(r.entity.status)))
    .filter((r) => {
      if (filter.tags_any === undefined) return true;
      const tags = ((r.entity.applies_when as YamlMap | undefined)?.tags ?? []) as string[];
      return filter.tags_any.some((t) => tags.includes(t));
    })
    .sort((a, b) => String(a.entity.id).localeCompare(String(b.entity.id)));
}

export class JsonIndexBackend implements Backend {
  readonly path: string;
  private readonly scope: Scope;
  private readonly role: SourceRole;
  private loaded: IndexFile | null | undefined;

  constructor(opts: JsonIndexOptions) {
    this.path = opts.path;
    this.scope = opts.scope;
    this.role = opts.role ?? 'index';
  }

  private load(): IndexFile | null {
    if (this.loaded !== undefined) return this.loaded;
    this.loaded = null;
    if (!existsSync(this.path)) return null;
    try {
      const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<IndexFile>;
      if (typeof parsed.fingerprint === 'string' && Array.isArray(parsed.records)) {
        this.loaded = { fingerprint: parsed.fingerprint, built_at: String(parsed.built_at ?? ''), records: parsed.records };
      }
    } catch {
      // a damaged cache is the same as no cache; the next read rebuilds it
    }
    return this.loaded;
  }

  describe(): SourceDescription {
    return {
      backend: 'json-index',
      format_version: INDEX_FORMAT_VERSION,
      store_id: `index:${this.path}`,
      scope: this.scope,
      role: this.role,
      capabilities: CAPABILITIES,
    };
  }

  get(kind: RecordKind, id: string): StoredRecord | null {
    return this.load()?.records.find((r) => r.kind === kind && r.entity.id === id) ?? null;
  }

  list(kind: RecordKind, filter?: ListFilter): StoredRecord[] {
    return filterRecords(this.load()?.records ?? [], kind, filter);
  }

  put(_input: PutInput, _expectedVersion: number | null): PutResult {
    throw new PrinciplesError('E_READ_ONLY', 'an index is derived and read-only', { hint: 'Write to the primary source; the index follows' });
  }

  append(_stream: 'ledger', _events: LedgerEvent[]): void {
    throw new PrinciplesError('E_READ_ONLY', 'an index is derived and read-only');
  }

  readStream(): LedgerEvent[] {
    return [];
  }

  // The index has no store of its own to hash; this is the fingerprint it was
  // built against, or '' when there is no usable index.
  fingerprint(): string {
    return this.indexedFingerprint() ?? '';
  }

  indexedFingerprint(): string | null {
    return this.load()?.fingerprint ?? null;
  }

  rebuild(records: StoredRecord[], fingerprint: string): void {
    const file: IndexFile = { fingerprint, built_at: now(), records };
    writeFileAtomic(this.path, `${JSON.stringify(file)}\n`);
    this.loaded = file;
  }
}

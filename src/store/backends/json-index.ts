import { existsSync, readFileSync } from 'node:fs';
import { writeFileAtomic } from '../../foundation/atomic.ts';
import { now } from '../../foundation/clock.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import type { RecordKind } from '../../records/ids.ts';
import type { Scope } from '../../records/schema.ts';
import {
  filterRecords,
  recordsOf,
  type Backend,
  type Capabilities,
  type IntegrityIssue,
  type LedgerEvent,
  type ListFilter,
  type PutInput,
  type PutResult,
  type ScannedFile,
  type SourceDescription,
  type SourceRole,
  type StoredRecord,
} from './backend.ts';

export const INDEX_FORMAT_VERSION = 2;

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
  format_version: number;
  fingerprint: string;
  built_at: string;
  files: ScannedFile[];
}

export type IndexState =
  | { status: 'missing' }
  | { status: 'stale' }
  | { status: 'damaged'; message: string }
  | { status: 'ok'; fingerprint: string; files: ScannedFile[] };

export interface JsonIndexOptions {
  path: string;
  scope: Scope;
  role?: SourceRole;
}

function isIndexFile(v: unknown): v is IndexFile {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Partial<IndexFile>;
  return m.format_version === INDEX_FORMAT_VERSION && typeof m.fingerprint === 'string' && typeof m.built_at === 'string' && Array.isArray(m.files);
}

function isOlderFormat(v: unknown): boolean {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const version = (v as { format_version?: unknown }).format_version;
  return version === undefined || (typeof version === 'number' && version < INDEX_FORMAT_VERSION);
}

function parseIndex(text: string): IndexState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { status: 'damaged', message: `not valid JSON (${(e as Error).message})` };
  }
  if (isOlderFormat(parsed)) return { status: 'stale' };
  if (!isIndexFile(parsed)) return { status: 'damaged', message: 'does not have the format_version, fingerprint, built_at and files of an index' };
  return { status: 'ok', fingerprint: parsed.fingerprint, files: parsed.files };
}

export class JsonIndexBackend implements Backend {
  readonly path: string;
  private readonly scope: Scope;
  private readonly role: SourceRole;
  private loaded: IndexState | undefined;

  constructor(opts: JsonIndexOptions) {
    this.path = opts.path;
    this.scope = opts.scope;
    this.role = opts.role ?? 'index';
  }

  state(): IndexState {
    if (this.loaded !== undefined) return this.loaded;
    if (!existsSync(this.path)) {
      this.loaded = { status: 'missing' };
      return this.loaded;
    }
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      throw new PrinciplesError('E_INDEX', `Could not read or write the index at ${this.path}: ${e.message}`, {
        hint: `Delete ${this.path}; it is rebuilt from the store`,
      });
    }
    this.loaded = parseIndex(text);
    return this.loaded;
  }

  private okState(): Extract<IndexState, { status: 'ok' }> {
    const s = this.state();
    if (s.status === 'ok') return s;
    if (s.status === 'damaged') {
      throw new PrinciplesError('E_STORE_INVARIANT', `${this.path} is damaged: ${s.message}`, {
        hint: `Delete ${this.path}; it is rebuilt from the store`,
        details: { locator: this.path },
      });
    }
    throw new PrinciplesError('E_INDEX', `Could not read the index at ${this.path}: the file does not exist`, {
      hint: 'Run principles index rebuild',
    });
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

  sourceProblem(): string | null {
    return null;
  }

  scan(kind: RecordKind): ScannedFile[] {
    const s = this.state();
    if (s.status === 'missing' || s.status === 'stale') return [];
    return this.okState().files.filter((f) => f.kind === kind);
  }

  get(kind: RecordKind, id: string): StoredRecord | null {
    return recordsOf(this.scan(kind)).find((r) => r.id === id) ?? null;
  }

  list(kind: RecordKind, filter?: ListFilter): StoredRecord[] {
    return filterRecords(recordsOf(this.scan(kind)), kind, filter);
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

  fingerprint(): string {
    return this.indexedFingerprint() ?? '';
  }

  refresh(): void {
    this.loaded = undefined;
  }

  integrityIssues(): IntegrityIssue[] {
    return [];
  }

  indexedFingerprint(): string | null {
    const s = this.state();
    if (s.status === 'missing' || s.status === 'stale') return null;
    return this.okState().fingerprint;
  }

  rebuild(files: ScannedFile[], fingerprint: string): void {
    const file: IndexFile = { format_version: INDEX_FORMAT_VERSION, fingerprint, built_at: now(), files };
    try {
      writeFileAtomic(this.path, `${JSON.stringify(file)}\n`);
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      throw new PrinciplesError('E_INDEX', `Could not read or write the index at ${this.path}: ${e.message}`, {
        hint: `Delete ${this.path}; it is rebuilt from the store`,
      });
    }
    this.loaded = { status: 'ok', fingerprint, files };
  }
}

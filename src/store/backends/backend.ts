import type { RecordKind } from '../../records/ids.ts';
import type { Scope } from '../../records/schema.ts';
import type { YamlMap } from '../../foundation/yaml.ts';
import { PrinciplesError } from '../../foundation/errors.ts';

export type SourceRole = 'primary' | 'mirror' | 'index';

export interface Capabilities {
  write: boolean;
  optimistic_concurrency: boolean;
  filter_pushdown: boolean;
  search_lexical: boolean;
  search_semantic: boolean;
  append_log: boolean;
  change_feed: boolean;
  history: boolean;
  human_editable: boolean;
  durable: boolean;
  purge: boolean;
}

export interface SourceDescription {
  backend: string;
  format_version: number;
  store_id: string;
  scope: Scope;
  role: SourceRole;
  capabilities: Capabilities;
}

export interface StoredRecord {
  kind: RecordKind;
  id: string;
  entity: YamlMap;
  body: string;
  version: number;
  hash: string;
  locator: string;
}

export interface ScanProblem {
  code: 'UNPARSEABLE' | 'INVALID' | 'MISSING_ID' | 'UNREADABLE';
  message: string;
  field?: string;
  line?: number;
}

export interface IntegrityIssue {
  code: 'INVALID_SOURCE' | 'LEDGER_DAMAGED';
  locator: string;
  message: string;
}

export interface ScannedFile {
  kind: RecordKind;
  locator: string;
  problems: ScanProblem[];
  record: StoredRecord | null;
}

export interface ListFilter {
  ids?: string[];
  status?: string[];
  tags_any?: string[];
}

export interface PutInput {
  kind: RecordKind;
  entity: YamlMap;
  body?: string;
}

export interface PutResult {
  version: number;
  hash: string;
  locator: string;
}

export interface LedgerEvent {
  at: string;
  session?: string;
  id: string;
  mv: number;
  outcome: 'confirmed' | 'corrected' | 'unchallenged';
  case?: string;
}

export interface Backend {
  describe(): SourceDescription;
  sourceProblem(): string | null;
  scan(kind: RecordKind): ScannedFile[];
  get(kind: RecordKind, id: string): StoredRecord | null;
  list(kind: RecordKind, filter?: ListFilter): StoredRecord[];
  put(input: PutInput, expectedVersion: number | null): PutResult;
  append(stream: 'ledger', events: LedgerEvent[]): void;
  readStream(stream: 'ledger', since?: string): LedgerEvent[];
  fingerprint(): string;
  refresh(): void;
  integrityIssues(): IntegrityIssue[];
  purge?(kind: RecordKind, id: string): void;
}

export function recordsOf(files: ScannedFile[]): StoredRecord[] {
  const broken = files.find((f) => f.problems.length > 0);
  if (broken !== undefined) {
    const first = broken.problems[0]!;
    throw new PrinciplesError('E_STORE_INVARIANT', `${broken.locator} is damaged: ${first.message}`, {
      hint: 'Run principles doctor to see every problem and fix what it can',
      details: { locator: broken.locator },
    });
  }
  return files.flatMap((f) => (f.record === null ? [] : [f.record]));
}

export function filterRecords(records: StoredRecord[], kind: RecordKind, filter: ListFilter = {}): StoredRecord[] {
  return records
    .filter((r) => r.kind === kind)
    .filter((r) => filter.ids === undefined || filter.ids.includes(r.id))
    .filter((r) => filter.status === undefined || filter.status.includes(String(r.entity.status)))
    .filter((r) => {
      if (filter.tags_any === undefined) return true;
      const tags = ((r.entity.applies_when as YamlMap | undefined)?.tags ?? []) as string[];
      return filter.tags_any.some((t) => tags.includes(t));
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

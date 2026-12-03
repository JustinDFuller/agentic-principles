import type { RecordKind } from '../../records/ids.ts';
import type { Scope } from '../../records/schema.ts';
import type { YamlMap } from '../../foundation/yaml.ts';

// The storage contract. Backends store and return records; they never rank
// search results or apply policy, so behaviour is identical whichever backend
// serves a scope.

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

// A record as stored. `valid: false` means a hand edit broke it; the entity is
// still returned so `doctor` can report it, but the registry won't use it.
export interface StoredRecord {
  kind: RecordKind;
  entity: YamlMap;
  body: string;
  version: number;
  hash: string;
  locator: string;
  valid: boolean;
  errors: Array<{ code: string; message: string; field?: string; line?: number }>;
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
  get(kind: RecordKind, id: string): StoredRecord | null;
  list(kind: RecordKind, filter?: ListFilter): StoredRecord[];
  // `expectedVersion` null means "create": fails with E_ID_EXISTS if the id is
  // taken. Otherwise it must equal the stored version or E_VERSION_CONFLICT.
  // The backend assigns the new version and returns it.
  put(input: PutInput, expectedVersion: number | null): PutResult;
  append(stream: 'ledger', events: LedgerEvent[]): void;
  readStream(stream: 'ledger', since?: string): LedgerEvent[];
  fingerprint(): string;
  purge?(kind: RecordKind, id: string): void;
}

import { createHash, randomInt } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
  appendFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PrinciplesError } from '../../foundation/errors.ts';
import { recordKindOfId, type RecordKind } from '../../records/ids.ts';
import { canonicalize, validate, type AnyRecord, type Scope } from '../../records/schema.ts';
import { parseFrontMatter, parseYaml, stringifyFrontMatter, stringifyYaml, type YamlMap } from '../../foundation/yaml.ts';
import {
  filterRecords,
  recordsOf,
  type Backend,
  type Capabilities,
  type LedgerEvent,
  type ListFilter,
  type PutInput,
  type PutResult,
  type ScannedFile,
  type ScanProblem,
  type SourceDescription,
  type SourceRole,
  type StoredRecord,
} from './backend.ts';

export const FORMAT_VERSION = 1;
export const SOURCE_FILE = 'SOURCE.yaml';
export const DIRS: Record<RecordKind, string> = {
  principle: 'principles',
  term: 'terms',
  relation: 'relations',
  case: 'cases',
};

const CAPABILITIES: Capabilities = {
  write: true,
  optimistic_concurrency: true,
  filter_pushdown: false,
  search_lexical: false,
  search_semantic: false,
  append_log: true,
  change_feed: false,
  history: true,
  human_editable: true,
  durable: true,
  purge: false,
};

export function newStoreId(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let body = '';
  for (let i = 0; i < 8; i++) body += alphabet[randomInt(alphabet.length)];
  return `st_${body}`;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function writeAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${randomInt(1e9)}`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(p);
  }
  return out;
}

export interface FilesBackendOptions {
  root: string;
  role?: SourceRole;
}

interface ScanEntry {
  path: string;
  file: ScannedFile;
}

export class FilesBackend implements Backend {
  readonly root: string;
  private readonly role: SourceRole;
  private description: SourceDescription | null = null;
  private scans = new Map<RecordKind, ScanEntry[]>();

  constructor(opts: FilesBackendOptions) {
    this.root = opts.root;
    this.role = opts.role ?? 'primary';
  }

  static initialize(root: string, scope: Scope, createdAt: string): FilesBackend {
    if (existsSync(join(root, SOURCE_FILE))) {
      throw new PrinciplesError('E_ID_EXISTS', `a store already exists at ${root}`);
    }
    mkdirSync(root, { recursive: true });
    for (const d of Object.values(DIRS)) mkdirSync(join(root, d), { recursive: true });
    mkdirSync(join(root, 'ledger'), { recursive: true });
    const source: YamlMap = {
      schema: 'principles/source@1',
      store_id: newStoreId(),
      format_version: FORMAT_VERSION,
      scope: { level: scope.level, key: scope.key },
      created_at: createdAt,
    };
    writeAtomic(join(root, SOURCE_FILE), stringifyYaml(source));
    return new FilesBackend({ root });
  }

  static exists(root: string): boolean {
    return existsSync(join(root, SOURCE_FILE));
  }

  describe(): SourceDescription {
    if (this.description !== null) return this.description;
    const path = join(this.root, SOURCE_FILE);
    if (!existsSync(path)) throw new PrinciplesError('E_NOT_INITIALIZED', `no store at ${this.root}`);
    const src = parseYaml(readFileSync(path, 'utf8'));
    const scope = src.scope as YamlMap | undefined;
    this.description = {
      backend: 'files',
      format_version: Number(src.format_version ?? FORMAT_VERSION),
      store_id: String(src.store_id),
      scope: { level: String(scope?.level ?? 'user') as Scope['level'], key: String(scope?.key ?? 'local') },
      role: this.role,
      capabilities: { ...CAPABILITIES, write: this.role !== 'index' },
    };
    return this.description;
  }

  sourceProblem(): string | null {
    if (!existsSync(join(this.root, SOURCE_FILE))) return `${SOURCE_FILE} is missing; the store cannot be identified`;
    try {
      this.describe();
      return null;
    } catch (e) {
      if (!(e instanceof PrinciplesError)) throw e;
      return e.message;
    }
  }

  private scanEntries(kind: RecordKind): ScanEntry[] {
    let entries = this.scans.get(kind);
    if (entries === undefined) {
      entries = walk(join(this.root, DIRS[kind])).map((path) => this.readFile(kind, path));
      this.scans.set(kind, entries);
    }
    return entries;
  }

  scan(kind: RecordKind): ScannedFile[] {
    return this.scanEntries(kind).map((e) => e.file);
  }

  private readFile(kind: RecordKind, path: string): ScanEntry {
    const text = readFileSync(path, 'utf8');
    const locator = relative(this.root, path);
    const hash = sha256(text);
    let doc;
    try {
      doc = parseFrontMatter(text);
    } catch (e) {
      if (!(e instanceof PrinciplesError)) throw e;
      const line = typeof e.details.line === 'number' ? (e.details.line as number) : undefined;
      const problem: ScanProblem = { code: 'UNPARSEABLE', message: e.message, ...(line === undefined ? {} : { line }) };
      return { path, file: { kind, locator, problems: [problem], record: null } };
    }
    const problems: ScanProblem[] = [];
    if (typeof doc.data.id !== 'string') problems.push({ code: 'MISSING_ID', message: 'the front matter has no string "id"' });
    const first = validate(kind, doc.data)[0];
    if (first !== undefined) {
      problems.push({ code: 'INVALID', message: first.field === undefined ? first.message : `${first.field}: ${first.message}`, ...(first.field === undefined ? {} : { field: first.field }) });
    }
    const record: StoredRecord | null =
      problems.length === 0
        ? {
            kind,
            id: String(doc.data.id),
            entity: doc.data,
            body: doc.body,
            version: typeof doc.data.version === 'number' ? doc.data.version : 0,
            hash,
            locator,
          }
        : null;
    return { path, file: { kind, locator, problems, record } };
  }

  get(kind: RecordKind, id: string): StoredRecord | null {
    if (recordKindOfId(id) !== kind) return null;
    return recordsOf(this.scan(kind)).find((r) => r.id === id) ?? null;
  }

  list(kind: RecordKind, filter: ListFilter = {}): StoredRecord[] {
    return filterRecords(recordsOf(this.scan(kind)), kind, filter);
  }

  expectedPath(kind: RecordKind, entity: YamlMap): string {
    return this.pathFor(kind, entity);
  }

  private pathFor(kind: RecordKind, entity: YamlMap): string {
    const id = String(entity.id);
    if (kind === 'case') {
      const at = String(entity.at ?? entity.created_at ?? '');
      const yyyy = at.slice(0, 4) || '0000';
      const mm = at.slice(5, 7) || '00';
      return join(this.root, DIRS.case, yyyy, mm, `${id}.md`);
    }
    if (kind === 'relation') return join(this.root, DIRS.relation, `${id}.md`);
    const slug = typeof entity.slug === 'string' && entity.slug !== '' ? `--${entity.slug}` : '';
    return join(this.root, DIRS[kind], `${id}${slug}.md`);
  }

  put(input: PutInput, expectedVersion: number | null): PutResult {
    const desc = this.describe();
    if (!desc.capabilities.write) throw new PrinciplesError('E_READ_ONLY', `source ${this.root} is read-only`);
    const id = String(input.entity.id);
    if (recordKindOfId(id) !== input.kind) {
      throw new PrinciplesError('E_INVALID', `id ${id} is not a ${input.kind} id`, { field: 'id' });
    }
    const scope = input.entity.scope as YamlMap | undefined;
    if (scope?.level !== desc.scope.level) {
      throw new PrinciplesError('E_SCOPE_MISMATCH', `record scope ${String(scope?.level)} does not match source scope ${desc.scope.level}`);
    }
    const existing = this.get(input.kind, id);
    if (expectedVersion === null && existing !== null) {
      throw new PrinciplesError('E_ID_EXISTS', `${id} already exists`, { details: { current: existing.version } });
    }
    if (expectedVersion !== null) {
      if (existing === null) throw new PrinciplesError('E_NOT_FOUND', `${id} does not exist`);
      if (existing.version !== expectedVersion) {
        throw new PrinciplesError('E_VERSION_CONFLICT', `${id} is at version ${existing.version}, not ${expectedVersion}`, {
          details: { current: existing.version },
          hint: 'Re-read the record and apply the change again',
        });
      }
    }
    const version = (existing?.version ?? 0) + 1;
    const entity = canonicalize(input.kind, { ...input.entity, version } as unknown as AnyRecord) as unknown as YamlMap;
    const issues = validate(input.kind, entity);
    if (issues.length > 0) throw new PrinciplesError('E_INVALID', `${input.kind} ${id} is invalid`, { issues });
    const text = stringifyFrontMatter({ data: entity, body: input.body ?? existing?.body ?? '' });
    const path = this.pathFor(input.kind, entity);
    const oldPath = this.scanEntries(input.kind).find((e) => e.file.record?.id === id)?.path;
    writeAtomic(path, text);
    if (oldPath !== undefined && oldPath !== path && existsSync(oldPath)) unlinkSync(oldPath);
    this.scans.clear();
    return { version, hash: sha256(text), locator: relative(this.root, path) };
  }

  append(stream: 'ledger', events: LedgerEvent[]): void {
    if (events.length === 0) return;
    const byMonth = new Map<string, string[]>();
    for (const e of events) {
      const month = e.at.slice(0, 7);
      const lines = byMonth.get(month) ?? [];
      lines.push(JSON.stringify(e));
      byMonth.set(month, lines);
    }
    for (const [month, lines] of byMonth) {
      const path = join(this.root, stream, `${month}.jsonl`);
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${lines.join('\n')}\n`);
    }
  }

  readStream(stream: 'ledger', since?: string): LedgerEvent[] {
    const dir = join(this.root, stream);
    if (!existsSync(dir)) return [];
    const out: LedgerEvent[] = [];
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.jsonl')).sort()) {
      for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
        if (line.trim() === '') continue;
        const e = JSON.parse(line) as LedgerEvent;
        if (since === undefined || e.at >= since) out.push(e);
      }
    }
    return out;
  }

  fingerprint(): string {
    const entries: string[] = [];
    const addEntry = (p: string): void => {
      const st = statSync(p);
      entries.push(`${relative(this.root, p)}\t${st.size}\t${st.mtimeMs}`);
    };
    const visit = (dir: string): void => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const p = join(dir, entry.name);
        if (entry.isDirectory()) visit(p);
        else if (entry.isFile()) addEntry(p);
      }
    };
    const source = join(this.root, SOURCE_FILE);
    if (existsSync(source)) addEntry(source);
    for (const d of Object.values(DIRS)) visit(join(this.root, d));
    return sha256(entries.sort().join('\n'));
  }

  refresh(): void {
    this.scans.clear();
  }
}

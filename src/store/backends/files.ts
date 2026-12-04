import { createHash, randomInt } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { writeFileAtomic } from '../../foundation/atomic.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { ifPresent, isHidden, listVisible } from '../../foundation/scan.ts';
import { recordKindOfId, type RecordKind } from '../../records/ids.ts';
import { SCOPE_LEVELS, canonicalize, isStoreId, isTimestamp, validate, type AnyRecord, type Scope } from '../../records/schema.ts';
import { STORE_MESSAGES } from '../../vocabulary/vocabulary.ts';
import { parseFrontMatter, parseYaml, stringifyFrontMatter, stringifyYaml, type YamlMap } from '../../foundation/yaml.ts';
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
  type ScanProblem,
  type SourceDescription,
  type SourceRole,
  type StoredRecord,
} from './backend.ts';

export const FORMAT_VERSION = 1;
export const SOURCE_FILE = 'SOURCE.yaml';
export const GITIGNORE_FILE = '.gitignore';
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

function asMap(v: unknown): YamlMap | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : undefined;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

const LEDGER_OUTCOMES = ['confirmed', 'corrected', 'unchallenged'];

function ledgerLineProblem(line: string): string | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return STORE_MESSAGES.ledgerProblems.notJson;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return STORE_MESSAGES.ledgerProblems.notObject;
  const o = v as YamlMap;
  if (typeof o.at !== 'string') return STORE_MESSAGES.ledgerProblems.at;
  if (typeof o.id !== 'string') return STORE_MESSAGES.ledgerProblems.id;
  if (typeof o.mv !== 'number') return STORE_MESSAGES.ledgerProblems.mv;
  if (typeof o.outcome !== 'string' || !LEDGER_OUTCOMES.includes(o.outcome)) return STORE_MESSAGES.ledgerProblems.outcome;
  return null;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (isHidden(entry.name)) continue;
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
    writeFileAtomic(join(root, SOURCE_FILE), stringifyYaml(source));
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
      return messageOf(e);
    }
  }

  private scanEntries(kind: RecordKind): ScanEntry[] {
    let entries = this.scans.get(kind);
    if (entries === undefined) {
      entries = walk(join(this.root, DIRS[kind]))
        .map((path) => this.readFile(kind, path))
        .filter((e): e is ScanEntry => e !== null);
      this.scans.set(kind, entries);
    }
    return entries;
  }

  scan(kind: RecordKind): ScannedFile[] {
    return this.scanEntries(kind).map((e) => e.file);
  }

  private readFile(kind: RecordKind, path: string): ScanEntry | null {
    const locator = relative(this.root, path);
    let text: string | null;
    try {
      text = ifPresent(() => readFileSync(path, 'utf8'));
    } catch (e) {
      return { path, file: { kind, locator, problems: [{ code: 'UNREADABLE', message: messageOf(e) }], record: null } };
    }
    if (text === null) return null;
    const hash = sha256(text);
    let doc;
    try {
      doc = parseFrontMatter(text);
    } catch (e) {
      if (!(e instanceof PrinciplesError)) {
        return { path, file: { kind, locator, problems: [{ code: 'UNREADABLE', message: messageOf(e) }], record: null } };
      }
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
    if (existsSync(path) && !this.ownedBy(path, id)) {
      throw new PrinciplesError('E_STORE_INVARIANT', STORE_MESSAGES.belongsToAnother(relative(this.root, path)), {
        hint: STORE_MESSAGES.belongsToAnotherHint,
      });
    }
    const oldPath = this.scanEntries(input.kind).find((e) => e.file.record?.id === id)?.path;
    if (oldPath !== undefined && oldPath !== path && existsSync(oldPath)) {
      mkdirSync(dirname(path), { recursive: true });
      renameSync(oldPath, path);
    }
    writeFileAtomic(path, text);
    this.scans.clear();
    return { version, hash: sha256(text), locator: relative(this.root, path) };
  }

  private ownedBy(path: string, id: string): boolean {
    const text = readFileSync(path, 'utf8');
    try {
      return parseFrontMatter(text).data.id === id;
    } catch (e) {
      if (!(e instanceof PrinciplesError)) throw e;
      return false;
    }
  }

  integrityIssues(): IntegrityIssue[] {
    return [...this.sourceIssues(), ...this.ledgerIssues()];
  }

  private sourceIssues(): IntegrityIssue[] {
    const src = parseYaml(readFileSync(join(this.root, SOURCE_FILE), 'utf8'));
    const scope = asMap(src.scope);
    const problems: Array<[string, string]> = [];
    if (src.schema !== 'principles/source@1') problems.push(['schema', STORE_MESSAGES.sourceProblems.schema]);
    if (!isStoreId(src.store_id)) problems.push(['store_id', STORE_MESSAGES.sourceProblems.storeId]);
    if (src.format_version !== FORMAT_VERSION) problems.push(['format_version', STORE_MESSAGES.sourceProblems.formatVersion]);
    if (typeof scope?.level !== 'string' || !(SCOPE_LEVELS as readonly string[]).includes(scope.level)) {
      problems.push(['scope.level', STORE_MESSAGES.sourceProblems.scopeLevel(SCOPE_LEVELS)]);
    }
    if (typeof scope?.key !== 'string' || scope.key === '') problems.push(['scope.key', STORE_MESSAGES.sourceProblems.scopeKey]);
    if (!isTimestamp(src.created_at)) problems.push(['created_at', STORE_MESSAGES.sourceProblems.createdAt]);
    return problems.map(([field, problem]) => ({
      code: 'INVALID_SOURCE',
      locator: SOURCE_FILE,
      message: STORE_MESSAGES.invalidSource(field, problem),
    }));
  }

  private ledgerIssues(): IntegrityIssue[] {
    const dir = join(this.root, 'ledger');
    const out: IntegrityIssue[] = [];
    for (const name of listVisible(dir)) {
      const locator = join('ledger', name);
      const path = join(dir, name);
      const st = ifPresent(() => lstatSync(path));
      if (st === null) continue;
      if (!name.endsWith('.jsonl') || !st.isFile()) {
        out.push({ code: 'LEDGER_DAMAGED', locator, message: STORE_MESSAGES.ledgerNotRegular(locator) });
        continue;
      }
      const text = ifPresent(() => readFileSync(path, 'utf8'));
      if (text === null) continue;
      text.split('\n').forEach((line, i) => {
        if (line.trim() === '') return;
        const problem = ledgerLineProblem(line);
        if (problem !== null) out.push({ code: 'LEDGER_DAMAGED', locator, message: STORE_MESSAGES.ledgerLine(locator, i + 1, problem) });
      });
    }
    return out;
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
      const existing = ifPresent(() => readFileSync(path, 'utf8')) ?? '';
      const head = existing === '' || existing.endsWith('\n') ? existing : `${existing}\n`;
      writeFileAtomic(path, `${head}${lines.join('\n')}\n`);
    }
  }

  readStream(stream: 'ledger', since?: string): LedgerEvent[] {
    const dir = join(this.root, stream);
    const out: LedgerEvent[] = [];
    for (const name of listVisible(dir).filter((n) => n.endsWith('.jsonl'))) {
      const text = ifPresent(() => readFileSync(join(dir, name), 'utf8'));
      if (text === null) continue;
      for (const line of text.split('\n')) {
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
      const st = ifPresent(() => statSync(p));
      if (st === null) return;
      entries.push(`${relative(this.root, p)}\t${st.size}\t${st.mtimeMs}`);
    };
    const visit = (dir: string): void => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (isHidden(entry.name)) continue;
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

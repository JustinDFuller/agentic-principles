import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { DIRS, FilesBackend, SOURCE_FILE } from '../../store/backends/files.ts';
import { loadConfig, openRegistry, resolvePaths, sourceConfigs, type Config } from '../../store/config.ts';
import { checkStoreInvariants, type ViolationCode } from '../../store/invariants.ts';
import { staleRelations } from '../../conflicts/stale.ts';
import { DOCTOR_MESSAGES, MESSAGES } from '../../vocabulary/vocabulary.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { recordKindOfId, type RecordKind } from '../../records/ids.ts';
import { unknownTopLevelKeys, validate } from '../../records/schema.ts';
import { parseFrontMatter, parseYaml } from '../../foundation/yaml.ts';
import { flag, parseCmd, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export interface Issue {
  severity: 'error' | 'warning';
  code: string;
  source: string;
  locator: string;
  message: string;
  fixable: boolean;
  line?: number;
}

export interface Fixed {
  code: string;
  source: string;
  locator: string;
  action: string;
}

const TMP_RE = /\.tmp-\d+(?:-\d+)?$/;
const SCAN_CODES: Record<ViolationCode, string[]> = {
  MISSING_SOURCE: ['MISSING_SOURCE', 'E_YAML'],
  UNPARSEABLE: ['E_YAML'],
  UNREADABLE: ['UNREADABLE'],
  INVALID: ['E_INVALID'],
  MISSING_ID: [],
  COLLISION: [],
  DANGLING_REFERENCE: [],
  INDEX_DAMAGED: [],
  INVALID_SOURCE: [],
  SUCCESSOR_CYCLE: [],
  LEDGER_DAMAGED: [],
};

function isSymlink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

function symlinkIssue(source: string, locator: string): Issue {
  return { severity: 'warning', code: 'SYMLINKED_DIRECTORY', source, locator, message: DOCTOR_MESSAGES.symlinked(locator), fixable: false };
}

function unreadableIssue(source: string, locator: string, e: unknown): Issue {
  return { severity: 'error', code: 'UNREADABLE', source, locator, message: e instanceof Error ? e.message : String(e), fixable: false };
}
const KIND_OF_DIR = new Map<string, RecordKind>(Object.entries(DIRS).map(([k, d]) => [d, k as RecordKind]));

function walkAll(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkAll(p));
    else if (entry.isFile()) out.push(p);
  }
  return out.sort();
}

export function scanSource(name: string, root: string, fix: boolean): { issues: Issue[]; fixed: Fixed[] } {
  const issues: Issue[] = [];
  const fixed: Fixed[] = [];
  const backend = new FilesBackend({ root });

  if (!existsSync(root)) {
    issues.push({ severity: 'error', code: 'MISSING_STORE', source: name, locator: root, message: `store directory ${root} does not exist`, fixable: false });
    return { issues, fixed };
  }
  if (isSymlink(root)) issues.push(symlinkIssue(name, root));
  for (const d of Object.values(DIRS)) if (isSymlink(join(root, d))) issues.push(symlinkIssue(name, d));

  const sourceFile = join(root, SOURCE_FILE);
  if (!existsSync(sourceFile)) {
    issues.push({ severity: 'error', code: 'MISSING_SOURCE', source: name, locator: SOURCE_FILE, message: `${SOURCE_FILE} is missing; the store cannot be identified`, fixable: false });
  } else {
    try {
      parseYaml(readFileSync(sourceFile, 'utf8'));
    } catch (e) {
      if (!(e instanceof PrinciplesError)) {
        issues.push(unreadableIssue(name, SOURCE_FILE, e));
      } else {
        const line = typeof e.details.line === 'number' ? (e.details.line as number) : undefined;
        issues.push({ severity: 'error', code: e.code, source: name, locator: SOURCE_FILE, message: e.message, fixable: false, ...(line === undefined ? {} : { line }) });
      }
    }
  }

  for (const file of walkAll(root)) {
    const locator = relative(root, file);
    if (TMP_RE.test(file)) {
      issues.push({ severity: 'warning', code: 'TEMP_FILE', source: name, locator, message: 'leftover temporary file from an interrupted write', fixable: true });
      if (fix) {
        unlinkSync(file);
        fixed.push({ code: 'TEMP_FILE', source: name, locator, action: 'removed' });
      }
      continue;
    }
    const kind = KIND_OF_DIR.get(locator.split('/')[0]!);
    if (kind === undefined || !file.endsWith('.md')) continue;

    let data;
    try {
      data = parseFrontMatter(readFileSync(file, 'utf8')).data;
    } catch (e) {
      if (!(e instanceof PrinciplesError)) {
        issues.push(unreadableIssue(name, locator, e));
        continue;
      }
      const line = typeof e.details.line === 'number' ? (e.details.line as number) : undefined;
      issues.push({ severity: 'error', code: e.code, source: name, locator, message: e.message, fixable: false, ...(line === undefined ? {} : { line }) });
      continue;
    }
    for (const i of validate(kind, data)) {
      issues.push({ severity: 'error', code: 'E_INVALID', source: name, locator, message: `${i.field ?? ''} ${i.message}`.trim(), fixable: false });
    }
    for (const k of unknownTopLevelKeys(kind, data)) {
      issues.push({ severity: 'warning', code: 'UNKNOWN_KEY', source: name, locator, message: `unknown top-level key "${k}" (kept when the record is rewritten)`, fixable: false });
    }
    if (typeof data.id === 'string' && recordKindOfId(data.id) === kind) {
      const expected = backend.expectedPath(kind, data);
      if (resolve(expected) !== resolve(file)) {
        const free = !existsSync(expected);
        const target = relative(root, expected);
        issues.push({ severity: 'warning', code: 'FILENAME_DRIFT', source: name, locator, message: `file is at ${locator}; this backend would store it at ${target}`, fixable: free });
        if (fix && free) {
          mkdirSync(dirname(expected), { recursive: true });
          renameSync(file, expected);
          fixed.push({ code: 'FILENAME_DRIFT', source: name, locator, action: `renamed to ${target}` });
        }
      }
    }
  }
  return { issues, fixed };
}

export function scanAll(config: Config, fix: boolean): { issues: Issue[]; fixed: Fixed[] } {
  const issues: Issue[] = [];
  const fixed: Fixed[] = [];
  for (const s of sourceConfigs(config)) {
    if (s.backend === 'json-index') continue;
    const r = scanSource(s.name, s.path, fix);
    issues.push(...r.issues);
    fixed.push(...r.fixed);
  }
  return { issues, fixed };
}

export const doctorSpec: CommandSpec = {
  usage: 'doctor [--fix]',
  options: { fix: { type: 'boolean' } },
};

export function doctor(args: string[]): CommandResult {
  const { values } = parseCmd(args, doctorSpec);
  const config = loadConfig(resolvePaths());
  const { issues, fixed } = scanAll(config, flag(values, 'fix'));
  const fixedKeys = new Set(fixed.map((f) => `${f.source}\t${f.locator}\t${f.code}`));
  const remaining = issues.filter((i) => !fixedKeys.has(`${i.source}\t${i.locator}\t${i.code}`));
  const reported = (v: { code: ViolationCode; source: string; locator?: string }): boolean =>
    remaining.some((i) => i.severity === 'error' && i.source === v.source && i.locator === v.locator && SCAN_CODES[v.code].includes(i.code));
  const registry = openRegistry(config);
  const invariantIssues: Issue[] = checkStoreInvariants(registry)
    .filter((v) => !reported(v))
    .map((v) => ({ severity: 'error', code: v.code, source: v.source, locator: v.locator ?? v.id ?? '', message: v.message, fixable: false }));
  const staleIssues: Issue[] = staleRelations(registry).map((r) => ({
    severity: 'warning',
    code: 'STALE_RELATION',
    source: r.source,
    locator: r.id,
    message: MESSAGES.staleRelation(r.id, r.endpoints[0]!.id),
    fixable: false,
  }));
  const allIssues = [...issues, ...invariantIssues, ...staleIssues];
  const outstanding = [...remaining, ...invariantIssues];
  const healthy = outstanding.every((i) => i.severity !== 'error');
  const next: string[] = [];
  if (!flag(values, 'fix') && issues.some((i) => i.fixable)) next.push('Run principles doctor --fix to repair the fixable issues');
  if (outstanding.some((i) => i.severity === 'error')) next.push('Tell the user which files are broken (data.issues[].locator); do not edit store files yourself');
  return { data: { healthy, issues: allIssues, fixed }, next };
}

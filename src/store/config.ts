import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { PrinciplesError } from '../foundation/errors.ts';
import { Registry, type SourceConfig } from './registry.ts';
import type { SourceRole } from './backends/backend.ts';
import { SCOPE_LEVELS, type ScopeLevel } from '../records/schema.ts';
import { parseYaml, stringifyYaml, type YamlMap, type YamlValue } from '../foundation/yaml.ts';

// Where things live. Home holds the user-owned config; the state dir holds
// internal bookkeeping (drafts) and may be created automatically.

export const CONFIG_SCHEMA = 'principles/config@1';

export interface Paths {
  home: string;
  configPath: string;
  stateDir: string;
  draftsDir: string;
  sessionsDir: string;
  journalDir: string;
  cacheDir: string;
}

export interface SourceEntry {
  name: string;
  backend: 'files' | 'json-index';
  role: SourceRole;
  scope: { level: ScopeLevel; key: string };
  indexes?: string; // for an index source: the name of the source it caches
  path: string; // as written in config.yaml; may start with "~/"
  trusted: boolean;
}

export interface Config {
  schema: string;
  profile: string;
  user: { key: string };
  sources: SourceEntry[];
  settings: YamlMap;
  // Top-level keys this version doesn't know are kept when the file is rewritten.
  extra: YamlMap;
}

export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

// Writes "~/…" when the path is inside the home directory, so config.yaml
// stays portable between machines.
export function abbreviateHome(p: string): string {
  const h = homedir();
  return p.startsWith(`${h}/`) ? `~/${p.slice(h.length + 1)}` : p;
}

export function resolvePaths(env: NodeJS.ProcessEnv = process.env): Paths {
  const nonEmpty = (v: string | undefined): string | undefined => (v !== undefined && v !== '' ? v : undefined);
  const home = expandHome(nonEmpty(env.PRINCIPLES_HOME) ?? nonEmpty(env.EVAL_PRINCIPLES_HOME) ?? join(homedir(), '.principles'));
  const xdg = nonEmpty(env.XDG_STATE_HOME);
  const stateDir = expandHome(
    nonEmpty(env.PRINCIPLES_STATE_DIR) ??
      (xdg !== undefined ? join(xdg, 'agentic-principles') : join(homedir(), '.local', 'state', 'agentic-principles')),
  );
  const xdgCache = nonEmpty(env.XDG_CACHE_HOME);
  const cacheDir = expandHome(
    nonEmpty(env.PRINCIPLES_CACHE_DIR) ?? (xdgCache !== undefined ? join(xdgCache, 'agentic-principles') : join(homedir(), '.cache', 'agentic-principles')),
  );
  return {
    home,
    configPath: join(home, 'config.yaml'),
    stateDir,
    draftsDir: join(stateDir, 'drafts'),
    sessionsDir: join(stateDir, 'sessions'),
    journalDir: join(stateDir, 'journal'),
    cacheDir,
  };
}

function asMap(v: unknown): YamlMap | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : undefined;
}

function bad(field: string, message: string): PrinciplesError {
  return new PrinciplesError('E_INVALID', `config.yaml: ${field} ${message}`, { field });
}

export function loadConfig(paths: Paths = resolvePaths()): Config {
  if (!existsSync(paths.configPath)) {
    throw new PrinciplesError('E_NOT_INITIALIZED', `no config at ${paths.configPath}`, { hint: 'Run /principles:onboard' });
  }
  const raw = parseYaml(readFileSync(paths.configPath, 'utf8'));
  if (raw.schema !== CONFIG_SCHEMA) throw bad('schema', `must be "${CONFIG_SCHEMA}"`);
  const profile = raw.profile;
  if (typeof profile !== 'string' || profile === '') throw bad('profile', 'is required');
  const userKey = asMap(raw.user)?.key;
  if (typeof userKey !== 'string' || userKey === '') throw bad('user.key', 'is required');
  if (!Array.isArray(raw.sources)) throw bad('sources', 'must be a list');
  const sources: SourceEntry[] = raw.sources.map((s, i) => {
    const m = asMap(s);
    const at = `sources[${i}]`;
    if (m === undefined) throw bad(at, 'must be a mapping');
    for (const k of ['name', 'path'] as const) if (typeof m[k] !== 'string' || m[k] === '') throw bad(`${at}.${k}`, 'is required');
    const role = m.role ?? 'primary';
    if (role !== 'primary' && role !== 'mirror' && role !== 'index') throw bad(`${at}.role`, 'must be primary, mirror or index');
    if (m.backend !== 'files' && m.backend !== 'json-index') throw bad(`${at}.backend`, 'must be "files" or "json-index"');
    if (m.backend === 'json-index' && (role !== 'index' || typeof m.indexes !== 'string' || m.indexes === '')) {
      throw bad(`${at}`, 'a json-index source needs role "index" and "indexes: <source name>"');
    }
    const scope = asMap(m.scope);
    const level = scope?.level;
    if (typeof level !== 'string' || !(SCOPE_LEVELS as readonly string[]).includes(level)) {
      throw bad(`${at}.scope.level`, `must be one of: ${SCOPE_LEVELS.join(', ')}`);
    }
    return {
      name: m.name as string,
      backend: m.backend as 'files' | 'json-index',
      role,
      scope: { level: level as ScopeLevel, key: typeof scope?.key === 'string' ? scope.key : userKey },
      ...(typeof m.indexes === 'string' ? { indexes: m.indexes } : {}),
      path: m.path as string,
      trusted: m.trusted === true,
    };
  });
  const settings = raw.settings === undefined || raw.settings === null ? {} : asMap(raw.settings);
  if (settings === undefined) throw bad('settings', 'must be a mapping');
  const known = new Set(['schema', 'profile', 'user', 'sources', 'settings']);
  const extra: YamlMap = {};
  for (const [k, v] of Object.entries(raw)) if (!known.has(k)) extra[k] = v;
  return { schema: CONFIG_SCHEMA, profile, user: { key: userKey }, sources, settings, extra };
}

export function configToYaml(config: Config): YamlMap {
  return {
    schema: CONFIG_SCHEMA,
    profile: config.profile,
    user: { key: config.user.key },
    sources: config.sources.map((s) => ({
      name: s.name,
      backend: s.backend,
      role: s.role,
      scope: { level: s.scope.level, key: s.scope.key },
      ...(s.indexes !== undefined ? { indexes: s.indexes } : {}),
      path: s.path,
      trusted: s.trusted,
    })) as YamlValue[],
    settings: config.settings,
    ...config.extra,
  };
}

export function writeConfig(config: Config, paths: Paths = resolvePaths()): void {
  mkdirSync(paths.home, { recursive: true });
  const tmp = `${paths.configPath}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, stringifyYaml(configToYaml(config)));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  mkdirSync(dirname(paths.configPath), { recursive: true });
  renameSync(tmp, paths.configPath);
}

export function sourceConfigs(config: Config): SourceConfig[] {
  return config.sources.map((s) => ({
    name: s.name,
    backend: s.backend,
    role: s.role,
    scope: { level: s.scope.level, key: s.scope.key },
    ...(s.indexes !== undefined ? { indexes: s.indexes } : {}),
    path: expandHome(s.path),
    trusted: s.trusted,
  }));
}

export function openRegistry(config: Config): Registry {
  return Registry.fromConfigs(sourceConfigs(config));
}

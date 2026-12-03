import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FilesBackend, GITIGNORE_FILE, SOURCE_FILE } from '../../store/backends/files.ts';
import { now } from '../../foundation/clock.ts';
import { abbreviateHome, expandHome, loadConfig, openRegistry, resolvePaths, writeConfig, CONFIG_SCHEMA, type Config } from '../../store/config.ts';
import { checkStoreInvariants } from '../../store/invariants.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { RECORD_KINDS } from '../../records/ids.ts';
import { openDrafts } from '../../drafts/drafts.ts';
import { flag, parseCmd, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { scanAll } from './doctor.ts';
import { LOCK_IGNORE_PATTERN } from '../../store/lock.ts';
import { staleRelations } from '../../conflicts/stale.ts';

export const initSpec: CommandSpec = {
  usage: 'init [--store <path>] [--git] [--scope-key local]',
  options: { store: { type: 'string' }, git: { type: 'boolean' }, 'scope-key': { type: 'string' } },
};

export function init(args: string[]): CommandResult {
  const { values } = parseCmd(args, initSpec);
  const paths = resolvePaths();
  if (existsSync(paths.configPath)) {
    throw new PrinciplesError('E_ALREADY_EXISTS', `agentic-principles is already set up (${paths.configPath})`, {
      hint: 'Use principles status to see the current setup',
    });
  }
  if (flag(values, 'git')) {
    const probe = spawnSync('git', ['--version'], { encoding: 'utf8' });
    if (probe.error !== undefined || probe.status !== 0) {
      throw new PrinciplesError('E_USAGE', 'git is not installed or not on PATH; run init without --git');
    }
  }
  const key = str(values, 'scope-key') ?? 'local';
  const store = resolve(expandHome(str(values, 'store') ?? join(paths.home, 'store')));
  const warnings: string[] = [];
  const existing = FilesBackend.exists(store);
  const backend = existing ? new FilesBackend({ root: store }) : FilesBackend.initialize(store, { level: 'user', key }, now());
  if (existing) warnings.push(`A store already exists at ${store}; it was reused, not overwritten`);
  if (!existsSync(join(store, GITIGNORE_FILE))) writeFileSync(join(store, GITIGNORE_FILE), `${LOCK_IGNORE_PATTERN}\n`);

  let git = false;
  if (flag(values, 'git')) {
    mkdirSync(store, { recursive: true });
    const r = spawnSync('git', ['init', '-q'], { cwd: store, encoding: 'utf8' });
    if (r.error !== undefined || r.status !== 0) {
      throw new PrinciplesError('E_USAGE', `git init failed in ${store}: ${r.error?.message ?? r.stderr.trim()}`);
    }
    git = true;
  }

  const config: Config = {
    schema: CONFIG_SCHEMA,
    profile: 'hands-on',
    user: { key },
    sources: [
      { name: 'user', backend: 'files', role: 'primary', scope: { level: 'user', key }, path: abbreviateHome(store), trusted: true },
      {
        name: 'user-index',
        backend: 'json-index',
        role: 'index',
        scope: { level: 'user', key },
        indexes: 'user',
        path: abbreviateHome(join(paths.cacheDir, 'index-user.json')),
        trusted: true,
      },
    ],
    settings: {},
    extra: {},
  };
  writeConfig(config, paths);
  return {
    data: { home: paths.home, config_path: paths.configPath, store, store_id: backend.describe().store_id, git },
    warnings,
    next: ['Tell the user where the config and store were created'],
  };
}

export const statusSpec: CommandSpec = {
  usage: 'status',
  options: {},
};

export function status(args: string[]): CommandResult {
  parseCmd(args, statusSpec);
  const paths = resolvePaths();
  if (!existsSync(paths.configPath)) {
    return {
      data: { initialized: false, home: paths.home, config_path: paths.configPath, state_dir: paths.stateDir },
      next: ['Run /principles:onboard to set up agentic-principles'],
    };
  }
  const config = loadConfig(paths);
  const registry = openRegistry(config);
  const violations = checkStoreInvariants(registry);
  const storeOk = violations.length === 0;
  const sources = config.sources.map((s) => {
    const path = expandHome(s.path);
    const sourceMissing = violations.some((v) => v.source === s.name && v.code === 'MISSING_SOURCE');
    const storeId = existsSync(join(path, SOURCE_FILE)) && !sourceMissing ? new FilesBackend({ root: path, role: s.role }).describe().store_id : null;
    return { name: s.name, role: s.role, scope: s.scope, path, exists: existsSync(path), store_id: storeId };
  });
  let counts: Record<string, Record<string, number>> | null = null;
  if (storeOk) {
    counts = {};
    for (const kind of RECORD_KINDS) {
      const byStatus: Record<string, number> = {};
      for (const r of registry.list(kind)) {
        const st = typeof r.entity.status === 'string' ? r.entity.status : 'recorded';
        byStatus[st] = (byStatus[st] ?? 0) + 1;
      }
      counts[kind] = byStatus;
    }
  }
  const invalid = new Set(
    scanAll(config, false).issues.filter((i) => i.severity === 'error' && (i.code === 'E_YAML' || i.code === 'E_INVALID')).map((i) => `${i.source}\t${i.locator}`),
  );
  return {
    data: {
      initialized: true,
      home: paths.home,
      config_path: paths.configPath,
      state_dir: paths.stateDir,
      profile: config.profile,
      sources,
      counts,
      drafts_open: openDrafts(paths).length,
      invalid_records: invalid.size,
      store_ok: storeOk,
      violations: violations.length,
      stale_relations: storeOk ? staleRelations(registry).length : null,
    },
    next: storeOk ? [] : ['Run principles doctor to see every problem and fix what it can'],
  };
}

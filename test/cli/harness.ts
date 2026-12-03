import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LedgerEvent } from '../../src/store/backends/backend.ts';
import { loadConfig, openRegistry, resolvePaths, type Paths } from '../../src/store/config.ts';
import type { Registry } from '../../src/store/registry.ts';
import { cleanup, tmpDir } from '../helpers.ts';

export const LAUNCHER = resolve(import.meta.dirname, '..', '..', 'principles');

export interface Result {
  env: {
    ok: boolean;
    command: string;
    data: Record<string, any>;
    warnings: string[];
    errors: Array<{ code: string; message: string; field?: string; hint?: string; [k: string]: unknown }>;
    next: string[];
  };
  status: number | null;
  stdout: string;
  stderr: string;
}

export class Sandbox {
  readonly root = tmpDir();
  readonly home = join(this.root, 'home');
  readonly state = join(this.root, 'state');
  readonly store = join(this.root, 'store');
  readonly cache = join(this.root, 'cache');

  run(args: string[], input?: string, extraEnv: Record<string, string> = {}): Result {
    const r = spawnSync(process.execPath, [LAUNCHER, ...args], {
      input: input ?? '',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        PRINCIPLES_HOME: this.home,
        PRINCIPLES_STATE_DIR: this.state,
        PRINCIPLES_CACHE_DIR: this.cache,
        PRINCIPLES_FAKE_NOW: '2026-11-29T12:00:00Z',
        ...extraEnv,
      },
    });
    if (args.includes('--human')) return { env: {} as Result['env'], status: r.status, stdout: r.stdout, stderr: r.stderr };
    const lines = r.stdout.split('\n');
    if (lines.length !== 2 || lines[1] !== '') throw new Error(`stdout is not exactly one line: ${JSON.stringify(r.stdout)}\nstderr: ${r.stderr}`);
    return { env: JSON.parse(lines[0]!), status: r.status, stdout: r.stdout, stderr: r.stderr };
  }

  init(): Result {
    const r = this.run(['init', '--store', this.store]);
    if (!r.env.ok) throw new Error(`init failed: ${r.stdout}`);
    return r;
  }

  // Drafts and commits a principle; returns its id.
  commitPrinciple(statement = 'Prefer deleting dead code over hiding it behind flags.', extra = ''): string {
    const d = this.run(
      ['principle', 'draft'],
      `statement: ${statement}\nrationale: Because flags left in place become untested permanent branches.\napplies_when:\n  summary: removing old behavior\n${extra}`,
    );
    if (!d.env.ok) throw new Error(`draft failed: ${d.stdout}`);
    const c = this.run(['commit', d.env.data.token, '--approved']);
    if (!c.env.ok) throw new Error(`commit failed: ${c.stdout}`);
    return c.env.data.id as string;
  }

  paths(): Paths {
    return resolvePaths({ PRINCIPLES_HOME: this.home, PRINCIPLES_STATE_DIR: this.state, PRINCIPLES_CACHE_DIR: this.cache });
  }

  registry(): Registry {
    return openRegistry(loadConfig(this.paths()));
  }

  ledger(): LedgerEvent[] {
    return this.registry().readLedger();
  }

  // Test-only shortcut: set a principle's maturity directly, as a long track
  // record would have.
  setMaturity(id: string, maturity: string): void {
    const registry = this.registry();
    const rec = registry.get(id);
    registry.write('principle', { ...rec.entity, maturity }, rec.version);
  }

  filesIn(dir: string): string[] {
    const p = join(this.store, dir);
    return existsSync(p) ? readdirSync(p) : [];
  }

  cleanup(): void {
    cleanup(this.root);
  }
}

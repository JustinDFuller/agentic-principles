import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { cleanup, tmpDir } from '../helpers.ts';

export const LAUNCHER = resolve(import.meta.dirname, '..', '..', 'principles');

export function lockContent(host: string, pid: number): string {
  return `${host}:${pid}:0123456789abcdef:${new Date().toISOString()}`;
}

export function writeLock(path: string, content: string, ageMs = 0): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  if (ageMs > 0) {
    const when = (Date.now() - ageMs) / 1000;
    utimesSync(path, when, when);
  }
}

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

export interface HookResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface LedgerLine {
  at: string;
  id: string;
  mv: number;
  outcome: string;
  session?: string;
}

export class Sandbox {
  readonly root = tmpDir();
  readonly home = join(this.root, 'home');
  readonly state = join(this.root, 'state');
  readonly store = join(this.root, 'store');
  readonly cache = join(this.root, 'cache');

  private env(extraEnv: Record<string, string> = {}): Record<string, string> {
    return {
      PATH: process.env.PATH ?? '',
      PRINCIPLES_HOME: this.home,
      PRINCIPLES_STATE_DIR: this.state,
      PRINCIPLES_CACHE_DIR: this.cache,
      PRINCIPLES_FAKE_NOW: '2026-11-29T12:00:00Z',
      ...extraEnv,
    };
  }

  run(args: string[], input?: string, extraEnv: Record<string, string> = {}): Result {
    const r = spawnSync(process.execPath, [LAUNCHER, ...args], { input: input ?? '', encoding: 'utf8', env: this.env(extraEnv) });
    if (args.includes('--human')) return { env: {} as Result['env'], status: r.status, stdout: r.stdout, stderr: r.stderr };
    const lines = r.stdout.split('\n');
    if (lines.length !== 2 || lines[1] !== '') throw new Error(`stdout is not exactly one line: ${JSON.stringify(r.stdout)}\nstderr: ${r.stderr}`);
    return { env: JSON.parse(lines[0]!), status: r.status, stdout: r.stdout, stderr: r.stderr };
  }

  runMany(commands: Array<{ args: string[]; input?: string }>): Promise<Result[]> {
    return Promise.all(
      commands.map(
        ({ args, input }) =>
          new Promise<Result>((resolvePromise, reject) => {
            const child = spawn(process.execPath, [LAUNCHER, ...args], { env: this.env() });
            let stdout = '';
            let stderr = '';
            child.stdout.setEncoding('utf8');
            child.stderr.setEncoding('utf8');
            child.stdout.on('data', (d: string) => (stdout += d));
            child.stderr.on('data', (d: string) => (stderr += d));
            child.on('error', reject);
            child.on('close', (status) => {
              const lines = stdout.split('\n');
              if (lines.length !== 2 || lines[1] !== '') {
                reject(new Error(`stdout is not exactly one line: ${JSON.stringify(stdout)}\nstderr: ${stderr}`));
                return;
              }
              resolvePromise({ env: JSON.parse(lines[0]!), status, stdout, stderr });
            });
            child.stdin.end(input ?? '');
          }),
      ),
    );
  }

  hook(event: string, input: unknown, extraEnv: Record<string, string> = {}): HookResult {
    const r = spawnSync(process.execPath, [LAUNCHER, 'hook', event, '--harness', 'claude-code'], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      env: this.env(extraEnv),
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  }

  get storeLock(): string {
    return join(this.store, '.principles.lock');
  }

  get stateLock(): string {
    return join(this.state, '.state.lock');
  }

  get configLock(): string {
    return join(this.home, '.config.lock');
  }

  init(): Result {
    const r = this.run(['init', '--store', this.store]);
    if (!r.env.ok) throw new Error(`init failed: ${r.stdout}`);
    return r;
  }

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

  ledger(): LedgerLine[] {
    const dir = join(this.store, 'ledger');
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .sort()
      .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => l !== ''))
      .map((l) => JSON.parse(l) as LedgerLine)
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  }

  principleFile(id: string): string {
    const name = this.filesIn('principles').find((f) => f.startsWith(`${id}--`));
    if (name === undefined) throw new Error(`no principle file for ${id}`);
    return join(this.store, 'principles', name);
  }

  setMaturity(id: string, maturity: string): void {
    const file = this.principleFile(id);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^maturity: .*$/m, `maturity: ${maturity}`));
  }

  filesIn(dir: string): string[] {
    const p = join(this.store, dir);
    return existsSync(p) ? readdirSync(p) : [];
  }

  cleanup(): void {
    cleanup(this.root);
  }
}

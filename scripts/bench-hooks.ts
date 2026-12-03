// Latency benchmark for the Claude Code hooks: a store of 200 synthetic
// principles, each hook spawned as Claude Code would run it.
//   npm run bench
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig, openRegistry, resolvePaths } from '../src/store/config.ts';
import type { YamlMap } from '../src/foundation/yaml.ts';

const ROOT = resolve(import.meta.dirname, '..');
const tmp = mkdtempSync(join(tmpdir(), 'principles-bench-'));
const env: Record<string, string> = {
  PATH: process.env.PATH ?? '',
  PRINCIPLES_HOME: join(tmp, 'home'),
  PRINCIPLES_STATE_DIR: join(tmp, 'state'),
  PRINCIPLES_CACHE_DIR: join(tmp, 'cache'),
  CLAUDE_PLUGIN_ROOT: ROOT,
};

function principlesCli(args: string[], input = ''): string {
  const r = spawnSync(process.execPath, [join(ROOT, 'principles'), ...args], { input, encoding: 'utf8', env });
  return r.stdout;
}

const TOPICS = ['database', 'testing', 'logging', 'naming', 'error handling', 'review', 'deployment', 'cache', 'api design', 'migration', 'security', 'docs'];
const VERBS = ['prefer', 'avoid', 'keep', 'write', 'delete', 'split', 'name', 'measure'];

function synth(i: number, now: string, store: string): YamlMap {
  const topic = TOPICS[i % TOPICS.length]!;
  const verb = VERBS[i % VERBS.length]!;
  const tag = topic.replace(/ /g, '-');
  return {
    schema: 'principles/principle@1',
    slug: `synthetic-${i}`,
    kind: 'principle',
    status: 'active',
    scope: { level: 'user', key: 'local' },
    statement: `Should ${verb} ${topic} changes small and explicit, variant ${i}.`,
    rationale: `Because ${topic} mistakes compound when ${verb} decisions stay implicit.`,
    strength: 'should',
    maturity: i % 5 === 0 ? 'stable' : i % 3 === 0 ? 'tested' : 'workshop',
    applies_when: { summary: `Working on ${topic}`, tags: [tag, `area-${i % 17}`], keywords: [`${topic} ${verb}`, `variant ${i}`] },
    meaning_version: 1,
    version: 1,
    provenance: { origin: 'user_stated', origin_store: store },
    history: [{ version: 1, meaning_version: 1, at: now, change: 'created', summary: 'Created' }],
    created_at: now,
    updated_at: now,
  };
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

function bench(label: string, runs: number, args: string[], inputFor: (i: number) => string): number {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    spawnSync(process.execPath, [join(ROOT, 'principles'), ...args], { input: inputFor(i), encoding: 'utf8', env });
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const p50 = percentile(times, 50);
  const p95 = percentile(times, 95);
  console.log(`${label.padEnd(22)} runs=${String(runs).padStart(2)}  p50=${p50.toFixed(0)}ms  p95=${p95.toFixed(0)}ms`);
  return p95;
}

try {
  mkdirSync(tmp, { recursive: true });
  if (!JSON.parse(principlesCli(['init', '--store', join(tmp, 'store')])).ok) throw new Error('init failed');
  Object.assign(process.env, env);
  const registry = openRegistry(loadConfig(resolvePaths(env)));
  const now = '2026-11-29T12:00:00Z';
  const storeId = String((registry.primaryFor('user').backend.describe() as { store_id: string }).store_id);
  for (let i = 0; i < 200; i++) {
    const entity = synth(i, now, storeId);
    entity.id = registry.allocateId('principle');
    registry.write('principle', entity, null);
  }
  const sid = 'bench-session-0001';
  const hook = (event: string, extra: Record<string, unknown>): string => JSON.stringify({ session_id: sid, hook_event_name: event, ...extra });

  const prompts = [
    'Can you refactor the database migration so it keeps changes small and explicit?',
    'Add error handling around the cache lookup and write a test for the api design change.',
    'Please review the deployment script and split the logging into smaller pieces.',
  ];
  spawnSync(process.execPath, [join(ROOT, 'principles'), 'hook', 'session-start', '--harness', 'claude-code'], { input: hook('SessionStart', { source: 'startup' }), env });
  const sample = spawnSync(process.execPath, [join(ROOT, 'principles'), 'hook', 'prompt', '--harness', 'claude-code'], { input: hook('UserPromptSubmit', { prompt: prompts[0] }), encoding: 'utf8', env });
  if (!sample.stdout.includes('additionalContext')) throw new Error(`benchmark prompt injected nothing: ${sample.stdout} ${sample.stderr}`);
  const prompt = bench('hook prompt', 30, ['hook', 'prompt', '--harness', 'claude-code'], (i) => hook('UserPromptSubmit', { prompt: prompts[i % prompts.length] }));
  bench('hook session-start', 10, ['hook', 'session-start', '--harness', 'claude-code'], () => hook('SessionStart', { source: 'resume' }));
  const ids = JSON.parse(principlesCli(['list', '--fields', 'id,statement'])).data;
  const found: string[] = (ids.records ?? []).map((x: { id: string }) => x.id).slice(0, 2);
  if (found.length < 2) throw new Error('could not list principle ids');
  const message = `Applying ${found[0]} and [${found[1]}] to keep this small.`;
  bench('hook stop', 10, ['hook', 'stop', '--harness', 'claude-code'], () => hook('Stop', { stop_hook_active: false, last_assistant_message: message }));
  console.log(prompt < 150 ? 'OK: prompt p95 under 150ms' : 'FAIL: prompt p95 is over 150ms');
  process.exitCode = prompt < 150 ? 0 : 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

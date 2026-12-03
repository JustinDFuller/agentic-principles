import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadConfig, openRegistry, resolvePaths, type Config, type Paths } from '../../store/config.ts';
import { sessionTag } from '../../records/ids.ts';
import type { Registry } from '../../store/registry.ts';

// Shared by the Claude Code hook handlers. Each handler returns the exact
// text to print on stdout (or undefined for nothing); hook.ts does the
// printing and makes every failure silent.

export interface HookInput {
  session_id?: string;
  source?: string;
  prompt?: string;
  stop_hook_active?: boolean;
  last_assistant_message?: string;
  trigger?: string;
  reason?: string;
  [k: string]: unknown;
}

export function parseHookInput(raw: string): HookInput {
  const v: unknown = JSON.parse(raw);
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('hook input must be a JSON object');
  return v as HookInput;
}

// Where the plugin lives: CLAUDE_PLUGIN_ROOT, else the directory of the
// launcher that is running.
export function pluginRoot(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.CLAUDE_PLUGIN_ROOT;
  if (root !== undefined && root !== '') return root;
  return dirname(realpathSync(process.argv[1]!));
}

export function cliPath(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.CLAUDE_PLUGIN_ROOT;
  if (root !== undefined && root !== '') return join(root, 'principles');
  return realpathSync(process.argv[1]!);
}

export function protocolPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(pluginRoot(env), 'PROTOCOL.md');
}

export interface HookCtx {
  input: HookInput;
  paths: Paths;
  tag: string;
}

export function hookCtx(input: HookInput): HookCtx {
  if (typeof input.session_id !== 'string' || input.session_id === '') throw new Error('hook input has no session_id');
  return { input, paths: resolvePaths(), tag: sessionTag(input.session_id) };
}

export function isInitialized(paths: Paths): boolean {
  return existsSync(paths.configPath);
}

export function openStoreFor(paths: Paths): { paths: Paths; config: Config; registry: Registry } {
  const config = loadConfig(paths);
  return { paths, config, registry: openRegistry(config) };
}

export function hookJson(obj: unknown): string {
  return JSON.stringify(obj);
}

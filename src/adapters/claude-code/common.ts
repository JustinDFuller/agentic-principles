import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolvePaths, type Paths } from '../../store/config.ts';
import { sessionTag } from '../../records/ids.ts';
import { PrinciplesError } from '../../foundation/errors.ts';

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

export function decodeHookStdin(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new PrinciplesError('E_USAGE', 'hook input is not valid UTF-8');
  }
}

export function parseHookInput(raw: string): HookInput {
  const v: unknown = JSON.parse(raw);
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('hook input must be a JSON object');
  return v as HookInput;
}

export function pluginRoot(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.CLAUDE_PLUGIN_ROOT;
  if (root !== undefined && root !== '') return root;
  return dirname(realpathSync(process.argv[1]!));
}

export function cliPath(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.CLAUDE_PLUGIN_ROOT;
  const p = root !== undefined && root !== '' ? join(root, 'principles') : realpathSync(process.argv[1]!);
  if (/^[A-Za-z0-9_.\/~-]+$/.test(p)) return p;
  return `'${p.replace(/'/g, "'\\''")}'`;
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

export function hookJson(obj: unknown): string {
  return JSON.stringify(obj);
}

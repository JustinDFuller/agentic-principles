import { readStdinBuffer } from '../../cli/common.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { MESSAGES } from '../../vocabulary/vocabulary.ts';
import { setLockDeadline } from '../../store/lock.ts';
import { decodeHookStdin, hookCtx, hookJson, parseHookInput } from './common.ts';

type Handler = (ctx: ReturnType<typeof hookCtx>) => string | undefined;

const DEFAULT_HOOK_LOCK_DEADLINE_MS = 1000;
const HOOK_LOCK_DEADLINE_MS: Record<string, number> = { 'session-end': 200 };

const EVENTS: Record<string, () => Promise<Handler>> = {
  'session-start': async () => (await import('./session-start.ts')).sessionStart,
  prompt: async () => (await import('./prompt.ts')).prompt,
  stop: async () => (await import('./stop.ts')).stop,
  'pre-compact': async () => (await import('./pre-compact.ts')).preCompact,
  'session-end': async () => (await import('./session-end.ts')).sessionEnd,
};

export const HOOK_EVENTS = Object.keys(EVENTS);

export async function runHook(args: string[]): Promise<void> {
  const started = performance.now();
  const event = args[0] ?? '';
  setLockDeadline(Object.hasOwn(HOOK_LOCK_DEADLINE_MS, event) ? HOOK_LOCK_DEADLINE_MS[event]! : DEFAULT_HOOK_LOCK_DEADLINE_MS);
  const debug = process.env.PRINCIPLES_DEBUG === '1';
  try {
    const load = Object.hasOwn(EVENTS, event) ? EVENTS[event] : undefined;
    if (load === undefined) throw new PrinciplesError('E_USAGE', `unknown hook event "${event}"`);
    const harness = args.indexOf('--harness');
    if (harness >= 0 && args[harness + 1] !== 'claude-code') {
      throw new PrinciplesError('E_USAGE', `unsupported harness "${args[harness + 1] ?? ''}"`);
    }
    const handler = await load();
    const out = handler(hookCtx(parseHookInput(decodeHookStdin(readStdinBuffer()))));
    if (out !== undefined && out !== '') process.stdout.write(out.endsWith('\n') ? out : `${out}\n`);
  } catch (e) {
    if (debug) process.stderr.write(`principles hook ${event}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    process.stdout.write(`${hookJson({ systemMessage: MESSAGES.hookStopped(event, e) })}\n`);
  }
  if (args.includes('--timing')) process.stderr.write(`hook ${event} ${Math.round(performance.now() - started)}ms\n`);
  process.exitCode = 0;
}

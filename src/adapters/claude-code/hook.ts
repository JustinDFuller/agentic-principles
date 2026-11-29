import { readStdin } from '../../cli/common.ts';
import { hookCtx, parseHookInput } from './common.ts';

// `principles hook <event> --harness claude-code [--timing]`. Never prints an
// envelope, and fails open: any error leaves stdout empty and exits 0, so a
// broken store can never block the user's session.

type Handler = (ctx: ReturnType<typeof hookCtx>) => string | undefined;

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
  const debug = process.env.PRINCIPLES_DEBUG === '1';
  try {
    const load = Object.hasOwn(EVENTS, event) ? EVENTS[event] : undefined;
    if (load === undefined) throw new Error(`unknown hook event "${event}"`);
    const harness = args.indexOf('--harness');
    if (harness >= 0 && args[harness + 1] !== 'claude-code') throw new Error(`unsupported harness "${args[harness + 1] ?? ''}"`);
    const handler = await load();
    const out = handler(hookCtx(parseHookInput(readStdin())));
    if (out !== undefined && out !== '') process.stdout.write(out.endsWith('\n') ? out : `${out}\n`);
  } catch (e) {
    if (debug) process.stderr.write(`principles hook ${event}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  }
  if (args.includes('--timing')) process.stderr.write(`hook ${event} ${Math.round(performance.now() - started)}ms\n`);
  process.exitCode = 0;
}

import { PrinciplesError, type ErrorCode, type ErrorDetail } from '../foundation/errors.ts';

// stdout is always exactly one JSON object and a newline. Exit codes are part
// of the contract: skills and hooks branch on them.

export interface Envelope {
  ok: boolean;
  command: string;
  data: Record<string, unknown>;
  warnings: string[];
  errors: ErrorDetail[];
  next: string[];
}

export interface CommandResult {
  data: Record<string, unknown>;
  warnings?: string[];
  next?: string[];
}

const EXIT_CODES: Partial<Record<ErrorCode, number>> = {
  E_USAGE: 1,
  E_INVALID: 2,
  E_YAML: 2,
  E_FIRM_TOO_EARLY: 2,
  E_NOT_FOUND: 3,
  E_NOT_INITIALIZED: 3,
  E_VERSION_CONFLICT: 4,
  E_ID_EXISTS: 4,
  E_ALREADY_EXISTS: 4,
  E_COLLISION: 4,
  E_NEEDS_USER: 5,
};

export function exitCodeFor(env: Envelope): number {
  if (env.ok) return 0;
  return EXIT_CODES[env.errors[0]?.code ?? 'E_INTERNAL'] ?? 10;
}

export function okEnvelope(command: string, result: CommandResult): Envelope {
  return { ok: true, command, data: result.data, warnings: result.warnings ?? [], errors: [], next: result.next ?? [] };
}

export function errorEnvelope(command: string, e: unknown): Envelope {
  let errors: ErrorDetail[];
  if (e instanceof PrinciplesError) errors = e.toDetails();
  else {
    const message = e instanceof Error ? e.message : String(e);
    errors = [{ code: 'E_INTERNAL', message }];
    if (process.env.PRINCIPLES_DEBUG === '1' && e instanceof Error) process.stderr.write(`${e.stack ?? message}\n`);
  }
  return { ok: false, command, data: {}, warnings: [], errors, next: [] };
}

export function renderEnvelope(env: Envelope, human: boolean): string {
  if (human) {
    for (const key of ['text', 'card', 'message']) {
      const v = env.data[key];
      if (typeof v === 'string' && v !== '') return `${v}\n`;
    }
    return `${JSON.stringify(env, null, 2)}\n`;
  }
  return `${JSON.stringify(env)}\n`;
}

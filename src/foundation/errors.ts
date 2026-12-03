export type ErrorCode =
  | 'E_USAGE'
  | 'E_INVALID'
  | 'E_YAML'
  | 'E_NOT_FOUND'
  | 'E_ID_EXISTS'
  | 'E_ALREADY_EXISTS'
  | 'E_VERSION_CONFLICT'
  | 'E_READ_ONLY'
  | 'E_SCOPE_MISMATCH'
  | 'E_NO_WRITABLE_SOURCE'
  | 'E_FIRM_TOO_EARLY'
  | 'E_NOT_INITIALIZED'
  | 'E_NEEDS_USER'
  | 'E_INTERNAL'
  | 'E_STORE_INVARIANT'
  | 'E_STATE_DAMAGED'
  | 'E_LOCKED'
  | 'E_INDEX';

export interface ErrorDetail {
  code: ErrorCode;
  message: string;
  field?: string;
  hint?: string;
  [extra: string]: unknown;
}

export class PrinciplesError extends Error {
  readonly code: ErrorCode;
  readonly field: string | undefined;
  readonly hint: string | undefined;
  readonly details: Record<string, unknown>;
  readonly issues: ErrorDetail[];

  constructor(
    code: ErrorCode,
    message: string,
    opts: { field?: string; hint?: string; details?: Record<string, unknown>; issues?: ErrorDetail[] } = {},
  ) {
    super(message);
    this.name = 'PrinciplesError';
    this.code = code;
    this.field = opts.field;
    this.hint = opts.hint;
    this.details = opts.details ?? {};
    this.issues = opts.issues ?? [];
  }

  toDetails(): ErrorDetail[] {
    if (this.issues.length > 0) return this.issues;
    const d: ErrorDetail = { code: this.code, message: this.message, ...this.details };
    if (this.field !== undefined) d.field = this.field;
    if (this.hint !== undefined) d.hint = this.hint;
    return [d];
  }
}

export function stateDamaged(file: string, detail: string): PrinciplesError {
  return new PrinciplesError('E_STATE_DAMAGED', `${file} is damaged: ${detail}`, {
    hint: `Delete ${file}; it holds only internal bookkeeping`,
  });
}

export function parseStateJson(file: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw stateDamaged(file, `not valid JSON (${e.message})`);
  }
}

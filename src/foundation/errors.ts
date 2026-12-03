// Every failure the CLI can report carries a stable code. Skills branch on
// `errors[0].code`, so codes are part of the public contract.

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
  | 'E_COLLISION'
  | 'E_FIRM_TOO_EARLY'
  | 'E_NOT_INITIALIZED'
  | 'E_NEEDS_USER'
  | 'E_INTERNAL';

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

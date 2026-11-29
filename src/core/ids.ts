import { createHash, randomInt } from 'node:crypto';

// Ids are a kind prefix plus 7 Crockford base32 characters (35 bits). They
// never encode scope, so a principle keeps its id when it moves between
// scopes. The space is sparse, so a mistyped id almost never matches a real one.

export const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ID_BODY_LENGTH = 7;

export const PREFIXES = {
  principle: 'P',
  term: 'T',
  relation: 'R',
  case: 'C',
  draft: 'D',
  session: 'S',
} as const;

export type IdKind = keyof typeof PREFIXES;
export type RecordKind = 'principle' | 'term' | 'relation' | 'case';
export const RECORD_KINDS: readonly RecordKind[] = ['principle', 'term', 'relation', 'case'];

const BODY = `[${ALPHABET}]{${ID_BODY_LENGTH}}`;
export const ID_PATTERN = new RegExp(`^([PTRCDS])-(${BODY})$`);
export const ID_IN_TEXT = new RegExp(`\\b[PTRC]-${BODY}\\b`, 'g');

export function generateId(kind: IdKind): string {
  let body = '';
  for (let i = 0; i < ID_BODY_LENGTH; i++) body += ALPHABET[randomInt(ALPHABET.length)];
  return `${PREFIXES[kind]}-${body}`;
}

// The same harness session always gets the same tag: 7 Crockford characters
// taken from the sha256 of the harness's own session id.
export function sessionTag(harnessSessionId: string): string {
  const digest = createHash('sha256').update(harnessSessionId).digest();
  let body = '';
  for (let i = 0; i < ID_BODY_LENGTH; i++) body += ALPHABET[digest[i]! % ALPHABET.length];
  return `${PREFIXES.session}-${body}`;
}

// Accepts user or model input: case-insensitive, Crockford substitutions
// (O->0, I/L->1), and tolerates a missing hyphen. Returns null when the input
// cannot be an id at all.
export function normalizeId(input: string): string | null {
  const trimmed = input.trim().toUpperCase();
  const m = /^([PTRCDS])-?([0-9A-Z]{7})$/.exec(trimmed);
  if (!m) return null;
  const body = m[2]!.replace(/O/g, '0').replace(/[IL]/g, '1');
  if ([...body].some((c) => !ALPHABET.includes(c))) return null;
  return `${m[1]}-${body}`;
}

export function kindOfId(id: string): IdKind | null {
  const m = ID_PATTERN.exec(id);
  if (!m) return null;
  const prefix = m[1];
  for (const [kind, p] of Object.entries(PREFIXES)) if (p === prefix) return kind as IdKind;
  return null;
}

export function recordKindOfId(id: string): RecordKind | null {
  const k = kindOfId(id);
  return k !== null && (RECORD_KINDS as readonly string[]).includes(k) ? (k as RecordKind) : null;
}

export function isId(value: unknown, kind?: IdKind): value is string {
  if (typeof value !== 'string') return false;
  const k = kindOfId(value);
  return k !== null && (kind === undefined || k === kind);
}

function levenshtein(a: string, b: string): number {
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

// Suggest known ids within edit distance 2 of a mistyped one.
export function didYouMean(input: string, known: Iterable<string>, max = 3): string[] {
  const target = normalizeId(input) ?? input.trim().toUpperCase();
  const scored: Array<[string, number]> = [];
  for (const id of known) {
    const d = levenshtein(target, id);
    if (d <= 2) scored.push([id, d]);
  }
  return scored.sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0])).slice(0, max).map(([id]) => id);
}

import { readSync } from 'node:fs';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { loadConfig, openRegistry, resolvePaths, type Config, type Paths } from '../store/config.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import { isId, normalizeId } from '../records/ids.ts';
import type { Registry } from '../store/registry.ts';
import { STDIN_EXAMPLES } from '../vocabulary/vocabulary.ts';
import { parseYaml, type YamlMap } from '../foundation/yaml.ts';

export type FlagValues = Record<string, string | boolean | undefined>;

export function parseCmd(args: string[], options: ParseArgsOptionsConfig, usage: string, positionals: { min: number; max: number } = { min: 0, max: 0 }): { values: FlagValues; positionals: string[] } {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (e) {
    throw new PrinciplesError('E_USAGE', (e as Error).message, { hint: `Usage: principles ${usage}` });
  }
  const pos = parsed.positionals;
  if (pos.length < positionals.min || pos.length > positionals.max) {
    throw new PrinciplesError('E_USAGE', `expected ${positionals.min === positionals.max ? positionals.min : `${positionals.min}-${positionals.max}`} argument(s), got ${pos.length}`, {
      hint: `Usage: principles ${usage}`,
    });
  }
  return { values: parsed.values as FlagValues, positionals: pos };
}

export function str(values: FlagValues, key: string): string | undefined {
  const v = values[key];
  return typeof v === 'string' ? v : undefined;
}

export function flag(values: FlagValues, key: string): boolean {
  return values[key] === true;
}

export interface Open {
  paths: Paths;
  config: Config;
  registry: Registry;
}

export function openStore(): Open {
  const paths = resolvePaths();
  const config = loadConfig(paths);
  return { paths, config, registry: openRegistry(config) };
}

// ---------------------------------------------------------------- stdin

export function readStdin(): string {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  const buf = Buffer.alloc(65536);
  for (;;) {
    let n: number;
    try {
      n = readSync(0, buf, 0, buf.length, null);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EAGAIN') {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        continue;
      }
      if (code === 'EOF') break;
      throw e;
    }
    if (n === 0) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Content starting with "{" is JSON; anything else is the strict YAML subset.
export function parseInput(text: string, command: string, kind: keyof typeof STDIN_EXAMPLES): YamlMap {
  const trimmed = text.trim();
  if (trimmed === '') {
    throw new PrinciplesError('E_USAGE', 'this command reads its fields from stdin, and stdin was empty', {
      hint: `Pass fields through a quoted heredoc:\nprinciples ${command} <<'EOF'\nstatement: ...\nEOF`,
    });
  }
  if (trimmed.startsWith('{')) {
    let v: unknown;
    try {
      v = JSON.parse(trimmed);
    } catch (e) {
      throw new PrinciplesError('E_INVALID', `stdin looks like JSON but does not parse: ${(e as Error).message}`, {
        hint: 'Fix the JSON, or send the fields as plain "key: value" lines instead',
      });
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new PrinciplesError('E_INVALID', 'stdin JSON must be an object');
    }
    return v as YamlMap;
  }
  try {
    return parseYaml(text);
  } catch (e) {
    if (e instanceof PrinciplesError && e.code === 'E_YAML') {
      throw new PrinciplesError('E_YAML', e.message, {
        details: e.details,
        hint: e.hint === undefined ? STDIN_EXAMPLES[kind] : `${e.hint}\n${STDIN_EXAMPLES[kind]}`,
      });
    }
    throw e;
  }
}

export function asMap(v: unknown): YamlMap | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : undefined;
}

export function asList(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

// Rejects fields the command does not know, so a typo is not silently dropped.
export function onlyKeys(input: YamlMap, allowed: readonly string[], where = 'stdin'): void {
  for (const k of Object.keys(input)) {
    if (!allowed.includes(k)) {
      throw new PrinciplesError('E_INVALID', `unknown field "${k}" in ${where}`, { field: k, hint: `Allowed fields: ${allowed.join(', ')}` });
    }
  }
}

export function requireVersion(raw: string | undefined): number {
  if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) < 1) {
    throw new PrinciplesError('E_USAGE', '--expected-version N is required (the version you last read)', {
      hint: 'Run principles show <id> and pass data.version',
    });
  }
  return Number(raw);
}

export function sessionFlag(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const id = normalizeId(raw);
  if (id === null || !isId(id, 'session')) throw new PrinciplesError('E_USAGE', `--session must look like S-XXXXXXX, got "${raw}"`);
  return id;
}

export function requireText(raw: string | undefined, flagName: string): string {
  if (raw === undefined || raw.trim() === '') {
    throw new PrinciplesError('E_USAGE', `${flagName} "<text>" is required`);
  }
  return raw.trim();
}

export function summaryOf(entity: YamlMap): string {
  for (const k of ['statement', 'term', 'situation']) if (typeof entity[k] === 'string') return entity[k] as string;
  if (typeof entity.type === 'string') return `${String(asMap(entity.from)?.id)} ${entity.type} ${String(asMap(entity.to)?.id)}`;
  return '';
}

export function requireSession(raw: string | undefined): string {
  const tag = sessionFlag(raw);
  if (tag === undefined) throw new PrinciplesError('E_USAGE', '--session S-XXXXXXX is required', { hint: 'Use the session tag from the session start context' });
  return tag;
}

// "P-A,P-B" -> normalized ids; a malformed id is a usage error.
export function idList(raw: string | undefined, flagName: string): string[] {
  if (raw === undefined) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map((s) => {
      const id = normalizeId(s);
      if (id === null) throw new PrinciplesError('E_USAGE', `${flagName} must list ids like P-XXXXXXX, got "${s}"`);
      return id;
    });
}

export function intFlag(raw: string | undefined, flagName: string): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) throw new PrinciplesError('E_USAGE', `${flagName} must be a whole number`);
  return Number(raw);
}

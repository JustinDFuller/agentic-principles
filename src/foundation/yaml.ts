import { PrinciplesError } from './errors.ts';

// A strict YAML subset, so store files stay human-editable without a
// third-party parser.
//
// Supported:
//   - block mappings and block sequences, indented with spaces (no tabs)
//   - a sequence directly under its key at the same indent (`key:\n- item`)
//   - plain scalars, double-quoted scalars (escapes \" \\ \n \t \r \uXXXX), single-quoted scalars ('' escape)
//   - integers, null (`null` or `~`), booleans (`true` / `false`)
//   - literal block scalars `|` (clip) and `|-` (strip)
//   - the empty collections `[]` and `{}`
//   - single-line flow lists of scalars on input, e.g. [a, "b c"] (the writer always emits block lists)
//   - full-line comments (ignored, not preserved)
// Rejected with E_YAML (never misparsed):
//   - flow mappings and nested flow collections, anchors, aliases, tags, folded `>` scalars
//   - inline comments and plain scalars containing ": " or " #"
//   - duplicate keys, tabs in indentation, multi-line quoted scalars

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };
export type YamlMap = { [key: string]: YamlValue };

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.\-]*$/;
const RESERVED_PLAIN = new Set(['true', 'false', 'null', '~', 'yes', 'no', 'on', 'off', 'y', 'n']);

interface Line {
  no: number; // 1-based source line number
  indent: number;
  text: string; // content after indentation
  raw: string;
}

function fail(line: number | undefined, message: string, hint?: string): never {
  const where = line === undefined ? '' : `line ${line}: `;
  throw new PrinciplesError('E_YAML', `${where}${message}`, {
    details: line === undefined ? {} : { line },
    ...(hint === undefined ? {} : { hint }),
  });
}

function isBlankOrComment(raw: string): boolean {
  const t = raw.trim();
  return t === '' || t.startsWith('#');
}

class Parser {
  private readonly lines: string[];
  private i = 0;

  constructor(src: string) {
    this.lines = src.replace(/\r\n/g, '\n').split('\n');
  }

  private skipIgnorable(): void {
    while (this.i < this.lines.length && isBlankOrComment(this.lines[this.i]!)) this.i++;
  }

  private peek(): Line | null {
    this.skipIgnorable();
    if (this.i >= this.lines.length) return null;
    const raw = this.lines[this.i]!;
    const m = /^( *)(.*)$/.exec(raw)!;
    if (m[2]!.startsWith('\t') || /^ *\t/.test(raw)) fail(this.i + 1, 'tabs are not allowed in indentation');
    return { no: this.i + 1, indent: m[1]!.length, text: m[2]!.replace(/\s+$/, ''), raw };
  }

  parseDocument(): YamlMap {
    const first = this.peek();
    if (first === null) return {};
    if (first.indent !== 0) fail(first.no, 'document must start at column 0');
    if (isSeqItem(first.text)) fail(first.no, 'document root must be a mapping');
    const map = this.parseMapping(0);
    const rest = this.peek();
    if (rest !== null) fail(rest.no, 'unexpected indentation');
    return map;
  }

  private parseBlock(indent: number): YamlValue {
    const line = this.peek()!;
    return isSeqItem(line.text) ? this.parseSequence(indent) : this.parseMapping(indent);
  }

  private parseMapping(indent: number, firstLineOverride?: Line): YamlMap {
    const out: YamlMap = {};
    let override = firstLineOverride;
    for (;;) {
      const line = override ?? this.peek();
      override = undefined;
      if (line === null || line.indent < indent) return out;
      if (line.indent > indent) fail(line.no, 'unexpected indentation');
      if (isSeqItem(line.text)) return out; // a sibling sequence belongs to the caller
      const kv = splitKeyValue(line);
      if (Object.prototype.hasOwnProperty.call(out, kv.key)) fail(line.no, `duplicate key "${kv.key}"`);
      this.i++; // consume the key line
      out[kv.key] = this.parseValueAfterKey(kv.rest, line);
    }
  }

  private parseValueAfterKey(rest: string, line: Line): YamlValue {
    if (rest === '|' || rest === '|-') return this.parseBlockScalar(line.indent, rest === '|-');
    if (rest !== '') return parseScalar(rest, line.no);
    const next = this.peek();
    if (next === null) return null;
    if (next.indent > line.indent) return this.parseBlock(next.indent);
    if (next.indent === line.indent && isSeqItem(next.text)) return this.parseSequence(line.indent);
    return null;
  }

  private parseSequence(indent: number): YamlValue[] {
    const out: YamlValue[] = [];
    for (;;) {
      const line = this.peek();
      if (line === null || line.indent < indent) return out;
      if (line.indent > indent) fail(line.no, 'unexpected indentation');
      if (!isSeqItem(line.text)) return out;
      const content = line.text === '-' ? '' : line.text.slice(2);
      if (content === '') {
        this.i++;
        const next = this.peek();
        if (next === null || next.indent <= indent) out.push(null);
        else out.push(this.parseBlock(next.indent));
        continue;
      }
      if (content.startsWith('- ') || content === '-') fail(line.no, 'nested sequences on one line are not supported');
      if (looksLikeKeyValue(content)) {
        // `- key: value` starts a mapping whose keys align with `key`.
        const virtual: Line = { no: line.no, indent: indent + 2, text: content, raw: line.raw };
        out.push(this.parseMapping(indent + 2, virtual));
        continue;
      }
      if (content === '|' || content === '|-') fail(line.no, 'block scalars as sequence items are not supported', 'Quote the value instead');
      this.i++;
      out.push(parseScalar(content, line.no));
    }
  }

  private parseBlockScalar(parentIndent: number, strip: boolean): string {
    const collected: Array<{ no: number; raw: string }> = [];
    while (this.i < this.lines.length) {
      const raw = this.lines[this.i]!;
      if (raw.trim() === '') {
        collected.push({ no: this.i + 1, raw });
        this.i++;
        continue;
      }
      const ind = /^( *)/.exec(raw)![1]!.length;
      if (ind <= parentIndent) break;
      collected.push({ no: this.i + 1, raw });
      this.i++;
    }
    // Trailing blank lines belong to the document, not the scalar body, except
    // that `|` keeps exactly one final newline.
    while (collected.length > 0 && collected[collected.length - 1]!.raw.trim() === '') {
      collected.pop();
    }
    if (collected.length === 0) return '';
    const firstContent = collected.find((l) => l.raw.trim() !== '')!;
    const blockIndent = /^( *)/.exec(firstContent.raw)![1]!.length;
    const body = collected.map((l) => {
      if (l.raw.trim() === '') return '';
      const ind = /^( *)/.exec(l.raw)![1]!.length;
      if (ind < blockIndent) fail(l.no, 'block scalar line is less indented than its first line');
      return l.raw.slice(blockIndent);
    });
    const text = body.join('\n');
    return strip ? text : `${text}\n`;
  }
}

function isSeqItem(text: string): boolean {
  return text === '-' || text.startsWith('- ');
}

function looksLikeKeyValue(text: string): boolean {
  if (text.startsWith('"') || text.startsWith("'")) return false;
  const m = /^([^\s:]+):(?: |$)/.exec(text);
  return m !== null && KEY_RE.test(m[1]!);
}

function splitKeyValue(line: Line): { key: string; rest: string } {
  const m = /^([^\s:"']+):(?: +(.*))?$/.exec(line.text);
  if (!m) fail(line.no, `expected "key: value", got "${line.text}"`);
  const key = m[1]!;
  if (!KEY_RE.test(key)) fail(line.no, `invalid key "${key}"`, 'Keys use letters, digits, "_", "-" and "."');
  return { key, rest: (m[2] ?? '').trim() };
}

function parseScalar(text: string, lineNo: number): YamlValue {
  if (text.startsWith('"')) return parseDoubleQuoted(text, lineNo);
  if (text.startsWith("'")) return parseSingleQuoted(text, lineNo);
  if (text === '[]') return [];
  if (text === '{}') return {};
  if (text.startsWith('[') && text.endsWith(']') && text !== '[]') return parseFlowSequence(text, lineNo);
  if (/^[\[{&*!>%@`]/.test(text)) {
    fail(lineNo, `unsupported YAML syntax "${text}"`, 'Flow collections, anchors, aliases, tags and folded scalars are not allowed; quote the value');
  }
  if (text.includes(': ') || text.includes(' #') || text.endsWith(':')) {
    fail(lineNo, `ambiguous plain value "${text}"`, 'Wrap the value in double quotes');
  }
  if (text === 'null' || text === '~') return null;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?(0|[1-9][0-9]*)$/.test(text)) {
    const n = Number(text);
    if (!Number.isSafeInteger(n)) fail(lineNo, `integer out of range "${text}"`);
    return n;
  }
  if (/^-?[0-9]+\.[0-9]+$/.test(text)) return Number(text);
  if (RESERVED_PLAIN.has(text.toLowerCase())) {
    fail(lineNo, `ambiguous plain value "${text}"`, 'YAML readers disagree on this word; wrap it in double quotes');
  }
  return text;
}

// A single-line flow sequence of scalars, e.g. `[a, "b, c", 3]`.
function parseFlowSequence(text: string, lineNo: number): YamlValue[] {
  const inner = text.slice(1, -1);
  if (inner.trim() === '') return [];
  const raw: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (quote === '"') {
      cur += c;
      if (c === '\\' && i + 1 < inner.length) cur += inner[++i]!;
      else if (c === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (c === "'" && inner[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      cur += c;
      if (c === "'") quote = null;
      continue;
    }
    if (c === ',') {
      raw.push(cur);
      cur = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    cur += c;
  }
  raw.push(cur);
  return raw.map((item) => {
    const t = item.trim();
    if (t.startsWith('[') || t.startsWith('{')) {
      fail(lineNo, 'nested flow collections are not supported', 'Use a block list instead');
    }
    if (t === '') fail(lineNo, 'empty item in flow list');
    return parseScalar(t, lineNo);
  });
}

function parseDoubleQuoted(text: string, lineNo: number): string {
  let out = '';
  let i = 1;
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') break;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = text[++i];
    switch (n) {
      case '"': out += '"'; break;
      case '\\': out += '\\'; break;
      case '/': out += '/'; break;
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case 'u': {
        const hex = text.slice(i + 1, i + 5);
        if (!/^[0-9A-Fa-f]{4}$/.test(hex)) fail(lineNo, 'invalid \\u escape');
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
        break;
      }
      default:
        fail(lineNo, `unsupported escape "\\${n ?? ''}"`);
    }
  }
  if (i >= text.length) fail(lineNo, 'unterminated double-quoted string', 'Quoted strings must close on the same line; use "|" for multi-line text');
  if (text.slice(i + 1).trim() !== '') fail(lineNo, 'unexpected text after closing quote');
  return out;
}

function parseSingleQuoted(text: string, lineNo: number): string {
  let out = '';
  let i = 1;
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (c === "'") {
      if (text[i + 1] === "'") {
        out += "'";
        i++;
        continue;
      }
      break;
    }
    out += c;
  }
  if (i >= text.length) fail(lineNo, 'unterminated single-quoted string');
  if (text.slice(i + 1).trim() !== '') fail(lineNo, 'unexpected text after closing quote');
  return out;
}

export function parseYaml(src: string): YamlMap {
  return new Parser(src).parseDocument();
}

// ---------------------------------------------------------------- writer

function canBePlain(s: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_.\-\/]*$/.test(s) && !RESERVED_PLAIN.has(s.toLowerCase());
}

function quote(s: string): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

function blockStyle(s: string): '|' | '|-' | null {
  if (!s.includes('\n')) return null;
  if (s.startsWith(' ') || s.startsWith('\n')) return null; // indentation would be misread
  if (/[\t\r]/.test(s) || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(s)) return null;
  if (s.endsWith('\n\n')) return null;
  if (s.split('\n').some((l) => /\s+$/.test(l))) return null; // trailing spaces don't survive editors
  return s.endsWith('\n') ? '|' : '|-';
}

function scalarText(v: string | number | boolean | null): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail(undefined, `cannot serialize number ${v}`);
    return String(v);
  }
  return canBePlain(v) ? v : quote(v);
}

function isMap(v: YamlValue): v is YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function writeValueAfterKey(key: string, v: YamlValue, indent: number, out: string[]): void {
  const pad = ' '.repeat(indent);
  if (Array.isArray(v)) {
    if (v.length === 0) out.push(`${pad}${key}: []`);
    else {
      out.push(`${pad}${key}:`);
      writeSequence(v, indent + 2, out);
    }
    return;
  }
  if (isMap(v)) {
    if (Object.keys(v).length === 0) out.push(`${pad}${key}: {}`);
    else {
      out.push(`${pad}${key}:`);
      writeMapping(v, indent + 2, out);
    }
    return;
  }
  if (typeof v === 'string') {
    const style = blockStyle(v);
    if (style !== null) {
      out.push(`${pad}${key}: ${style}`);
      const body = style === '|' ? v.slice(0, -1) : v;
      for (const l of body.split('\n')) out.push(l === '' ? '' : `${pad}  ${l}`);
      return;
    }
  }
  out.push(`${pad}${key}: ${scalarText(v as string | number | boolean | null)}`);
}

function writeMapping(m: YamlMap, indent: number, out: string[]): void {
  for (const [k, v] of Object.entries(m)) {
    if (v === undefined) continue;
    if (!KEY_RE.test(k)) fail(undefined, `cannot serialize key "${k}"`);
    writeValueAfterKey(k, v, indent, out);
  }
}

function writeSequence(items: YamlValue[], indent: number, out: string[]): void {
  const pad = ' '.repeat(indent);
  for (const item of items) {
    if (isMap(item) && Object.keys(item).length > 0) {
      // First key shares the "- " line; the rest align under it.
      const sub: string[] = [];
      writeMapping(item, indent + 2, sub);
      out.push(`${pad}- ${sub[0]!.slice(indent + 2)}`);
      for (const l of sub.slice(1)) out.push(l);
    } else if (Array.isArray(item) && item.length > 0) {
      out.push(`${pad}-`);
      writeSequence(item, indent + 2, out);
    } else if (Array.isArray(item)) {
      out.push(`${pad}- []`);
    } else if (isMap(item)) {
      out.push(`${pad}- {}`);
    } else if (typeof item === 'string' && blockStyle(item) !== null) {
      out.push(`${pad}- ${quote(item)}`);
    } else {
      out.push(`${pad}- ${scalarText(item)}`);
    }
  }
}

export function stringifyYaml(m: YamlMap): string {
  const out: string[] = [];
  writeMapping(m, 0, out);
  return out.length === 0 ? '' : `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------- front matter

export interface FrontMatterDoc {
  data: YamlMap;
  body: string;
}

export function parseFrontMatter(src: string): FrontMatterDoc {
  const text = src.replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) fail(1, 'file must start with a "---" front matter line');
  const end = text.indexOf('\n---', 3);
  if (end === -1) fail(undefined, 'front matter is not closed with "---"');
  const after = text.slice(end + 4);
  if (after !== '' && !after.startsWith('\n')) fail(undefined, 'closing "---" must be on its own line');
  const yaml = text.slice(4, end + 1);
  try {
    const data = parseYaml(yaml);
    return { data, body: after.replace(/^\n/, '') };
  } catch (e) {
    // Report line numbers relative to the file, not the front matter block.
    if (e instanceof PrinciplesError && typeof e.details.line === 'number') {
      const line = (e.details.line as number) + 1;
      throw new PrinciplesError('E_YAML', e.message.replace(/^line \d+/, `line ${line}`), {
        details: { line },
        ...(e.hint === undefined ? {} : { hint: e.hint }),
      });
    }
    throw e;
  }
}

export function stringifyFrontMatter(doc: FrontMatterDoc): string {
  const body = doc.body === '' ? '' : doc.body.endsWith('\n') ? doc.body : `${doc.body}\n`;
  return `---\n${stringifyYaml(doc.data)}---\n${body}`;
}

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { HOOK_EVENTS } from '../../src/adapters/claude-code/hook.ts';
import { COMMANDS, COMMAND_PATHS } from '../../src/cli/dispatch.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const skills = readdirSync(join(ROOT, 'skills')).map((d) => `skills/${d}/SKILL.md`);

// Things the architect's text mentions that the CLI does not have (reported,
// not edited). Remove an entry when the CLI gains it; the test fails if an
// entry turns out to be unnecessary.
const KNOWN_MISSING: string[] = [];

describe('plugin consistency', () => {
  it('hooks.json is valid and every command is a handled event', () => {
    const hooks = JSON.parse(read('hooks/hooks.json')).hooks as Record<string, Array<{ hooks: Array<{ command: string }> }>>;
    let n = 0;
    for (const groups of Object.values(hooks)) {
      for (const g of groups) {
        for (const h of g.hooks) {
          const m = /^\$\{CLAUDE_PLUGIN_ROOT\}\/principles hook ([a-z-]+) --harness claude-code$/.exec(h.command);
          assert.ok(m, h.command);
          assert.ok(HOOK_EVENTS.includes(m[1]!), `no handler for ${m[1]}`);
          n++;
        }
      }
    }
    assert.equal(n, 5);
  });

  it('plugin.json is valid', () => {
    assert.equal(JSON.parse(read('.claude-plugin/plugin.json')).name, 'principles');
  });

  it('every skill has front matter with a description', () => {
    assert.ok(skills.length >= 6);
    for (const s of skills) assert.match(read(s), /^---\n(?:[^\n]*\n)*?description: ".+"\n(?:[^\n]*\n)*?---\n/, s);
  });

  // Command phrases: inline code spans and fenced lines (or the card source)
  // that start with "principles " or "${CLAUDE_PLUGIN_ROOT}/principles ".
  const flagsKnown = new Set<string>(['human']);
  for (const f of readdirSync(join(ROOT, 'src/cli/commands'))) {
    for (const m of readFileSync(join(ROOT, 'src/cli/commands', f), 'utf8').matchAll(/['"]?([a-z][a-z-]*)['"]?: \{ type: '(?:string|boolean)'/g)) flagsKnown.add(m[1]!);
  }
  const PHRASE = /^(?:\$\{CLAUDE_PLUGIN_ROOT\}\/)?principles ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?(.*)$/;

  function phrases(file: string): Array<{ w1: string; w2?: string; rest: string; line: string }> {
    const text = read(file);
    const spans: string[] = [];
    let fenced = false;
    for (const line of text.split('\n')) {
      if (line.trimStart().startsWith('```')) {
        fenced = !fenced;
        continue;
      }
      if (fenced) spans.push(line.trim());
      else for (const m of line.matchAll(/`([^`]+)`/g)) spans.push(m[1]!);
    }
    if (file.endsWith('.ts')) for (const m of text.matchAll(/\bprinciples ([a-z][a-z -]*[a-z])(?= |`|'|$)/gm)) spans.push(`principles ${m[1]}`);
    const out: Array<{ w1: string; w2?: string; rest: string; line: string }> = [];
    for (const s of spans) {
      const m = PHRASE.exec(s);
      if (m) out.push({ w1: m[1]!, ...(m[2] !== undefined ? { w2: m[2] } : {}), rest: m[3] ?? '', line: s });
    }
    return out;
  }

  const files = [...skills, 'PROTOCOL.md'];

  it('every command phrase is accepted by the dispatcher', () => {
    const missing = new Set<string>();
    for (const f of files) {
      for (const p of phrases(f)) {
        const entry = Object.hasOwn(COMMANDS, p.w1) ? COMMANDS[p.w1] : undefined;
        if (entry === undefined) missing.add(p.w1);
        else if (typeof entry !== 'function' && !(p.w2 !== undefined && Object.hasOwn(entry, p.w2))) missing.add(`${p.w1} ${p.w2 ?? ''}`.trim());
      }
    }
    assert.ok(COMMAND_PATHS.includes('checkpoint show'));
    assert.deepEqual([...missing].sort(), [...KNOWN_MISSING].sort());
  });

  it('every flag after a command phrase is a known flag (union of all commands)', () => {
    const unknown = new Set<string>();
    for (const f of [...files, 'src/vocabulary/protocol-card.ts']) {
      for (const p of phrases(f)) for (const m of `${p.w2 ?? ''}${p.rest}`.matchAll(/--([a-z][a-z-]*)/g)) if (!flagsKnown.has(m[1]!)) unknown.add(`--${m[1]}`);
    }
    assert.deepEqual([...unknown], []);
  });
});

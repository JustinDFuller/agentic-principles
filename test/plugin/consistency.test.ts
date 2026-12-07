import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { HOOK_EVENTS } from '../../src/adapters/claude-code/hook.ts';
import { LAUNCHER } from '../cli/harness.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const skills = readdirSync(join(ROOT, 'skills')).map((d) => `skills/${d}/SKILL.md`);
const listing = JSON.parse(spawnSync(process.execPath, [LAUNCHER, 'help'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } }).stdout).data.commands as Array<{ path: string; flags: string[] }>;
const known = new Map(listing.map((c) => [c.path, c]));

const KNOWN_MISSING: string[] = [];

describe('plugin consistency', () => {
  it('hooks.json is valid and every command is a handled event', () => {
    const hooks = JSON.parse(read('hooks/hooks.json')).hooks as Record<string, Array<{ hooks: Array<{ command: string }> }>>;
    let n = 0;
    for (const groups of Object.values(hooks)) {
      for (const g of groups) {
        for (const h of g.hooks) {
          const m = /^\"\$\{CLAUDE_PLUGIN_ROOT\}\/principles\" hook ([a-z-]+) --harness claude-code$/.exec(h.command);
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

  it('the repo is its own marketplace, listing the plugin at its root under the same name, with no pinned version', () => {
    const manifest = JSON.parse(read('.claude-plugin/plugin.json'));
    const market = JSON.parse(read('.claude-plugin/marketplace.json'));
    assert.equal(market.name, 'agentic-principles');
    assert.equal(typeof market.owner?.name, 'string');
    assert.deepEqual(market.plugins.map((p: { name: string; source: string }) => [p.name, p.source]), [[manifest.name, './']]);
    assert.equal(manifest.version, undefined);
    assert.equal(market.plugins[0].version, undefined);
  });

  it('every skill has front matter with a description', () => {
    assert.ok(skills.length >= 6);
    for (const s of skills) assert.match(read(s), /^---\n(?:[^\n]*\n)*?description: ".+"\n(?:[^\n]*\n)*?---\n/, s);
  });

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
    for (const span of spans) {
      for (const s of span.split(/(?=(?:\$\{CLAUDE_PLUGIN_ROOT\}\/)?principles [a-z])/)) {
        const m = PHRASE.exec(s);
        if (m) out.push({ w1: m[1]!, ...(m[2] !== undefined ? { w2: m[2] } : {}), rest: m[3] ?? '', line: s });
      }
    }
    return out;
  }

  function commandPath(p: { w1: string; w2?: string }): string | undefined {
    if (p.w2 !== undefined && known.has(`${p.w1} ${p.w2}`)) return `${p.w1} ${p.w2}`;
    if (known.has(p.w1)) return p.w1;
    return undefined;
  }

  const files = [...skills, 'PROTOCOL.md'];

  it('every command phrase is accepted by the dispatcher', () => {
    const missing = new Set<string>();
    for (const f of files) {
      for (const p of phrases(f)) if (commandPath(p) === undefined) missing.add(`${p.w1} ${p.w2 ?? ''}`.trim());
    }
    assert.ok(known.has('checkpoint show'));
    assert.deepEqual([...missing].sort(), [...KNOWN_MISSING].sort());
  });

  function allowedTools(file: string): string[] {
    const line = read(file).split('\n').find((l) => l.startsWith('allowed-tools:'));
    assert.ok(line, `${file} has no allowed-tools`);
    return JSON.parse(line.slice('allowed-tools:'.length).trim()) as string[];
  }

  function principlesRules(file: string): string[] {
    return allowedTools(file).flatMap((rule) => {
      const m = /^Bash\(\$\{CLAUDE_PLUGIN_ROOT\}\/principles ([a-z][a-z -]*?) \*\)$/.exec(rule);
      return m ? [m[1]!] : [];
    });
  }

  it('every principles command a skill uses is allowed by one of that skill\'s own Bash rules', () => {
    for (const f of skills) {
      const rules = principlesRules(f);
      for (const p of phrases(f)) {
        const path = commandPath(p);
        if (path === undefined) continue;
        assert.ok(
          rules.some((r) => path === r || path.startsWith(`${r} `)),
          `${f}: "principles ${path}" is not allowed by its own allowed-tools; generic principles * does not count`,
        );
      }
    }
  });

  it('no skill grants bare Edit or Write', () => {
    for (const f of skills) {
      const tools = allowedTools(f);
      assert.ok(!tools.includes('Edit') && !tools.includes('Write'), f);
    }
  });

  it('every flag after a command phrase is a flag of that command (nearest phrase on the line wins)', () => {
    const unknown = new Set<string>();
    for (const f of [...files, 'src/vocabulary/protocol-card.ts']) {
      for (const p of phrases(f)) {
        const path = commandPath(p);
        if (path === undefined) continue;
        const flags = new Set([...known.get(path)!.flags, 'human']);
        for (const m of `${p.w2 ?? ''}${p.rest}`.matchAll(/--([a-z][a-z-]*)/g)) if (!flags.has(m[1]!)) unknown.add(`${path}: --${m[1]}`);
      }
    }
    assert.deepEqual([...unknown], []);
  });
});

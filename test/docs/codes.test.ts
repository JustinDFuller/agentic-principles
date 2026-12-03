import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

const ROOT = resolve(import.meta.dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
}

function codesIn(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/'(E_[A-Z_]+)'/g)) out.push(m[1]!);
  for (const m of src.matchAll(/code: ((?:'[A-Z_]+'(?:\s*\|\s*)?)+)/g)) out.push(...[...m[1]!.matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]!));
  for (const m of src.matchAll(/^\s*\| '([A-Z_]+)'/gm)) out.push(m[1]!);
  return out;
}

describe('codes reference', () => {
  it('every error and doctor code defined in src appears in the Codes section of docs/architecture.md', () => {
    const doc = readFileSync(join(ROOT, 'docs', 'architecture.md'), 'utf8');
    const section = doc.slice(doc.indexOf('## Codes'), doc.indexOf('## Accepted risks'));
    assert.ok(section.length > 0, 'docs/architecture.md has no Codes section');
    const defined = new Set<string>();
    for (const file of sourceFiles(join(ROOT, 'src'))) for (const c of codesIn(readFileSync(file, 'utf8'))) defined.add(c);
    assert.ok(defined.size >= 30, `only ${defined.size} codes found`);
    const missing = [...defined].filter((c) => !section.includes(`\`${c}\``));
    assert.deepEqual(missing, []);
  });
});

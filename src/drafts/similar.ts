import type { YamlMap } from '../foundation/yaml.ts';

// Cheap near-duplicate detection and slug generation. Both drop the same
// small stopword list.

export const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'be', 'it', 'its', 'as', 'at', 'by',
  'that', 'this', 'than', 'then', 'when', 'over', 'instead', 'from', 'into', 'so', 'do', 'does', 'not', 'if', 'you', 'your',
]);

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !STOPWORDS.has(w));
}

export function slugify(text: string, fallback: string, taken: ReadonlySet<string> = new Set()): string {
  let base = tokens(text).slice(0, 6).join('-').slice(0, 48).replace(/-+$/, '');
  if (base === '') base = fallback;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 48 - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export interface Similar { id: string; statement: string; score: number }

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function findSimilar(statement: string, principles: Array<{ entity: YamlMap }>, threshold = 0.4): Similar[] {
  const target = new Set(tokens(statement));
  const out: Similar[] = [];
  for (const { entity } of principles) {
    if (entity.status !== 'active' || typeof entity.statement !== 'string' || typeof entity.id !== 'string') continue;
    const score = jaccard(target, new Set(tokens(entity.statement)));
    if (score >= threshold) out.push({ id: entity.id, statement: entity.statement, score: Math.round(score * 100) / 100 });
  }
  return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 3);
}

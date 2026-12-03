import type { Registry } from '../store/registry.ts';
import { STOPWORDS } from '../drafts/similar.ts';
import { CUE_PHRASES, CUE_TEXT, REQUIREMENT_CUE } from '../vocabulary/vocabulary.ts';
import type { YamlMap } from '../foundation/yaml.ts';

// Lexical retrieval, done in the core so every backend ranks the same way:
// keyword phrases x3, tag words x2, plus BM25 over the principle's text.

const EXTRA_STOPWORDS = [
  'i', 'me', 'my', 'we', 'our', 'us', 'he', 'she', 'they', 'them', 'their', 'was', 'were', 'been', 'has', 'have', 'had', 'will', 'would',
  'could', 'can', 'should', 'but', 'about', 'what', 'which', 'how', 'just', 'also', 'any', 'all', 'one', 'some', 'there', 'these', 'those',
];
const STOP = new Set([...STOPWORDS, ...EXTRA_STOPWORDS]);

export const BM25_K1 = 1.2;
export const BM25_B = 0.75;

// Crude on purpose: strips a trailing ing, ed or es, or a final s on words
// longer than four letters, and never leaves fewer than three letters.
export function stem(word: string): string {
  let w = word;
  for (const suffix of ['ing', 'ed', 'es']) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  if (w === word && w.endsWith('s') && w.length > 4) w = w.slice(0, -1);
  // Drop a final "e" so "delete", "deleting" and "deleted" share a stem.
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !STOP.has(w)).map(stem);
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function map(v: unknown): YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : {};
}

export interface Doc {
  id: string;
  entity: YamlMap;
  text: string;
  keywords: string[];
  tagTokens: string[];
}

export interface Scored {
  id: string;
  score: number;
  entity: YamlMap;
}

export function principleDoc(p: YamlMap, termNames: string[]): Doc {
  const aw = map(p.applies_when);
  const text = [String(p.statement ?? ''), String(aw.summary ?? ''), ...strList(p.exceptions), ...termNames].join(' ');
  const tagTokens = [...new Set(strList(aw.tags).flatMap((t) => tokenize(t.replace(/-/g, ' '))))];
  return { id: String(p.id), entity: p, text, keywords: strList(aw.keywords), tagTokens };
}

export function termDoc(t: YamlMap): Doc {
  return { id: String(t.id), entity: t, text: `${String(t.term ?? '')} ${String(t.definition ?? '')}`, keywords: [], tagTokens: [] };
}

export function scoreDocs(query: string, docs: Doc[]): Scored[] {
  const qTokens = [...new Set(tokenize(query))];
  const lowerQuery = query.toLowerCase();
  const qSet = new Set(qTokens);
  const tokenized = docs.map((d) => tokenize(d.text));
  const n = docs.length;
  const avgdl = n === 0 ? 0 : tokenized.reduce((sum, t) => sum + t.length, 0) / n;
  const df = new Map<string, number>();
  for (const t of qTokens) df.set(t, tokenized.filter((toks) => toks.includes(t)).length);

  return docs.map((d, i) => {
    const toks = tokenized[i]!;
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    let bm25 = 0;
    for (const t of qTokens) {
      const f = tf.get(t) ?? 0;
      if (f === 0) continue;
      const dfT = df.get(t)!;
      const idf = Math.log(1 + (n - dfT + 0.5) / (dfT + 0.5));
      const norm = avgdl === 0 ? 1 : 1 - BM25_B + BM25_B * (toks.length / avgdl);
      bm25 += (idf * f * (BM25_K1 + 1)) / (f + BM25_K1 * norm);
    }
    const keywordHits = d.keywords.filter((k) => k.trim() !== '' && lowerQuery.includes(k.toLowerCase())).length;
    const tagHits = d.tagTokens.filter((t) => qSet.has(t)).length;
    return { id: d.id, entity: d.entity, score: 3 * keywordHits + 2 * tagHits + bm25 };
  });
}

function rank(scored: Scored[]): Scored[] {
  return scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

function termNamesOf(registry: Registry, p: YamlMap): string[] {
  const out: string[] = [];
  for (const id of strList(p.terms)) {
    try {
      out.push(String(registry.get(id).entity.term ?? ''));
    } catch {
      // an unresolvable term contributes nothing
    }
  }
  return out;
}

export function searchPrinciples(registry: Registry, query: string): Scored[] {
  const docs = registry
    .list('principle')
    .filter((r) => r.valid && r.entity.status === 'active')
    .map((r) => principleDoc(r.entity, termNamesOf(registry, r.entity)));
  return rank(scoreDocs(query, docs));
}

export function searchTerms(registry: Registry, query: string): Scored[] {
  const docs = registry
    .list('term')
    .filter((r) => r.valid && r.entity.status === 'active')
    .map((r) => termDoc(r.entity));
  return rank(scoreDocs(query, docs));
}

const CUE_REGEXES = CUE_PHRASES.map((p) => {
  const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ $/, '\\s');
  return new RegExp(`\\b${escaped}${/[a-z]$/i.test(p) ? '\\b' : ''}`, 'i');
});

// Returns the cue line when the prompt reads like a correction or preference.
export function detectCue(prompt: string): string | undefined {
  const text = prompt.replace(/[\u2018\u2019]/g, "'");
  return CUE_REGEXES.some((r) => r.test(text)) ? CUE_TEXT : undefined;
}

const REQUIREMENT_REGEXES = [/\bfor this (project|repo|repository|feature|service|app|endpoint)\b/i, /\b(must|has to|needs to) (return|be|have|support|accept|reject|respond)\b/i];

// Returns the cue line when the prompt reads like a requirement for this project.
export function detectRequirementCue(prompt: string): string | undefined {
  return REQUIREMENT_REGEXES.some((r) => r.test(prompt)) ? REQUIREMENT_CUE : undefined;
}

// Every tag of an active principle whose words all appear in the prompt.
export function promptTags(registry: Registry, prompt: string): string[] {
  const words = new Set(tokenize(prompt));
  const out = new Set<string>();
  for (const r of registry.list('principle')) {
    if (!r.valid || r.entity.status !== 'active') continue;
    for (const t of strList(map(r.entity.applies_when).tags)) {
      const toks = tokenize(t.replace(/-/g, ' '));
      if (toks.length > 0 && toks.every((w) => words.has(w))) out.add(t);
    }
  }
  return [...out];
}

import { PrinciplesError } from '../../foundation/errors.ts';
import { ensureSession, lineDigest, markInjected, markPairLines } from '../../sessions/sessions.ts';
import { detectCue, detectRequirementCue, promptTags, searchPrinciples, searchTerms } from '../../retrieval/retrieve.ts';
import { renderPairResolved, renderPairsHeader, renderPairUnresolved } from '../../vocabulary/protocol-card.ts';
import { resolveConflict } from '../../conflicts/resolve.ts';
import { getSetting } from '../../settings/settings.ts';
import { renderIndexLine, renderPrincipleCard, renderTermCard, renderTermIndexLine } from '../../vocabulary/vocabulary.ts';
import type { YamlMap } from '../../foundation/yaml.ts';
import { asList, intFlag, openStore, parseCmd, readStdin, requireSession, str, type Open, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { termMap } from '../records.ts';

const round = (n: number): number => Math.round(n * 1000) / 1000;

export const searchSpec: CommandSpec = {
  usage: 'search "<query>" [--limit 5] [--kind principle|term]',
  options: { limit: { type: 'string' }, kind: { type: 'string' } },
};

export function search(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, searchSpec, { min: 1, max: 1 });
  const kind = str(values, 'kind') ?? 'principle';
  if (kind !== 'principle' && kind !== 'term') throw new PrinciplesError('E_USAGE', '--kind must be principle or term');
  const limit = intFlag(str(values, 'limit'), '--limit') ?? 5;
  const { registry } = openStore();
  const scored = (kind === 'term' ? searchTerms(registry, positionals[0]!) : searchPrinciples(registry, positionals[0]!)).filter((s) => s.score > 0).slice(0, limit);
  const results = scored.map((s) =>
    kind === 'term'
      ? { id: s.id, score: round(s.score), term: s.entity.term, definition: s.entity.definition }
      : { id: s.id, score: round(s.score), statement: s.entity.statement, strength: s.entity.strength, maturity: s.entity.maturity },
  );
  const text = scored.map((s) => (kind === 'term' ? renderTermIndexLine(s.entity) : renderIndexLine(s.entity))).join('\n');
  return { data: { results, text } };
}

export interface RelevantResult {
  text: string;
  injected: string[];
  cue?: string;
  requirement_cue?: string;
  pairs?: PairResult[];
}

export interface PairResult {
  a: string;
  b: string;
  result: string;
  message: string;
}

const PAIR_CAP = 4;

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function selectRelevant(open: Open, tag: string, prompt: string, topK: number, budget: number): RelevantResult {
  const { paths, config, registry } = open;
  const minScore = Number(getSetting(config, 'inject.prompt_min_score'));
  const session = ensureSession(paths, tag);

  const earlier = new Set(session.injected);
  const scored = searchPrinciples(registry, prompt).filter((s) => s.score >= minScore);
  const chosen = scored.filter((s) => !earlier.has(s.id)).slice(0, topK);

  const blocks: string[] = [];
  const injected: string[] = [];
  let used = 0;
  for (const s of chosen) {
    const terms = termMap(s.entity, registry);
    const parts = [renderPrincipleCard(s.entity, { terms })];
    for (const t of asList(s.entity.terms)) {
      const term: YamlMap | undefined = typeof t === 'string' ? terms.get(t) : undefined;
      if (term !== undefined) parts.push(renderTermCard(term));
    }
    const block = parts.join('\n\n');
    const cost = block.length + (blocks.length > 0 ? 2 : 0);
    if (used + cost > budget) break;
    used += cost;
    blocks.push(block);
    injected.push(s.id);
  }
  if (injected.length > 0) {
    const snapshots = Object.fromEntries(
      chosen.filter((s) => injected.includes(s.id)).map((s) => [s.id, { mv: Number(s.entity.meaning_version), statement: String(s.entity.statement), maturity: String(s.entity.maturity), strength: String(s.entity.strength) }]),
    );
    markInjected(paths, tag, injected, snapshots);
  }

  const candidates: Array<{ key: string; line: string; pair: PairResult }> = [];
  const relevantIds = scored.slice(0, PAIR_CAP).map((s) => s.id);
  const tags = relevantIds.length >= 2 ? promptTags(registry, prompt) : [];
  for (let i = 0; i < relevantIds.length; i++) {
    for (let j = i + 1; j < relevantIds.length; j++) {
      const a = relevantIds[i]!;
      const b = relevantIds[j]!;
      const { data } = resolveConflict(registry, a, b, { tags, paths: [] });
      const line = data.result === 'resolved' ? renderPairResolved({ a, b, message: data.message, winner: data.winner!, judgment: data.judgment }) : renderPairUnresolved(a, b);
      candidates.push({ key: pairKey(a, b), line, pair: { a, b, result: data.result, message: data.message } });
    }
  }
  const fresh = candidates.filter((c) => session.pairs?.[c.key] !== lineDigest(c.line));

  const header = renderPairsHeader();
  const kept: typeof fresh = [];
  let size = used + (blocks.length > 0 ? 2 : 0) + header.length;
  for (const c of fresh) {
    if (size + 1 + c.line.length > budget) break;
    size += 1 + c.line.length;
    kept.push(c);
  }
  if (kept.length > 0) markPairLines(paths, tag, Object.fromEntries(kept.map((c) => [c.key, c.line])));

  const sections = [blocks.join('\n\n')];
  const pairs = kept.map((c) => c.pair);
  if (kept.length > 0) sections.push([header, ...kept.map((c) => c.line)].join('\n'));
  const text = sections.filter((x) => x !== '').join('\n\n');
  const cue = detectCue(prompt, tag);
  const requirement = detectRequirementCue(prompt, tag);
  return {
    text,
    injected,
    ...(cue !== undefined ? { cue } : {}),
    ...(requirement !== undefined ? { requirement_cue: requirement } : {}),
    ...(pairs.length > 0 ? { pairs } : {}),
  };
}

export const relevantSpec: CommandSpec = {
  usage: 'relevant --session S-… [--top-k K] [--budget N]',
  options: { session: { type: 'string' }, 'top-k': { type: 'string' }, budget: { type: 'string' } },
};

export function relevant(args: string[]): CommandResult {
  const { values } = parseCmd(args, relevantSpec);
  const tag = requireSession(str(values, 'session'));
  const open = openStore();
  const prompt = readStdin();
  const topK = intFlag(str(values, 'top-k'), '--top-k') ?? Number(getSetting(open.config, 'inject.prompt_top_k'));
  const budget = intFlag(str(values, 'budget'), '--budget') ?? Number(getSetting(open.config, 'inject.prompt_max_chars'));
  return { data: { ...selectRelevant(open, tag, prompt, topK, budget) } };
}

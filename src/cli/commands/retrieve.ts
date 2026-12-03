import { PrinciplesError } from '../../foundation/errors.ts';
import { ensureSession, markInjected } from '../../sessions/sessions.ts';
import { detectCue, detectRequirementCue, promptTags, searchPrinciples, searchTerms } from '../../retrieval/retrieve.ts';
import { renderPairResolved, renderPairsHeader, renderPairUnresolved } from '../../vocabulary/protocol-card.ts';
import { resolveConflict } from '../../conflicts/resolve.ts';
import { getSetting } from '../../settings/settings.ts';
import { renderIndexLine, renderPrincipleCard, renderTermCard, renderTermIndexLine } from '../../vocabulary/vocabulary.ts';
import type { YamlMap } from '../../foundation/yaml.ts';
import { asList, intFlag, openStore, parseCmd, readStdin, requireSession, str, type Open } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { termMap } from '../records.ts';

const round = (n: number): number => Math.round(n * 1000) / 1000;

export function search(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, { limit: { type: 'string' }, kind: { type: 'string' } }, 'search "<query>" [--limit 5] [--kind principle|term]', { min: 1, max: 1 });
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

// Picks the top-k principles for a prompt that were not injected yet this
// session, as full cards with their terms, and marks them injected. Shared by
// the `relevant` command and the prompt hook.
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
  if (injected.length > 0) markInjected(paths, tag, injected);

  // Pairs among the principles relevant to this prompt: injected now, or
  // skipped because they were injected earlier this session.
  let text = blocks.join('\n\n');
  const pairs: PairResult[] = [];
  const lines: string[] = [];
  if (injected.length > 0) {
    const relevantIds = scored.filter((s) => injected.includes(s.id) || earlier.has(s.id)).slice(0, PAIR_CAP).map((s) => s.id);
    const tags = promptTags(registry, prompt);
    for (let i = 0; i < relevantIds.length; i++) {
      for (let j = i + 1; j < relevantIds.length; j++) {
        const a = relevantIds[i]!;
        const b = relevantIds[j]!;
        try {
          const { data } = resolveConflict(registry, a, b, { tags, paths: [] });
          pairs.push({ a, b, result: data.result, message: data.message });
          lines.push(data.result === 'resolved' ? renderPairResolved(data.message, data.winner!) : renderPairUnresolved(a, b));
        } catch {
          // a pair that cannot be resolved here contributes nothing
        }
      }
    }
    const header = renderPairsHeader();
    const kept: string[] = [];
    let size = used + 2 + header.length;
    for (const line of lines) {
      if (size + 1 + line.length > budget) break;
      size += 1 + line.length;
      kept.push(line);
    }
    if (kept.length > 0) text = `${text}\n\n${header}\n${kept.join('\n')}`;
  }
  const cue = detectCue(prompt);
  const requirement = detectRequirementCue(prompt);
  return {
    text,
    injected,
    ...(cue !== undefined ? { cue } : {}),
    ...(requirement !== undefined ? { requirement_cue: requirement } : {}),
    ...(pairs.length > 0 ? { pairs } : {}),
  };
}

export function relevant(args: string[]): CommandResult {
  const { values } = parseCmd(args, { session: { type: 'string' }, 'top-k': { type: 'string' }, budget: { type: 'string' } }, 'relevant --session S-… [--top-k K] [--budget N]');
  const tag = requireSession(str(values, 'session'));
  const open = openStore();
  const prompt = readStdin();
  const topK = intFlag(str(values, 'top-k'), '--top-k') ?? Number(getSetting(open.config, 'inject.prompt_top_k'));
  const budget = intFlag(str(values, 'budget'), '--budget') ?? Number(getSetting(open.config, 'inject.prompt_max_chars'));
  return { data: { ...selectRelevant(open, tag, prompt, topK, budget) } };
}

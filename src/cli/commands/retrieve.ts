import { PrinciplesError } from '../../core/errors.ts';
import { ensureSession, markInjected } from '../../core/sessions.ts';
import { detectCue, searchPrinciples, searchTerms } from '../../core/retrieve.ts';
import { getSetting } from '../../core/settings.ts';
import { renderIndexLine, renderPrincipleCard, renderTermCard, renderTermIndexLine } from '../../core/vocabulary.ts';
import type { YamlMap } from '../../core/yaml.ts';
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
}

// Picks the top-k principles for a prompt that were not injected yet this
// session, as full cards with their terms, and marks them injected. Shared by
// the `relevant` command and the prompt hook.
export function selectRelevant(open: Open, tag: string, prompt: string, topK: number, budget: number): RelevantResult {
  const { paths, config, registry } = open;
  const minScore = Number(getSetting(config, 'inject.prompt_min_score'));
  const session = ensureSession(paths, tag);

  const chosen = searchPrinciples(registry, prompt)
    .filter((s) => s.score >= minScore && !session.injected.includes(s.id))
    .slice(0, topK);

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
  const cue = detectCue(prompt);
  return { text: blocks.join('\n\n'), injected, ...(cue !== undefined ? { cue } : {}) };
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

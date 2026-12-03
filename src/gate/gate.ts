import type { Config, Paths } from '../store/config.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import type { Registry } from '../store/registry.ts';
import { resolveConflict, type ResolveResult } from '../conflicts/resolve.ts';
import { searchPrinciples } from '../retrieval/retrieve.ts';
import { loadSession } from '../sessions/sessions.ts';
import { getSetting } from '../settings/settings.ts';
import { jaccard, tokens } from '../drafts/similar.ts';
import { GATE_NEXT, MARKERS } from '../vocabulary/vocabulary.ts';

export const TRIGGERS = ['correction', 'preference', 'fork', 'default_mismatch', 'conflict', 'boundary'] as const;
export type Trigger = (typeof TRIGGERS)[number];

export interface GateInput {
  trigger: Trigger;
  session: string;
  text: string;
  blocking?: boolean;
  headless?: boolean;
  kindGuess?: 'principle' | 'requirement';
  between?: [string, string];
  tags?: string[];
  paths?: string[];
  project?: string;
}

export interface GateMatch {
  id: string;
  statement: string;
  strength: string;
  maturity: string;
  score: number;
  cite: string;
}

export interface GateOutput {
  data: {
    action: 'route_requirement' | 'resolve' | 'apply_existing' | 'elicit' | 'none';
    mode?: 'create' | 'revise' | 'compare';
    target?: string;
    target_version?: number;
    ask_now?: boolean;
    halt?: boolean;
    ask_at_end?: boolean;
    unattended?: boolean;
    proceed_with_assumption?: boolean;
    matches: GateMatch[];
    rejected?: { case: string; decision: string };
    resolve?: ResolveResult;
    reason?: string;
    message?: string;
  };
  next: string[];
}

const REJECTED_SIMILARITY = 0.5;
const MAX_MATCHES = 3;

export function recommendNext(config: Config): string {
  return GATE_NEXT.recommend[getSetting(config, 'recommend.mode') as keyof typeof GATE_NEXT.recommend];
}

export function confirmNext(config: Config): string {
  return GATE_NEXT.confirm[getSetting(config, 'confirm.mode') as keyof typeof GATE_NEXT.confirm];
}

export function cardChoiceNext(config: Config): string[] {
  return [recommendNext(config), confirmNext(config)];
}

export function runGate(registry: Registry, config: Config, input: GateInput, paths?: Paths): GateOutput {
  if (input.kindGuess === 'requirement') {
    return { data: { action: 'route_requirement', matches: [] }, next: [...GATE_NEXT.routeRequirement] };
  }

  if (input.trigger === 'conflict') {
    if (input.between === undefined) {
      throw new PrinciplesError('E_USAGE', '--trigger conflict needs --between P-A,P-B', { hint: 'Name the two principles that disagree' });
    }
    const { data: resolved, next } = resolveConflict(registry, input.between[0], input.between[1], {
      tags: input.tags ?? [],
      paths: input.paths ?? [],
      ...(input.project !== undefined ? { project: input.project } : {}),
    });
    return { data: { action: 'resolve', matches: [], resolve: resolved, message: resolved.message }, next };
  }

  const words = new Set(tokens(input.text));
  for (const c of registry.list('case')) {
    if (c.entity.outcome !== 'rejected') continue;
    const decision = String(c.entity.decision ?? '');
    const situation = String(c.entity.situation ?? '');
    if (jaccard(words, new Set(tokens(decision))) >= REJECTED_SIMILARITY || jaccard(words, new Set(tokens(situation))) >= REJECTED_SIMILARITY) {
      return {
        data: { action: 'none', matches: [], rejected: { case: String(c.entity.id), decision }, reason: 'rejected before' },
        next: [GATE_NEXT.rejected],
      };
    }
  }

  const minScore = Number(getSetting(config, 'inject.prompt_min_score'));
  const matches: GateMatch[] = searchPrinciples(registry, input.text)
    .filter((s) => s.score >= minScore)
    .slice(0, MAX_MATCHES)
    .map((s) => {
      const id = s.id;
      const statement = String(s.entity.statement);
      const maturity = String(s.entity.maturity);
      return {
        id,
        statement,
        strength: String(s.entity.strength),
        maturity,
        score: Math.round(s.score * 1000) / 1000,
        cite: maturity === 'workshop' ? MARKERS.applying(id, statement) : MARKERS.citation(id),
      };
    });
  const top = matches[0];

  if (top !== undefined && (input.trigger === 'fork' || input.trigger === 'default_mismatch')) {
    return { data: { action: 'apply_existing', matches }, next: [GATE_NEXT.applyExisting] };
  }

  const compare = top !== undefined && (input.trigger === 'correction' || input.trigger === 'preference');
  const revise = top !== undefined && input.trigger === 'boundary';
  const policy = String(getSetting(config, 'ask.policy'));
  const data: GateOutput['data'] = {
    action: 'elicit',
    mode: compare ? 'compare' : revise ? 'revise' : 'create',
    matches,
    ask_now: policy === 'immediate' ? true : policy === 'reversibility' ? input.blocking === true : false,
  };
  let next: string[];
  if (top !== undefined && (compare || revise)) {
    const target = registry.get(top.id);
    data.target = top.id;
    data.target_version = target.version;
    if (compare) next = [...GATE_NEXT.compare(top.cite, top.id, target.version), ...cardChoiceNext(config)];
    else next = [GATE_NEXT.skill, GATE_NEXT.revise(top.id, target.version), GATE_NEXT.present, ...cardChoiceNext(config)];
  } else {
    next = [GATE_NEXT.skill, GATE_NEXT.draft(input.session), GATE_NEXT.present, ...cardChoiceNext(config)];
  }

  const unattended = paths !== undefined && loadSession(paths, input.session)?.attended === false;
  if (unattended) data.unattended = true;
  if (input.headless === true || unattended) {
    const headless = String(getSetting(config, 'ask.headless'));
    if (headless === 'halt') {
      if (input.trigger === 'correction' || input.trigger === 'preference') {
        data.ask_at_end = true;
        next = [next[0]!, GATE_NEXT.askAtEnd, ...next.slice(1)];
      } else {
        data.halt = true;
        next = [next[0]!, GATE_NEXT.halt, ...next.slice(1)];
      }
    } else if (headless === 'assume_and_flag') {
      data.halt = false;
      data.proceed_with_assumption = true;
    } else {
      return { data: { action: 'none', matches, reason: 'headless apply_only', ...(unattended ? { unattended: true } : {}) }, next: [] };
    }
  }
  return { data, next };
}

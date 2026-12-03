import { PrinciplesError } from '../foundation/errors.ts';
import type { Registry } from '../store/registry.ts';
import { CONFLICT_NEXT, CONFLICT_REASONS, MARKERS } from '../vocabulary/vocabulary.ts';
import type { YamlMap } from '../foundation/yaml.ts';
import { staleEndpoints, type StaleEndpoint } from './stale.ts';

export interface ResolveContext {
  tags: string[];
  paths: string[];
  project?: string;
}

export interface Precedent {
  id: string;
  situation: string;
  decision: string;
  outcome: string;
}

export type ResolveReason = 'tension' | 'edge_conflict' | 'asked_by' | 'meta_disagreement' | 'no_rule' | 'stale_rule';

export interface ResolveResult {
  result: 'resolved' | 'unresolved' | 'needs_judgment';
  winner?: string;
  loser?: string;
  via: string[];
  derived: boolean;
  judgment: string[];
  reason?: ResolveReason;
  asked_by?: string;
  precedents: Precedent[];
  message: string;
}

type Tri = 'true' | 'false' | 'judgment';

interface Edge {
  id: string;
  type: string;
  from: string;
  to: string;
  when: YamlMap;
  stale: StaleEndpoint[];
}

const MAX_DEPTH = 3;
const STRENGTH_RANK: Record<string, number> = { must: 3, should: 2, prefer: 1 };
const MATURITY_RANK: Record<string, number> = { stable: 3, tested: 2, workshop: 1 };

function map(v: unknown): YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : {};
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function evalWhen(when: YamlMap, ctx: ResolveContext): Tri {
  const tags = new Set(ctx.tags.map((t) => t.toLowerCase()));
  const any = strList(when.tags_any);
  const all = strList(when.tags_all);
  const projects = strList(when.projects);
  if (any.length > 0 && !any.some((t) => tags.has(t.toLowerCase()))) return 'false';
  if (all.length > 0 && !all.every((t) => tags.has(t.toLowerCase()))) return 'false';
  if (projects.length > 0 && (ctx.project === undefined || !projects.includes(ctx.project))) return 'false';
  return typeof when.note === 'string' && when.note !== '' ? 'judgment' : 'true';
}

type Order = 'equal' | 'narrower' | 'looser' | 'incomparable';
type Restriction = Set<string> | null;

function restriction(list: string[], absent: Restriction): Restriction {
  return list.length > 0 ? new Set(list) : absent;
}

function subsetOf(a: Restriction, b: Restriction): boolean {
  if (b === null) return true;
  if (a === null) return false;
  return [...a].every((t) => b.has(t));
}

function compareRestrictions(x: Restriction, y: Restriction): Order {
  const xWithin = subsetOf(x, y);
  const yWithin = subsetOf(y, x);
  if (xWithin && yWithin) return 'equal';
  if (xWithin) return 'narrower';
  if (yWithin) return 'looser';
  return 'incomparable';
}

function compareNotes(x: string | undefined, y: string | undefined): Order {
  if (x === y) return 'equal';
  if (x === undefined) return 'looser';
  if (y === undefined) return 'narrower';
  return 'incomparable';
}

function invert(o: Order): Order {
  if (o === 'narrower') return 'looser';
  if (o === 'looser') return 'narrower';
  return o;
}

function noteText(when: YamlMap): string | undefined {
  return typeof when.note === 'string' && when.note !== '' ? when.note : undefined;
}

function conditionOrders(x: YamlMap, y: YamlMap): Order[] {
  return [
    compareRestrictions(restriction(strList(x.tags_any), null), restriction(strList(y.tags_any), null)),
    invert(compareRestrictions(restriction(strList(x.tags_all), new Set()), restriction(strList(y.tags_all), new Set()))),
    compareRestrictions(restriction(strList(x.projects), null), restriction(strList(y.projects), null)),
    compareNotes(noteText(x), noteText(y)),
  ];
}

function atLeastAsNarrow(x: Edge, y: Edge): boolean {
  return conditionOrders(x.when, y.when).every((o) => o === 'equal' || o === 'narrower');
}

function narrower(x: Edge, y: Edge): boolean {
  const orders = conditionOrders(x.when, y.when);
  return orders.every((o) => o === 'equal' || o === 'narrower') && orders.some((o) => o === 'narrower');
}

function mostSpecific(edges: Edge[]): Edge | undefined {
  return edges.find((x) => edges.every((y) => y === x || atLeastAsNarrow(x, y)));
}

function noteOf(e: Edge): string[] {
  return typeof e.when.note === 'string' && e.when.note !== '' ? [e.when.note] : [];
}

function pathBetween(edges: Edge[], from: string, to: string): string[] | null {
  const queue: Array<{ at: string; via: string[] }> = [{ at: from, via: [] }];
  const seen = new Set([from]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.via.length >= MAX_DEPTH) continue;
    for (const e of edges) {
      if (e.from !== cur.at) continue;
      const via = [...cur.via, e.id];
      if (e.to === to) return via;
      if (!seen.has(e.to)) {
        seen.add(e.to);
        queue.push({ at: e.to, via });
      }
    }
  }
  return null;
}

type Vote = 'A' | 'B' | 'abstain' | 'ask';

export function resolveConflict(registry: Registry, aInput: string, bInput: string, ctx: ResolveContext): { data: ResolveResult; next: string[] } {
  const data = decide(registry, aInput, bInput, ctx);
  if (data.result === 'resolved') {
    return { data, next: [data.judgment.length > 0 ? `Check whether this still holds before relying on it: ${data.judgment.join('; ')}` : 'Paste data.message to the user verbatim'] };
  }
  return { data, next: CONFLICT_NEXT(String(registry.get(aInput).entity.id), String(registry.get(bInput).entity.id)) };
}

function decide(registry: Registry, aInput: string, bInput: string, ctx: ResolveContext): ResolveResult {
  const principle = (input: string): YamlMap => {
    const rec = registry.get(input);
    if (rec.kind !== 'principle' || rec.entity.status !== 'active') {
      throw new PrinciplesError('E_INVALID', `${input} must be an active principle`, { field: 'principle' });
    }
    return rec.entity;
  };
  const pa = principle(aInput);
  const pb = principle(bInput);
  const A = String(pa.id);
  const B = String(pb.id);
  if (A === B) throw new PrinciplesError('E_INVALID', `${A} cannot conflict with itself`);

  const canonCache = new Map<string, string>();
  const canon = (id: string): string => {
    let c = canonCache.get(id);
    if (c === undefined) {
      c = String(registry.get(id).entity.id);
      canonCache.set(id, c);
    }
    return c;
  };
  const edges: Edge[] = registry
    .list('relation')
    .filter((r) => r.entity.status === 'active')
    .map((r) => ({
      id: String(r.entity.id),
      type: String(r.entity.type),
      from: canon(String(map(r.entity.from).id)),
      to: canon(String(map(r.entity.to).id)),
      when: map(r.entity.when),
      stale: staleEndpoints(registry, r.entity),
    }));

  const precedents = (): Precedent[] =>
    registry
      .list('case')
      .filter((c) => {
        const ids = (Array.isArray(c.entity.principles) ? c.entity.principles : []).map((p) => canon(String(map(p).id)));
        return ids.includes(A) && ids.includes(B);
      })
      .sort((x, y) => String(y.entity.at).localeCompare(String(x.entity.at)) || String(y.entity.id).localeCompare(String(x.entity.id)))
      .slice(0, 3)
      .map((c) => ({ id: String(c.entity.id), situation: String(c.entity.situation ?? ''), decision: String(c.entity.decision ?? ''), outcome: String(c.entity.outcome ?? '') }));

  const resolved = (winner: string, via: string[], derived: boolean, judgment: string[]): ResolveResult => {
    const loser = winner === A ? B : A;
    return { result: 'resolved', winner, loser, via, derived, judgment, precedents: [], message: MARKERS.resolved(winner, loser, via.join(', ')) };
  };
  const open = (result: 'unresolved' | 'needs_judgment', reason: ResolveReason, text: string, extra: { asked_by?: string } = {}): ResolveResult => ({
    result,
    via: [],
    derived: false,
    judgment: [],
    reason,
    ...extra,
    precedents: precedents(),
    message: `${MARKERS.conflict(A, B)} — ${text}`,
  });

  const between = edges.filter((e) => (e.from === A && e.to === B) || (e.from === B && e.to === A));
  const staleRule = between.find((e) => e.stale.length > 0 && evalWhen(e.when, ctx) !== 'false');
  if (staleRule !== undefined) {
    return open('needs_judgment', 'stale_rule', CONFLICT_REASONS.stale_rule(staleRule.id, staleRule.stale[0]!.id));
  }
  if (between.some((e) => e.type === 'tension')) return open('needs_judgment', 'tension', CONFLICT_REASONS.tension);

  const kept = between.filter((e) => e.type === 'precedes' && evalWhen(e.when, ctx) !== 'false');
  const aOver = kept.filter((e) => e.from === A);
  const bOver = kept.filter((e) => e.from === B);
  if (aOver.length > 0 && bOver.length === 0) return resolved(A, aOver.map((e) => e.id), false, aOver.flatMap(noteOf));
  if (bOver.length > 0 && aOver.length === 0) return resolved(B, bOver.map((e) => e.id), false, bOver.flatMap(noteOf));
  if (aOver.length > 0 && bOver.length > 0) {
    const ea = mostSpecific(aOver);
    const eb = mostSpecific(bOver);
    if (ea !== undefined && bOver.every((o) => narrower(ea, o))) return resolved(A, [ea.id], false, noteOf(ea));
    if (eb !== undefined && aOver.every((o) => narrower(eb, o))) return resolved(B, [eb.id], false, noteOf(eb));
    return open('unresolved', 'edge_conflict', CONFLICT_REASONS.edge_conflict);
  }

  const live = edges.filter((e) => e.type === 'precedes' && evalWhen(e.when, ctx) === 'true');
  const ab = pathBetween(live, A, B);
  const ba = pathBetween(live, B, A);
  if (ab !== null && ba !== null) return open('unresolved', 'edge_conflict', CONFLICT_REASONS.edge_conflict);
  if (ab !== null) return resolved(A, ab, true, []);
  if (ba !== null) return resolved(B, ba, true, []);

  const refines = edges.filter((e) => e.type === 'refines');
  const metas = registry
    .list('principle')
    .filter((r) => r.entity.status === 'active' && r.entity.kind === 'meta' && typeof map(r.entity.resolver).type === 'string')
    .map((r) => r.entity);
  const vote = (meta: YamlMap): Vote => {
    const resolver = map(meta.resolver);
    const params = map(resolver.params);
    const type = String(resolver.type);
    const whenBoth = typeof params.when_both === 'string' ? params.when_both : undefined;
    const both = (field: string): boolean => whenBoth === undefined || (pa[field] === whenBoth && pb[field] === whenBoth);
    const higher = (ra: number, rb: number): Vote => (ra === rb ? 'abstain' : ra > rb ? 'A' : 'B');
    switch (type) {
      case 'ask':
        return both('strength') ? 'ask' : 'abstain';
      case 'strength':
        return both('strength') ? higher(STRENGTH_RANK[String(pa.strength)] ?? 0, STRENGTH_RANK[String(pb.strength)] ?? 0) : 'abstain';
      case 'maturity':
        return higher(MATURITY_RANK[String(pa.maturity)] ?? 0, MATURITY_RANK[String(pb.maturity)] ?? 0);
      case 'recency': {
        const ta = String(pa.updated_at);
        const tb = String(pb.updated_at);
        return ta === tb ? 'abstain' : ta > tb ? 'A' : 'B';
      }
      case 'scope_order': {
        const order = strList(params.order);
        const ia = order.indexOf(String(map(pa.scope).level));
        const ib = order.indexOf(String(map(pb.scope).level));
        return ia < 0 || ib < 0 || ia === ib ? 'abstain' : ia < ib ? 'A' : 'B';
      }
      case 'specificity': {
        const aRefinesB = pathBetween(refines, A, B) !== null;
        const bRefinesA = pathBetween(refines, B, A) !== null;
        return aRefinesB === bRefinesA ? 'abstain' : aRefinesB ? 'A' : 'B';
      }
      default:
        return 'abstain';
    }
  };

  const metaIds = new Set(metas.map((m) => String(m.id)));
  const metaEdges = edges.filter((e) => e.type === 'precedes' && metaIds.has(e.from) && metaIds.has(e.to) && evalWhen(e.when, ctx) !== 'false');
  const tiers: YamlMap[][] = [];
  let remaining = [...metas].sort((x, y) => String(x.id).localeCompare(String(y.id)));
  while (remaining.length > 0) {
    const left = new Set(remaining.map((m) => String(m.id)));
    const layer = remaining.filter((m) => !metaEdges.some((e) => e.to === String(m.id) && e.from !== e.to && left.has(e.from)));
    if (layer.length === 0) {
      tiers.push(remaining);
      break;
    }
    tiers.push(layer);
    const placed = new Set(layer.map((m) => String(m.id)));
    remaining = remaining.filter((m) => !placed.has(String(m.id)));
  }
  for (const tier of tiers) {
    const votes = tier.map((m) => ({ id: String(m.id), vote: vote(m) }));
    const asker = votes.find((v) => v.vote === 'ask');
    if (asker !== undefined) return open('unresolved', 'asked_by', CONFLICT_REASONS.asked_by(asker.id), { asked_by: asker.id });
    const forA = votes.filter((v) => v.vote === 'A').map((v) => v.id);
    const forB = votes.filter((v) => v.vote === 'B').map((v) => v.id);
    if (forA.length > 0 && forB.length > 0) return open('unresolved', 'meta_disagreement', CONFLICT_REASONS.meta_disagreement);
    if (forA.length > 0) return resolved(A, forA, false, []);
    if (forB.length > 0) return resolved(B, forB, false, []);
  }

  return open('unresolved', 'no_rule', CONFLICT_REASONS.no_rule);
}

import { loadDraft } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { kindOfId, normalizeId, RECORD_KINDS, type RecordKind } from '../../records/ids.ts';
import { maturityEvidence, thresholdsFrom } from '../../checkpoints/maturity.ts';
import { getSetting } from '../../settings/settings.ts';
import { MESSAGES, renderIndexLine, renderGuide, renderLegend, renderRelationLine } from '../../vocabulary/vocabulary.ts';
import type { YamlMap } from '../../foundation/yaml.ts';
import { asList, asMap, openStore, parseCmd, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { renderCard, renderDraftCard } from '../records.ts';
import { staleEndpoints } from '../../conflicts/stale.ts';

const SUMMARY_FIELDS = ['id', 'kind', 'principle_kind', 'status', 'strength', 'maturity', 'statement', 'term', 'type', 'from', 'to', 'situation', 'outcome', 'source', 'warnings'];

function summarize(kind: RecordKind, r: { entity: YamlMap; source: string; warnings: string[] }): Record<string, unknown> {
  const e = r.entity;
  const out: Record<string, unknown> = { id: e.id, kind, status: typeof e.status === 'string' ? e.status : 'recorded' };
  if (kind === 'principle') {
    out.principle_kind = e.kind;
    out.strength = e.strength;
    out.maturity = e.maturity;
    out.statement = e.statement;
  } else if (kind === 'term') out.term = e.term;
  else if (kind === 'relation') {
    out.type = e.type;
    out.from = asMap(e.from)?.id;
    out.to = asMap(e.to)?.id;
  } else {
    out.situation = e.situation;
    out.outcome = e.outcome;
  }
  out.source = r.source;
  out.warnings = r.warnings;
  return out;
}

export const listSpec: CommandSpec = {
  usage: 'list [--kind principle|term|relation|case] [--status active|all|<status>] [--tag t] [--fields a,b]',
  options: { kind: { type: 'string' }, status: { type: 'string' }, tag: { type: 'string' }, fields: { type: 'string' } },
};

export function list(args: string[]): CommandResult {
  const { values } = parseCmd(args, listSpec);
  const kind = (str(values, 'kind') ?? 'principle') as RecordKind;
  if (!RECORD_KINDS.includes(kind)) throw new PrinciplesError('E_USAGE', `--kind must be one of: ${RECORD_KINDS.join(', ')}`);
  const status = str(values, 'status') ?? 'active';
  const tag = str(values, 'tag');
  const fields = str(values, 'fields')?.split(',').map((f) => f.trim()).filter((f) => f !== '');
  if (fields !== undefined) {
    const unknown = fields.filter((f) => !SUMMARY_FIELDS.includes(f));
    if (unknown.length > 0) throw new PrinciplesError('E_USAGE', `unknown field(s): ${unknown.join(', ')}`, { hint: `Fields: ${SUMMARY_FIELDS.join(', ')}` });
  }
  const { registry } = openStore();
  const records = registry
    .list(kind)
    .filter((r) => kind === 'case' || status === 'all' || r.entity.status === status)
    .filter((r) => {
      if (tag === undefined) return true;
      const tags = kind === 'case' ? asMap(r.entity.context)?.tags : asMap(r.entity.applies_when)?.tags;
      return asList(tags).includes(tag);
    })
    .map((r) => {
      const s = summarize(kind, r);
      if (fields === undefined) return s;
      return Object.fromEntries(Object.entries(s).filter(([k]) => fields.includes(k)));
    });
  return { data: { kind, count: records.length, records } };
}

export const showSpec: CommandSpec = {
  usage: 'show <id> [--with relations,terms,cases]',
  options: { with: { type: 'string' } },
};

export function show(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, showSpec, { min: 1, max: 1 });
  const withs = (str(values, 'with') ?? '').split(',').map((w) => w.trim()).filter((w) => w !== '');
  const allowed = ['relations', 'terms', 'cases'];
  const bad = withs.filter((w) => !allowed.includes(w));
  if (bad.length > 0) throw new PrinciplesError('E_USAGE', `unknown --with value: ${bad.join(', ')}`, { hint: `Allowed: ${allowed.join(', ')}` });
  const { config, registry } = openStore();
  const rec = registry.get(positionals[0]!);
  const data: Record<string, unknown> = {
    record: rec.entity,
    source: rec.source,
    version: rec.version,
    warnings: rec.warnings,
    forwarded_from: rec.forwarded_from,
    card: renderCard(rec.kind, rec.entity, registry),
  };
  const id = String(rec.entity.id);
  if (rec.kind === 'principle') data.maturity = maturityEvidence(rec.entity, registry.readLedger(), thresholdsFrom(config));
  if (withs.includes('relations')) {
    data.relations = registry
      .list('relation')
      .filter((r) => r.entity.status === 'active' && (asMap(r.entity.from)?.id === id || asMap(r.entity.to)?.id === id))
      .map((r) => ({
        id: r.entity.id,
        line: renderRelationLine(r.entity) + staleEndpoints(registry, r.entity).map((end) => MESSAGES.staleSuffix(end)).join(''),
      }));
  }
  if (withs.includes('terms')) {
    data.terms = asList(rec.entity.terms).flatMap((t) => (typeof t === 'string' ? [registry.get(t).entity] : []));
  }
  if (withs.includes('cases')) {
    data.cases = registry
      .list('case')
      .filter((c) => asList(c.entity.principles).some((p) => asMap(p)?.id === id))
      .map((c) => {
        const entry = asList(c.entity.principles).map(asMap).find((p) => p?.id === id);
        return {
          id: c.entity.id,
          situation: c.entity.situation,
          decision: c.entity.decision,
          outcome: c.entity.outcome,
          role: entry?.role,
          meaning_version: entry?.meaning_version,
          open: c.entity.outcome === 'corrected' && entry?.role === 'applied' && entry.meaning_version === rec.entity.meaning_version,
        };
      });
  }
  return { data };
}

export const legendSpec: CommandSpec = {
  usage: 'legend',
  options: {},
};

export function legend(args: string[]): CommandResult {
  parseCmd(args, legendSpec);
  return { data: { text: renderLegend() } };
}

export const guideSpec: CommandSpec = {
  usage: 'guide',
  options: {},
};

export function guide(args: string[]): CommandResult {
  parseCmd(args, guideSpec);
  return { data: { text: renderGuide() } };
}

export const renderCmdSpec: CommandSpec = {
  usage: 'render card <id|D-token> | render legend | render guide | render index [--budget N]',
  options: { budget: { type: 'string' } },
};

export function renderCmd(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, renderCmdSpec, { min: 1, max: 2 });
  const sub = positionals[0]!;
  if (sub === 'legend') return legend([]);
  if (sub === 'guide') return guide([]);
  if (sub === 'card') {
    if (positionals.length !== 2) throw new PrinciplesError('E_USAGE', 'render card needs an id or draft token', { hint: 'Usage: principles render card <id|D-token>' });
    const { paths, registry } = openStore();
    const target = positionals[1]!;
    const norm = normalizeId(target);
    if (norm !== null && kindOfId(norm) === 'draft') {
      const d = loadDraft(paths, norm);
      return { data: { text: renderDraftCard(d, registry) } };
    }
    const rec = registry.get(target);
    return { data: { text: renderCard(rec.kind, rec.entity, registry) } };
  }
  if (sub === 'index') {
    if (positionals.length !== 1) throw new PrinciplesError('E_USAGE', 'render index takes no arguments, only --budget N');
    const { config, registry } = openStore();
    const rawBudget = str(values, 'budget');
    if (rawBudget !== undefined && !/^\d+$/.test(rawBudget)) throw new PrinciplesError('E_USAGE', '--budget must be a whole number');
    const budget = rawBudget !== undefined ? Number(rawBudget) : Number(getSetting(config, 'inject.index_max_chars'));
    return { data: renderIndex(registry.list('principle').filter((r) => r.entity.status === 'active').map((r) => r.entity), budget) };
  }
  throw new PrinciplesError('E_USAGE', `unknown render target "${sub}"`, { hint: 'Use: render card <id|D-token>, render legend, render guide, or render index' });
}

function groupOf(p: YamlMap): number {
  if (p.strength === 'must') return 0;
  if (p.maturity === 'workshop') return 1;
  return 2;
}

export function renderIndex(principles: YamlMap[], budget: number): { text: string; included: number; omitted: number } {
  const sorted = [...principles].sort((a, b) => groupOf(a) - groupOf(b) || String(a.id).localeCompare(String(b.id)));
  const header = MESSAGES.indexHeader(sorted.length);
  const lines = sorted.map(renderIndexLine);
  const build = (k: number): string => {
    const omitted = lines.length - k;
    return [header, ...lines.slice(0, k), ...(omitted > 0 ? [MESSAGES.indexMore(omitted)] : [])].join('\n');
  };
  let k = lines.length;
  while (k > 0 && build(k).length > budget) k--;
  return { text: build(k), included: k, omitted: lines.length - k };
}

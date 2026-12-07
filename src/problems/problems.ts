import type { Registry } from '../store/registry.ts';
import type { YamlMap, YamlValue } from '../foundation/yaml.ts';
import { flat } from '../vocabulary/vocabulary.ts';

export interface ProblemExample {
  case: string;
  situation: string;
  decision: string;
  quote?: string;
  at: string;
}

export interface ProblemGroup {
  id: string;
  statement: string;
  meaning_version: number;
  open: ProblemExample[];
  earlier: number;
}

function asMap(v: unknown): YamlMap | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : undefined;
}

function asList(v: YamlValue | undefined): YamlValue[] {
  return Array.isArray(v) ? v : [];
}

function text(v: YamlValue | undefined): string {
  return typeof v === 'string' ? flat(v) : '';
}

function newestFirst(a: ProblemExample, b: ProblemExample): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  return a.case < b.case ? 1 : a.case > b.case ? -1 : 0;
}

export function openProblems(registry: Registry, only?: string): ProblemGroup[] {
  const groups = new Map<string, ProblemGroup>();
  for (const c of registry.list('case')) {
    if (c.entity.outcome !== 'corrected') continue;
    for (const entry of asList(c.entity.principles)) {
      const applied = asMap(entry);
      if (applied === undefined || applied.role !== 'applied' || typeof applied.id !== 'string') continue;
      const rec = registry.find(applied.id, { followMerges: false });
      if (rec === null || rec.entity.kind !== 'principle' || rec.entity.status !== 'active') continue;
      const id = String(rec.entity.id);
      if (only !== undefined && id !== only) continue;
      const group = groups.get(id) ?? {
        id,
        statement: String(rec.entity.statement),
        meaning_version: Number(rec.entity.meaning_version),
        open: [],
        earlier: 0,
      };
      groups.set(id, group);
      if (Number(applied.meaning_version) === group.meaning_version) {
        group.open.push({
          case: String(c.entity.id),
          situation: text(c.entity.situation),
          decision: text(c.entity.decision),
          ...(text(c.entity.feedback_quote) !== '' ? { quote: text(c.entity.feedback_quote) } : {}),
          at: String(c.entity.at),
        });
      } else {
        group.earlier++;
      }
    }
  }
  return [...groups.values()]
    .filter((g) => g.open.length > 0)
    .map((g) => ({ ...g, open: [...g.open].sort(newestFirst) }))
    .sort((a, b) => b.open.length - a.open.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

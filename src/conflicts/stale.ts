import type { YamlMap } from '../foundation/yaml.ts';
import type { Registry } from '../store/registry.ts';

export interface StaleEndpoint {
  id: string;
  recorded: number;
  current: number;
  reason: 'meaning' | 'merged';
}

export interface StaleRelation {
  id: string;
  source: string;
  endpoints: StaleEndpoint[];
}

function map(v: unknown): YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : {};
}

export function staleEndpoints(registry: Registry, relation: YamlMap): StaleEndpoint[] {
  const out: StaleEndpoint[] = [];
  for (const end of [map(relation.from), map(relation.to)]) {
    const id = String(end.id);
    const rec = registry.find(id, { followMerges: false });
    if (rec === null) continue;
    const recorded = Number(end.meaning_version);
    const current = Number(rec.entity.meaning_version);
    if (rec.entity.status === 'merged') out.push({ id, recorded, current, reason: 'merged' });
    else if (current > recorded) out.push({ id, recorded, current, reason: 'meaning' });
  }
  return out;
}

export function staleRelations(registry: Registry): StaleRelation[] {
  return registry
    .list('relation')
    .filter((r) => r.entity.status === 'active')
    .map((r) => ({ id: String(r.entity.id), source: r.source, endpoints: staleEndpoints(registry, r.entity) }))
    .filter((r) => r.endpoints.length > 0);
}

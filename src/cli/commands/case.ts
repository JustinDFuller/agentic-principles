import { now } from '../../foundation/clock.ts';
import { createDraft } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { SCHEMAS, validate } from '../../records/schema.ts';
import type { YamlMap } from '../../foundation/yaml.ts';
import { asList, asMap, onlyKeys, openStore, parseCmd, parseInput, readStdin, sessionFlag, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { PLACEHOLDER, commitNext, renderDraftCard } from '../records.ts';

export const caseDraftSpec: CommandSpec = {
  usage: 'case draft [--session S-…]',
  options: { session: { type: 'string' } },
};

export function caseDraft(args: string[]): CommandResult {
  const { values } = parseCmd(args, caseDraftSpec);
  const session = sessionFlag(str(values, 'session'));
  const input = parseInput(readStdin(), 'case draft', 'case');
  onlyKeys(input, ['situation', 'principles', 'decision', 'resolution', 'outcome', 'feedback_quote', 'context', 'produced']);
  const { paths, config, registry } = openStore();
  if (input.principles !== undefined && !Array.isArray(input.principles)) {
    throw new PrinciplesError('E_INVALID', 'principles must be a list of {id, role}', { field: 'principles' });
  }
  const principles = asList(input.principles).map((p, i): YamlMap => {
    const m = asMap(p);
    if (m === undefined || typeof m.id !== 'string') {
      throw new PrinciplesError('E_INVALID', `principles[${i}] needs an id`, { field: `principles[${i}].id` });
    }
    onlyKeys(m, ['id', 'role', 'meaning_version'], `principles[${i}]`);
    const rec = registry.get(m.id);
    if (rec.kind !== 'principle') throw new PrinciplesError('E_INVALID', `principles[${i}].id must be a principle id`, { field: `principles[${i}].id` });
    const current = Number(rec.entity.meaning_version);
    if (m.meaning_version !== undefined && (typeof m.meaning_version !== 'number' || !Number.isInteger(m.meaning_version) || m.meaning_version < 1 || m.meaning_version > current)) {
      throw new PrinciplesError('E_INVALID', `principles[${i}].meaning_version must be a whole number from 1 to ${current}`, { field: `principles[${i}].meaning_version` });
    }
    return {
      id: String(rec.entity.id),
      meaning_version: m.meaning_version === undefined ? current : Number(m.meaning_version),
      ...(m.role !== undefined ? { role: m.role } : {}),
    };
  });
  const at = now();
  const entity: YamlMap = {
    schema: SCHEMAS.case,
    id: PLACEHOLDER.case,
    at,
    ...(session !== undefined ? { session } : {}),
    scope: { level: 'user', key: config.user.key },
    ...(input.context !== undefined ? { context: input.context } : {}),
    ...(input.situation !== undefined ? { situation: input.situation } : {}),
    principles,
    ...(input.decision !== undefined ? { decision: input.decision } : {}),
    ...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
    ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
    ...(input.feedback_quote !== undefined ? { feedback_quote: input.feedback_quote } : {}),
    ...(input.produced !== undefined ? { produced: input.produced } : {}),
    visibility: 'private',
    version: 1,
    provenance: { origin_store: registry.primaryFor('user').backend.describe().store_id },
    created_at: at,
    updated_at: at,
  };
  const issues = validate('case', entity);
  if (issues.length > 0) throw new PrinciplesError('E_INVALID', 'case draft is invalid', { issues });
  delete entity.id;
  const draft = createDraft(paths, { op: 'create', kind: 'case', entity, ...(session !== undefined ? { session } : {}) });
  return {
    data: { token: draft.token, op: 'create', kind: 'case', card: renderDraftCard(draft, registry), expires_at: draft.expires_at },
    next: commitNext(draft.token, config),
  };
}

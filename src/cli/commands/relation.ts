import { now } from '../../foundation/clock.ts';
import { createDraft } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { isId, normalizeId } from '../../records/ids.ts';
import { RELATION_TYPES, SCHEMAS, validate } from '../../records/schema.ts';
import type { Registry } from '../../store/registry.ts';
import { MESSAGES } from '../../vocabulary/vocabulary.ts';
import type { YamlMap, YamlValue } from '../../foundation/yaml.ts';
import { asList, onlyKeys, openStore, parseCmd, parseInput, readStdin, requireText, requireVersion, sessionFlag, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { PLACEHOLDER, commitNext, renderCard, truncateSummary } from '../records.ts';
import { loadTarget, raiseMultiline } from './principle.ts';

export function endpoint(registry: Registry, raw: unknown, field: 'from' | 'to'): { id: string; meaning_version: number } {
  const id = typeof raw === 'string' ? normalizeId(raw) : null;
  if (id === null || !isId(id, 'principle')) {
    throw new PrinciplesError('E_INVALID', `${field} must be a principle id like P-XXXXXXX`, { field });
  }
  const rec = registry.get(id, { followMerges: false });
  if (rec.kind !== 'principle' || rec.entity.status !== 'active') {
    throw new PrinciplesError('E_INVALID', `${field} ${id} must be an active principle`, { field });
  }
  return { id, meaning_version: Number(rec.entity.meaning_version) };
}

export const relationDraftSpec: CommandSpec = {
  usage: 'relation draft [--session S-…]',
  options: { session: { type: 'string' } },
};

export function relationDraft(args: string[]): CommandResult {
  const { values } = parseCmd(args, relationDraftSpec);
  const session = sessionFlag(str(values, 'session'));
  const input = parseInput(readStdin(), 'relation draft', 'relation');
  onlyKeys(input, ['type', 'from', 'to', 'when', 'rationale', 'case']);
  raiseMultiline('relation', input, 'relation draft');
  const { paths, config, registry } = openStore();
  if (typeof input.type !== 'string' || !(RELATION_TYPES as readonly string[]).includes(input.type)) {
    throw new PrinciplesError('E_INVALID', `type must be one of: ${RELATION_TYPES.join(', ')}`, { field: 'type' });
  }
  let from = endpoint(registry, input.from, 'from');
  let to = endpoint(registry, input.to, 'to');
  if (input.type === 'tension' && from.id > to.id) [from, to] = [to, from];
  const at = now();
  const provenance: YamlMap = { origin: 'user_decision', origin_store: registry.primaryFor('user').backend.describe().store_id };
  if (input.case !== undefined) provenance.case = input.case;
  const entity: YamlMap = {
    schema: SCHEMAS.relation,
    id: PLACEHOLDER.relation,
    type: input.type,
    status: 'active',
    scope: { level: 'user', key: config.user.key },
    from: { ...from },
    to: { ...to },
    ...(input.when !== undefined ? { when: input.when } : {}),
    ...(input.rationale !== undefined ? { rationale: input.rationale } : {}),
    version: 1,
    provenance,
    history: [{ version: 1, at, change: 'created', summary: 'Created' }],
    created_at: at,
    updated_at: at,
  };
  const issues = validate('relation', entity);
  if (issues.length > 0) throw new PrinciplesError('E_INVALID', 'relation draft is invalid', { issues });
  delete entity.id;
  const draft = createDraft(paths, { op: 'create', kind: 'relation', entity, ...(session !== undefined ? { session } : {}) });
  return {
    data: { token: draft.token, op: 'create', kind: 'relation', card: renderCard('relation', entity, registry, draft.token), expires_at: draft.expires_at },
    next: commitNext(draft.token, config),
  };
}

export const relationRetireSpec: CommandSpec = {
  usage: 'relation retire <id> --expected-version N --reason "<text>"',
  options: { 'expected-version': { type: 'string' }, reason: { type: 'string' }, session: { type: 'string' } },
};

export function relationRetire(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, relationRetireSpec, { min: 1, max: 1 });
  const expected = requireVersion(str(values, 'expected-version'));
  const reason = requireText(str(values, 'reason'), '--reason');
  const session = sessionFlag(str(values, 'session'));
  const { paths, config, registry } = openStore();
  const current = loadTarget(registry, positionals[0]!, expected, 'relation');
  const at = now();
  const id = String(current.entity.id);
  const next: YamlMap = {
    ...structuredClone(current.entity),
    status: 'retired',
    version: current.version + 1,
    updated_at: at,
    history: [
      ...asList(current.entity.history),
      { version: current.version + 1, at, change: 'status', summary: truncateSummary(MESSAGES.retired(id, reason)) },
    ] as YamlValue[],
  };
  const issues = validate('relation', next);
  if (issues.length > 0) throw new PrinciplesError('E_INVALID', 'retired relation is invalid', { issues });
  const draft = createDraft(paths, {
    op: 'retire',
    kind: 'relation',
    entity: next,
    target_id: id,
    base_version: current.version,
    change: { type: 'status', reason },
    ...(session !== undefined ? { session } : {}),
  });
  return {
    data: { token: draft.token, op: 'retire', kind: 'relation', card: renderCard('relation', next, registry, draft.token), expires_at: draft.expires_at },
    next: commitNext(draft.token, config),
  };
}

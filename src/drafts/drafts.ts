import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '../foundation/atomic.ts';
import { PrinciplesError, parseStateJson, stateDamaged } from '../foundation/errors.ts';
import { ifPresent, listVisible } from '../foundation/scan.ts';
import { DRAFT_MESSAGES } from '../vocabulary/vocabulary.ts';
import { generateId, kindOfId, normalizeId, type RecordKind } from '../records/ids.ts';
import { now } from '../foundation/clock.ts';
import type { Paths } from '../store/config.ts';
import type { YamlMap } from '../foundation/yaml.ts';

export type DraftOp = 'create' | 'revise' | 'retire' | 'merge';

export interface DraftCommitted {
  id: string;
  version: number;
  at: string;
  message: string;
}

export interface DraftPending {
  id: string;
  at: string;
}

export interface Draft {
  token: string;
  op: DraftOp;
  kind: RecordKind;
  entity: YamlMap;
  target_id?: string;
  base_version?: number;
  change?: YamlMap;
  created_at: string;
  expires_at: string;
  session?: string;
  firm_reason?: string;
  repoints?: string[];
  committed?: DraftCommitted;
  pending?: DraftPending;
}

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

const DRAFT_OPS: readonly string[] = ['create', 'revise', 'retire', 'merge'];
const DRAFT_KINDS: readonly string[] = ['principle', 'term', 'relation', 'case'];
const DRAFT_TOKEN_RE = /^D-[0-9A-HJKMNP-TV-Z]{7}$/;

function isObject(v: unknown): v is YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function draftProblem(stem: string, raw: unknown): string | null {
  if (!isObject(raw)) return DRAFT_MESSAGES.problems.notObject;
  if (raw.token !== stem) return DRAFT_MESSAGES.problems.tokenName;
  if (typeof raw.token !== 'string' || !DRAFT_TOKEN_RE.test(raw.token)) return DRAFT_MESSAGES.problems.tokenFormat;
  if (typeof raw.op !== 'string' || !DRAFT_OPS.includes(raw.op)) return DRAFT_MESSAGES.problems.op;
  if (typeof raw.kind !== 'string' || !DRAFT_KINDS.includes(raw.kind)) return DRAFT_MESSAGES.problems.kind;
  if (!isObject(raw.entity)) return DRAFT_MESSAGES.problems.entity;
  if (typeof raw.created_at !== 'string' || typeof raw.expires_at !== 'string') return DRAFT_MESSAGES.problems.times;
  if (raw.committed !== undefined && (!isObject(raw.committed) || typeof raw.committed.id !== 'string')) return DRAFT_MESSAGES.problems.committed;
  if (raw.pending !== undefined && (!isObject(raw.pending) || typeof raw.pending.id !== 'string' || typeof raw.pending.at !== 'string')) {
    return DRAFT_MESSAGES.problems.pending;
  }
  if (raw.op !== 'create' && (typeof raw.target_id !== 'string' || typeof raw.base_version !== 'number')) return DRAFT_MESSAGES.problems.target;
  if (raw.op === 'merge' && (!Array.isArray(raw.repoints) || !raw.repoints.every((r) => typeof r === 'string'))) return DRAFT_MESSAGES.problems.repoints;
  return null;
}

function draftFrom(path: string, stem: string, text: string): Draft {
  const raw: unknown = parseStateJson(path, text);
  const problem = draftProblem(stem, raw);
  if (problem !== null) throw stateDamaged(path, problem);
  return raw as Draft;
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function pathOf(paths: Paths, token: string): string {
  return join(paths.draftsDir, `${token}.json`);
}

function normalizeToken(input: string): string {
  const id = normalizeId(input);
  if (id === null || kindOfId(id) !== 'draft') {
    throw new PrinciplesError('E_NOT_FOUND', `"${input}" is not a draft token`, { hint: 'Draft tokens look like D-XXXXXXX' });
  }
  return id;
}

export function isExpired(d: Draft, at: string = now()): boolean {
  return d.committed === undefined && d.pending === undefined && d.expires_at <= at;
}

function readRaw(paths: Paths, token: string): Draft | null {
  const p = pathOf(paths, token);
  if (!existsSync(p)) return null;
  return draftFrom(p, token, readFileSync(p, 'utf8'));
}

function save(paths: Paths, d: Draft): void {
  writeFileAtomic(pathOf(paths, d.token), `${JSON.stringify(d, null, 2)}\n`);
}

export type NewDraft = Omit<Draft, 'token' | 'created_at' | 'expires_at'>;

export function createDraft(paths: Paths, input: NewDraft): Draft {
  let token = generateId('draft');
  while (existsSync(pathOf(paths, token))) token = generateId('draft');
  const created = now();
  const draft: Draft = { token, ...input, created_at: created, expires_at: iso(Date.parse(created) + DRAFT_TTL_MS) };
  save(paths, draft);
  return draft;
}

export function loadDraft(paths: Paths, tokenInput: string): Draft {
  const token = normalizeToken(tokenInput);
  const d = readRaw(paths, token);
  if (d === null) {
    throw new PrinciplesError('E_NOT_FOUND', `no draft ${token}`, { hint: 'The draft was never saved or was discarded; rebuild it' });
  }
  if (isExpired(d)) {
    throw new PrinciplesError('E_NOT_FOUND', `draft ${token} expired at ${d.expires_at}`, {
      hint: 'Drafts last 24 hours; rebuild the draft with the same draft command',
    });
  }
  return d;
}

export function markPending(paths: Paths, d: Draft, pending: DraftPending): Draft {
  const updated: Draft = { ...d, pending };
  save(paths, updated);
  return updated;
}

export function clearPending(paths: Paths, d: Draft): Draft {
  const updated: Draft = { ...d };
  delete updated.pending;
  save(paths, updated);
  return updated;
}

export function markCommitted(paths: Paths, d: Draft, committed: DraftCommitted): Draft {
  const updated: Draft = { ...d, committed };
  delete updated.pending;
  save(paths, updated);
  return updated;
}

export function discardDraft(paths: Paths, tokenInput: string, opts: { abandon: boolean }): Draft {
  const token = normalizeToken(tokenInput);
  const d = readRaw(paths, token);
  if (d === null) throw new PrinciplesError('E_NOT_FOUND', `no draft ${token}`);
  if (d.pending !== undefined && d.committed === undefined && !opts.abandon) {
    throw new PrinciplesError('E_VERSION_CONFLICT', `Draft ${token} has an unfinished commit`, {
      hint: `Retry it: principles commit ${token} --approved. To give it up, run: principles draft discard ${token} --abandon (records it already moved stay moved)`,
    });
  }
  unlinkSync(pathOf(paths, token));
  return d;
}

export function listDrafts(paths: Paths): Draft[] {
  const out: Draft[] = [];
  for (const name of listVisible(paths.draftsDir)) {
    const p = join(paths.draftsDir, name);
    if (!/^D-[0-9A-Z]{7}\.json$/.test(name)) throw stateDamaged(p, 'drafts are named D-XXXXXXX.json, and this file is not one');
    const text = ifPresent(() => readFileSync(p, 'utf8'));
    if (text === null) continue;
    out.push(draftFrom(p, name.slice(0, -'.json'.length), text));
  }
  return out;
}

export function openDrafts(paths: Paths): Draft[] {
  return listDrafts(paths).filter((d) => d.committed === undefined && !isExpired(d));
}

export function recentlyCommitted(paths: Paths, at: string = now()): Draft[] {
  const cutoff = iso(Date.parse(at) - DRAFT_TTL_MS);
  return listDrafts(paths).filter((d) => d.committed !== undefined && d.committed.at >= cutoff);
}

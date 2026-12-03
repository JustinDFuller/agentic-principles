import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { PrinciplesError } from '../foundation/errors.ts';
import { generateId, kindOfId, normalizeId, type RecordKind } from '../records/ids.ts';
import { now } from '../foundation/clock.ts';
import type { Paths } from '../store/config.ts';
import type { YamlMap } from '../foundation/yaml.ts';

// Drafts are internal bookkeeping: one JSON file per token in the state dir.
// Every store change is draft then commit, so the user sees exact wording
// before anything is written.

export type DraftOp = 'create' | 'revise' | 'retire' | 'merge';

export interface DraftCommitted {
  id: string;
  version: number;
  at: string;
  message: string;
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
  committed?: DraftCommitted;
}

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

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
  return d.committed === undefined && d.expires_at <= at;
}

function readRaw(paths: Paths, token: string): Draft | null {
  const p = pathOf(paths, token);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8')) as Draft;
}

function save(paths: Paths, d: Draft): void {
  mkdirSync(paths.draftsDir, { recursive: true });
  const p = pathOf(paths, d.token);
  const tmp = `${p}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, `${JSON.stringify(d, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, p);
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

export function markCommitted(paths: Paths, d: Draft, committed: DraftCommitted): Draft {
  const updated: Draft = { ...d, committed };
  save(paths, updated);
  return updated;
}

export function discardDraft(paths: Paths, tokenInput: string): Draft {
  const token = normalizeToken(tokenInput);
  const d = readRaw(paths, token);
  if (d === null) throw new PrinciplesError('E_NOT_FOUND', `no draft ${token}`);
  unlinkSync(pathOf(paths, token));
  return d;
}

export function listDrafts(paths: Paths): Draft[] {
  if (!existsSync(paths.draftsDir)) return [];
  const out: Draft[] = [];
  for (const name of readdirSync(paths.draftsDir).sort()) {
    if (!/^D-[0-9A-Z]{7}\.json$/.test(name)) continue;
    try {
      out.push(JSON.parse(readFileSync(join(paths.draftsDir, name), 'utf8')) as Draft);
    } catch {
      // a half-written or hand-damaged draft is bookkeeping noise; skip it
    }
  }
  return out;
}

// Open means not committed and not expired.
export function openDrafts(paths: Paths): Draft[] {
  return listDrafts(paths).filter((d) => d.committed === undefined && !isExpired(d));
}

export function recentlyCommitted(paths: Paths, at: string = now()): Draft[] {
  const cutoff = iso(Date.parse(at) - DRAFT_TTL_MS);
  return listDrafts(paths).filter((d) => d.committed !== undefined && d.committed.at >= cutoff);
}

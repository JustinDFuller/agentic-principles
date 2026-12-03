import type { LedgerEvent } from '../store/backends/backend.ts';
import { getSetting } from '../settings/settings.ts';
import type { Config } from '../store/config.ts';
import type { YamlMap } from '../foundation/yaml.ts';

// Maturity is computed from the ledger, never stored as a counter. Only
// confirmed uses at the principle's current meaning count, so a semantic
// revision starts the evidence again.

export interface Thresholds {
  tested: { confirmed_uses: number };
  stable: { confirmed_uses: number; sessions: number };
}

export interface MaturityEvidence {
  confirmed: number;
  sessions: number;
  corrections: number;
  eligible_for: 'tested' | 'stable' | null;
}

export const NEXT_LEVEL: Record<string, 'tested' | 'stable' | undefined> = { workshop: 'tested', tested: 'stable', stable: undefined };

export function thresholdsFrom(config: Pick<Config, 'profile' | 'settings'>): Thresholds {
  return {
    tested: { confirmed_uses: Number(getSetting(config, 'maturity.thresholds.tested.confirmed_uses')) },
    stable: {
      confirmed_uses: Number(getSetting(config, 'maturity.thresholds.stable.confirmed_uses')),
      sessions: Number(getSetting(config, 'maturity.thresholds.stable.sessions')),
    },
  };
}

export function maturityEvidence(principle: YamlMap, ledger: readonly LedgerEvent[], thresholds: Thresholds): MaturityEvidence {
  const id = principle.id;
  const mv = principle.meaning_version;
  let confirmed = 0;
  let corrections = 0;
  const sessions = new Set<string>();
  for (const e of ledger) {
    if (e.id !== id || e.mv !== mv) continue;
    if (e.outcome === 'confirmed') {
      confirmed++;
      if (e.session !== undefined) sessions.add(e.session);
    } else if (e.outcome === 'corrected') corrections++;
  }
  let eligible: MaturityEvidence['eligible_for'] = null;
  if (principle.maturity_pin === undefined || principle.maturity_pin === null) {
    if (corrections === 0) {
      if (principle.maturity === 'workshop' && confirmed >= thresholds.tested.confirmed_uses) eligible = 'tested';
      else if (principle.maturity === 'tested' && confirmed >= thresholds.stable.confirmed_uses && sessions.size >= thresholds.stable.sessions) eligible = 'stable';
    }
  }
  return { confirmed, sessions: sessions.size, corrections, eligible_for: eligible };
}

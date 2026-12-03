import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LedgerEvent } from '../../src/store/backends/backend.ts';
import { maturityEvidence, thresholdsFrom } from '../../src/checkpoints/maturity.ts';
import { principle, testConfig } from '../helpers.ts';

const T = thresholdsFrom(testConfig());
const ev = (n: number, over: Partial<LedgerEvent> = {}): LedgerEvent[] =>
  Array.from({ length: n }, (_, i) => ({ at: '2026-11-29T12:00:00Z', session: `S-000000${i}`, id: 'P-0000001', mv: 1, outcome: 'confirmed' as const, ...over }));

describe('maturity evidence', () => {
  it('thresholds come from settings', () => {
    assert.deepEqual(T, { tested: { confirmed_uses: 3 }, stable: { confirmed_uses: 10, sessions: 3 } });
  });

  it('workshop becomes eligible for tested at the threshold', () => {
    assert.equal(maturityEvidence(principle(), ev(2), T).eligible_for, null);
    assert.deepEqual(maturityEvidence(principle(), ev(3), T), { confirmed: 3, sessions: 3, corrections: 0, eligible_for: 'tested' });
  });

  it('tested needs enough uses and enough distinct sessions for stable', () => {
    const p = principle({ maturity: 'tested' });
    assert.equal(maturityEvidence(p, ev(10), T).eligible_for, 'stable');
    const oneSession = ev(10).map((e) => ({ ...e, session: 'S-0000000' }));
    assert.deepEqual(maturityEvidence(p, oneSession, T), { confirmed: 10, sessions: 1, corrections: 0, eligible_for: null });
    assert.equal(maturityEvidence(p, ev(9), T).eligible_for, null);
  });

  it('stable has nowhere further to go', () => {
    assert.equal(maturityEvidence(principle({ maturity: 'stable' }), ev(30), T).eligible_for, null);
  });

  it('a correction at the current meaning blocks eligibility', () => {
    const events = [...ev(5), { at: '2026-11-29T12:00:00Z', session: 'S-0000009', id: 'P-0000001', mv: 1, outcome: 'corrected' as const }];
    const r = maturityEvidence(principle(), events, T);
    assert.equal(r.corrections, 1);
    assert.equal(r.eligible_for, null);
  });

  it('events at an older meaning version, other principles, and unchallenged uses do not count', () => {
    const p = principle({ meaning_version: 2 });
    const events = [...ev(5, { mv: 1 }), ...ev(5, { id: 'P-0000002' }), ...ev(5, { mv: 2, outcome: 'unchallenged' })];
    assert.deepEqual(maturityEvidence(p, events, T), { confirmed: 0, sessions: 0, corrections: 0, eligible_for: null });
    // an old correction doesn't block the new meaning either
    const old = [...ev(3, { mv: 2 }), { at: '2026-11-29T12:00:00Z', session: 'S-0000009', id: 'P-0000001', mv: 1, outcome: 'corrected' as const }];
    assert.equal(maturityEvidence(p, old, T).eligible_for, 'tested');
  });

  it('a maturity pin blocks every proposal', () => {
    const pinned = principle({ maturity_pin: { level: 'workshop', at: '2026-11-29T12:00:00Z' } });
    assert.equal(maturityEvidence(pinned, ev(20), T).eligible_for, null);
    const pinnedTested = principle({ maturity: 'tested', maturity_pin: { level: 'tested', at: '2026-11-29T12:00:00Z' } });
    assert.equal(maturityEvidence(pinnedTested, ev(20), T).eligible_for, null);
  });
});

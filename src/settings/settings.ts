import { PrinciplesError } from '../foundation/errors.ts';
import { isId } from '../records/ids.ts';
import type { Config } from '../store/config.ts';
import type { YamlMap } from '../foundation/yaml.ts';

// Autonomy settings (plan section 7). A profile supplies defaults; config.yaml
// overrides single keys, each optionally carrying the principle it rests on.

type Def = { kind: 'enum'; values: readonly string[] } | { kind: 'int'; min: number } | { kind: 'number'; min: number };
export type SettingValue = string | number;

export const SETTING_DEFS: Record<string, Def> = {
  'ask.policy': { kind: 'enum', values: ['immediate', 'reversibility', 'batch'] },
  'ask.headless': { kind: 'enum', values: ['halt', 'assume_and_flag', 'apply_only'] },
  'confirm.mode': { kind: 'enum', values: ['single_step', 'two_step'] },
  'recommend.mode': { kind: 'enum', values: ['cited_only', 'labeled', 'free'] },
  'checkpoint.review': { kind: 'enum', values: ['by_maturity', 'all', 'session_end'] },
  'checkpoint.unreviewed_at_session_end': { kind: 'enum', values: ['hold', 'commit', 'discard'] },
  'maturity.promotion': { kind: 'enum', values: ['propose', 'auto'] },
  'maturity.thresholds.tested.confirmed_uses': { kind: 'int', min: 1 },
  'maturity.thresholds.stable.confirmed_uses': { kind: 'int', min: 1 },
  'maturity.thresholds.stable.sessions': { kind: 'int', min: 1 },
  'strength.firming': { kind: 'enum', values: ['at_stable', 'at_tested', 'never_offer'] },
  'inject.session_start_max_chars': { kind: 'int', min: 1 },
  'inject.index_max_chars': { kind: 'int', min: 1 },
  'inject.prompt_max_chars': { kind: 'int', min: 1 },
  'inject.prompt_top_k': { kind: 'int', min: 1 },
  'inject.prompt_min_score': { kind: 'number', min: 0 },
};

export const PROFILES: Record<string, Record<string, SettingValue>> = {
  'hands-on': {
    'ask.policy': 'immediate',
    'ask.headless': 'halt',
    'confirm.mode': 'single_step',
    'recommend.mode': 'cited_only',
    'checkpoint.review': 'by_maturity',
    'checkpoint.unreviewed_at_session_end': 'hold',
    'maturity.promotion': 'propose',
    'maturity.thresholds.tested.confirmed_uses': 3,
    'maturity.thresholds.stable.confirmed_uses': 10,
    'maturity.thresholds.stable.sessions': 3,
    'strength.firming': 'at_stable',
    'inject.session_start_max_chars': 8000,
    'inject.index_max_chars': 5500,
    'inject.prompt_max_chars': 4000,
    'inject.prompt_top_k': 3,
    // Model default: the lowest retrieval score that injects a principle. To be confirmed with the user at onboarding.
    'inject.prompt_min_score': 2.5,
  },
};

export interface EffectiveSetting {
  value: SettingValue;
  from: 'profile' | 'config';
  basis?: string;
}

export function validateSettingKey(key: string): Def {
  const def = SETTING_DEFS[key];
  if (def === undefined) {
    throw new PrinciplesError('E_INVALID', `unknown setting "${key}"`, {
      field: key,
      hint: `Known settings: ${Object.keys(SETTING_DEFS).join(', ')}`,
    });
  }
  return def;
}

// Accepts a CLI string or a YAML value and returns the typed value.
export function validateSettingValue(key: string, raw: unknown): SettingValue {
  const def = validateSettingKey(key);
  if (def.kind === 'enum') {
    if (typeof raw !== 'string' || !def.values.includes(raw)) {
      throw new PrinciplesError('E_INVALID', `"${String(raw)}" is not a valid value for ${key}`, {
        field: key,
        hint: `Allowed values: ${def.values.join(', ')}`,
      });
    }
    return raw;
  }
  const decimal = def.kind === 'number';
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && (decimal ? /^\d+(\.\d+)?$/ : /^\d+$/).test(raw) ? Number(raw) : NaN;
  if (!(decimal ? Number.isFinite(n) : Number.isInteger(n)) || n < def.min) {
    throw new PrinciplesError('E_INVALID', `"${String(raw)}" is not a valid value for ${key}`, {
      field: key,
      hint: `Use ${decimal ? 'a number' : 'a whole number'} of at least ${def.min}`,
    });
  }
  return n;
}

export function profileDefaults(name: string): Record<string, SettingValue> {
  const p = PROFILES[name];
  if (p === undefined) {
    throw new PrinciplesError('E_INVALID', `unknown profile "${name}"`, {
      field: 'profile',
      hint: `Known profiles: ${Object.keys(PROFILES).join(', ')}`,
    });
  }
  return p;
}

export function effectiveSettings(config: Pick<Config, 'profile' | 'settings'>): Record<string, EffectiveSetting> {
  const defaults = profileDefaults(config.profile);
  const out: Record<string, EffectiveSetting> = {};
  for (const [key, value] of Object.entries(defaults)) out[key] = { value, from: 'profile' };
  for (const [key, override] of Object.entries(config.settings)) {
    validateSettingKey(key);
    const isMap = typeof override === 'object' && override !== null && !Array.isArray(override);
    const rawValue = isMap ? (override as YamlMap).value : override;
    const basis = isMap ? (override as YamlMap).basis : undefined;
    const value = validateSettingValue(key, rawValue);
    if (basis !== undefined && !isId(basis, 'principle')) {
      throw new PrinciplesError('E_INVALID', `basis for ${key} must be a principle id`, { field: key });
    }
    out[key] = { value, from: 'config', ...(typeof basis === 'string' ? { basis } : {}) };
  }
  return out;
}

export function getSetting(config: Pick<Config, 'profile' | 'settings'>, key: string): SettingValue {
  return effectiveSettings(config)[key]!.value;
}

// Returns a copy of the config with the override applied.
export function withSetting<T extends Pick<Config, 'settings'>>(config: T, key: string, rawValue: string, basis?: string): T {
  const value = validateSettingValue(key, rawValue);
  if (basis !== undefined && !isId(basis, 'principle')) {
    throw new PrinciplesError('E_INVALID', '--basis must be a principle id like P-XXXXXXX', { field: 'basis' });
  }
  const settings: YamlMap = { ...config.settings, [key]: basis === undefined ? value : { value, basis } };
  return { ...config, settings };
}

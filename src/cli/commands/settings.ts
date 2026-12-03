import { PrinciplesError } from '../../foundation/errors.ts';
import { effectiveSettings, validateSettingKey, withSetting } from '../../settings/settings.ts';
import { writeConfig } from '../../store/config.ts';
import { openStore, parseCmd, str } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export function settingsShow(args: string[]): CommandResult {
  parseCmd(args, {}, 'settings show');
  const { config } = openStore();
  return { data: { profile: config.profile, settings: effectiveSettings(config) } };
}

export function settingsSet(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, { basis: { type: 'string' } }, 'settings set <key> <value> [--basis P-XXXXXXX]', { min: 2, max: 2 });
  const [key, value] = positionals as [string, string];
  validateSettingKey(key);
  const { paths, config } = openStore();
  const basis = str(values, 'basis');
  const updated = withSetting(config, key, value, basis);
  const previous = effectiveSettings(config)[key]!;
  writeConfig(updated, paths);
  const now = effectiveSettings(updated)[key];
  if (now === undefined) throw new PrinciplesError('E_INTERNAL', 'setting was not applied');
  return {
    data: { key, setting: now, previous },
    next: ['Only run settings set after the user chose this value'],
  };
}

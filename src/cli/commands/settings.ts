import { PrinciplesError } from '../../foundation/errors.ts';
import { effectiveSettings, validateSettingKey, withSetting } from '../../settings/settings.ts';
import { loadConfig, writeConfig } from '../../store/config.ts';
import { withConfigLock } from '../../store/lock.ts';
import { openStore, parseCmd, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export const settingsShowSpec: CommandSpec = {
  usage: 'settings show',
  options: {},
};

export function settingsShow(args: string[]): CommandResult {
  parseCmd(args, settingsShowSpec);
  const { config } = openStore();
  return { data: { profile: config.profile, settings: effectiveSettings(config) } };
}

export const settingsSetSpec: CommandSpec = {
  usage: 'settings set <key> <value> [--basis P-XXXXXXX]',
  options: { basis: { type: 'string' } },
};

export function settingsSet(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, settingsSetSpec, { min: 2, max: 2 });
  const [key, value] = positionals as [string, string];
  validateSettingKey(key);
  const { paths } = openStore();
  const basis = str(values, 'basis');
  const result = withConfigLock(paths, () => {
    const config = loadConfig(paths);
    const updated = withSetting(config, key, value, basis);
    const previous = effectiveSettings(config)[key]!;
    writeConfig(updated, paths);
    const now = effectiveSettings(updated)[key];
    if (now === undefined) throw new PrinciplesError('E_INTERNAL', 'setting was not applied');
    return { key, setting: now, previous };
  });
  return {
    data: { ...result },
    next: ['Only run settings set after the user chose this value'],
  };
}

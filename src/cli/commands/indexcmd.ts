import { openStore, parseCmd, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export const indexRebuildSpec: CommandSpec = {
  usage: 'index rebuild',
  options: {},
};

export function indexRebuild(args: string[]): CommandResult {
  parseCmd(args, indexRebuildSpec);
  const { registry } = openStore();
  const rebuilt = registry.rebuildIndexes();
  return {
    data: { rebuilt, records: rebuilt.reduce((n, r) => n + r.records, 0) },
    warnings: rebuilt.length === 0 ? ['No index source is configured; add one to config.yaml'] : [],
  };
}

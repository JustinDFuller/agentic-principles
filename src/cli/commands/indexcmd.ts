import { openStore, parseCmd } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export function indexRebuild(args: string[]): CommandResult {
  parseCmd(args, {}, 'index rebuild');
  const { registry } = openStore();
  const rebuilt = registry.rebuildIndexes();
  return {
    data: { rebuilt, records: rebuilt.reduce((n, r) => n + r.records, 0) },
    warnings: rebuilt.length === 0 ? ['No index source is configured; add one to config.yaml'] : [],
  };
}

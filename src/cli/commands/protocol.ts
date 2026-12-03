import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, openRegistry, resolvePaths } from '../../store/config.ts';
import { assertStoreInvariants } from '../../store/invariants.ts';
import { renderProtocolCard } from '../../vocabulary/protocol-card.ts';
import { getSetting } from '../../settings/settings.ts';
import { existsSync } from 'node:fs';
import { parseCmd, sessionFlag, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { renderIndex } from './read.ts';

export const protocolSpec: CommandSpec = {
  usage: 'protocol [--session S-…]',
  options: { session: { type: 'string' } },
};

export function protocol(args: string[]): CommandResult {
  const { values } = parseCmd(args, protocolSpec);
  const session = sessionFlag(str(values, 'session')) ?? 'S-0000000';
  const root = join(import.meta.dirname, '..', '..', '..');
  const parts = [readFileSync(join(root, 'PROTOCOL.md'), 'utf8').trimEnd(), renderProtocolCard({ cli: 'principles', session, protocolPath: 'PROTOCOL.md' })];
  const paths = resolvePaths();
  if (existsSync(paths.configPath)) {
    const config = loadConfig(paths);
    const registry = openRegistry(config);
    assertStoreInvariants(registry);
    const active = registry.list('principle').filter((r) => r.entity.status === 'active').map((r) => r.entity);
    if (active.length > 0) parts.push(renderIndex(active, Number(getSetting(config, 'inject.index_max_chars'))).text);
  }
  return { data: { text: parts.join('\n\n') } };
}

import { parseCmd, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export const helpSpec: CommandSpec = {
  usage: 'help [--json]',
  options: { json: { type: 'boolean' } },
};

export interface CommandListing {
  path: string;
  usage: string;
  flags: string[];
}

export function help(args: string[], listing: CommandListing[]): CommandResult {
  parseCmd(args, helpSpec);
  return {
    data: {
      commands: listing,
      text: listing.map((c) => `principles ${c.usage}`).join('\n'),
    },
  };
}

import { openProblems } from '../../problems/problems.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { isId, normalizeId } from '../../records/ids.ts';
import { renderProblems } from '../../vocabulary/vocabulary.ts';
import { openStore, parseCmd, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export const problemsSpec: CommandSpec = {
  usage: 'problems [--id P-…]',
  options: { id: { type: 'string' } },
};

export function problems(args: string[]): CommandResult {
  const { values } = parseCmd(args, problemsSpec);
  const raw = str(values, 'id');
  const only = raw === undefined ? undefined : normalizeId(raw);
  if (raw !== undefined && (only === null || !isId(only, 'principle'))) {
    throw new PrinciplesError('E_USAGE', `--id must look like P-XXXXXXX, got "${raw}"`);
  }
  const { registry } = openStore();
  const groups = openProblems(registry, only ?? undefined);
  return { data: { groups, text: renderProblems(groups) } };
}

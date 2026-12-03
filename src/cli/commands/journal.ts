import { citedPrincipleIds } from '../../vocabulary/vocabulary.ts';
import { recordApplied } from '../../checkpoints/journal.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { normalizeId } from '../../records/ids.ts';
import { openStore, parseCmd, readStdin, requireSession, str } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

export function journalRecord(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, { session: { type: 'string' }, where: { type: 'string' } }, 'journal record --session S-… [--where "<note>"] [<id> ...]', {
    min: 0,
    max: 50,
  });
  const tag = requireSession(str(values, 'session'));
  let ids = positionals.map((p) => {
    const id = normalizeId(p);
    if (id === null) throw new PrinciplesError('E_USAGE', `"${p}" is not an id like P-XXXXXXX`);
    return id;
  });
  if (ids.length === 0) ids = citedPrincipleIds(readStdin());
  const { paths, config, registry } = openStore();
  const r = recordApplied(registry, config, paths, tag, ids, str(values, 'where'));
  return { data: { recorded: r.recorded, skipped: r.skipped, auto_logged: r.auto_logged }, warnings: r.warnings };
}

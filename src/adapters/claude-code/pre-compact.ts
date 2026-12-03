import { openDrafts } from '../../drafts/drafts.ts';
import { readJournal } from '../../checkpoints/journal.ts';
import { renderPreCompactInstructions } from '../../vocabulary/protocol-card.ts';
import { loadSession } from '../../sessions/sessions.ts';
import { isInitialized, type HookCtx } from './common.ts';

export function preCompact({ paths, tag }: HookCtx): string | undefined {
  if (!isInitialized(paths)) return undefined;
  const cited = [...new Set(readJournal(paths, tag).map((e) => e.id))].slice(0, 15);
  const drafts = openDrafts(paths).filter((d) => d.session === tag).map((d) => d.token).slice(0, 8);
  const conflicts = (loadSession(paths, tag)?.conflicts ?? []).slice(0, 5).map((c): [string, string] => [c.a, c.b]);
  return renderPreCompactInstructions(tag, cited, drafts, conflicts);
}

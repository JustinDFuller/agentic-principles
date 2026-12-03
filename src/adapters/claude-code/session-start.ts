import { openDrafts } from '../../drafts/drafts.ts';
import { pendingEntries } from '../../checkpoints/journal.ts';
import { renderNotSetUpNotice, renderPendingNotice, renderProtocolCard, renderUnattendedNotice } from '../../vocabulary/protocol-card.ts';
import { attendedFromEnv, startSession, type SessionSource } from '../../sessions/sessions.ts';
import { getSetting } from '../../settings/settings.ts';
import { MESSAGES } from '../../vocabulary/vocabulary.ts';
import { renderIndex } from '../../cli/commands/read.ts';
import { cliPath, hookJson, isInitialized, openStoreFor, protocolPath, type HookCtx } from './common.ts';

const SOURCES: readonly string[] = ['startup', 'resume', 'clear', 'compact'];

export function sessionStart({ input, paths, tag }: HookCtx): string | undefined {
  const source = (SOURCES.includes(String(input.source)) ? input.source : 'startup') as SessionSource;
  const attended = attendedFromEnv(process.env);
  startSession(paths, tag, source, attended);

  // Not set up: say so once per fresh start, and create nothing under home.
  if (!isInitialized(paths)) {
    if (source !== 'startup') return undefined;
    return hookJson({ systemMessage: MESSAGES.notSetUp, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: renderNotSetUpNotice() } });
  }

  const { config, registry } = openStoreFor(paths);
  const max = Number(getSetting(config, 'inject.session_start_max_chars'));
  const card = renderProtocolCard({ cli: cliPath(), session: tag, protocolPath: protocolPath(), newSkill: 'principles:new', legend: '/principles:legend' });

  const held = pendingEntries(paths).filter((e) => e.session !== tag).length;
  const drafts = openDrafts(paths).length;
  const pending = held + drafts > 0 ? renderPendingNotice(held, drafts) : '';

  const notice = attended ? '' : renderUnattendedNotice();
  const join = (index: string): string => [card, notice, index, pending].filter((p) => p !== '').join('\n\n');
  const active = registry.list('principle').filter((r) => r.valid && r.entity.status === 'active').map((r) => r.entity);
  let index = '';
  if (active.length > 0) {
    const budget = Math.min(Number(getSetting(config, 'inject.index_max_chars')), max - card.length - notice.length - pending.length - 200);
    index = renderIndex(active, Math.max(0, budget)).text;
  }
  let text = join(index);
  if (text.length > max) text = join(''); // the card is never truncated; the index goes first
  if (text.length > max) throw new Error(`session start context is ${text.length} chars, over the ${max} limit`);
  return hookJson({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
}

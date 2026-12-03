import { openDrafts } from '../../drafts/drafts.ts';
import { readJournal, recordApplied } from '../../checkpoints/journal.ts';
import { buildCheckpoint } from '../../checkpoints/checkpoint.ts';
import { renderStopCheckpointFallbackReason, renderStopCheckpointReason, renderStopConflictReason, renderStopDraftReason } from '../../vocabulary/protocol-card.ts';
import { ensureSession } from '../../sessions/sessions.ts';
import { MARKERS, citedPrincipleIds } from '../../vocabulary/vocabulary.ts';
import { cliPath, hookJson, isInitialized, openStoreFor, type HookCtx } from './common.ts';

export function stop({ input, paths, tag }: HookCtx): string | undefined {
  if (!isInitialized(paths)) return undefined;
  const message = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : '';
  const { config, registry } = openStoreFor(paths);
  const cited = citedPrincipleIds(message);
  if (cited.length > 0) recordApplied(registry, config, paths, tag, cited);
  if (input.stop_hook_active === true) return undefined; // block at most once
  const session = ensureSession(paths, tag);
  const since = session.turn_started_at;
  const block = (reason: string): string => hookJson({ decision: 'block', reason });

  const undisplayed = openDrafts(paths).filter((d) => d.session === tag && d.created_at >= since && !message.includes(d.token));
  if (undisplayed.length > 0) return block(renderStopDraftReason(undisplayed.map((d) => d.token), cliPath()));

  const conflict = (session.conflicts ?? []).find(
    (c) => c.at >= since && !message.includes(MARKERS.conflict(c.a, c.b)) && !message.includes(MARKERS.conflict(c.b, c.a)),
  );
  if (conflict !== undefined) return block(renderStopConflictReason(conflict.a, conflict.b));

  const due = readJournal(paths, tag).filter((e) => e.review === 'needed' && e.status === 'unreviewed' && e.at >= since);
  const acted = session.last_checkpoint_action_at;
  if (due.length > 0 && !message.includes(MARKERS.checkpoint) && (acted === undefined || acted < since)) {
    const ids = [...new Set(due.map((e) => e.id))];
    try {
      // Same text and options as `checkpoint show`, but never marked shown: the hook cannot know the model will show it.
      const cp = buildCheckpoint({ paths, config, registry }, tag, { markShown: false });
      return block(renderStopCheckpointReason(ids, cliPath(), tag, cp.text, [...cp.options]));
    } catch {
      return block(renderStopCheckpointFallbackReason(ids, cliPath(), tag));
    }
  }
  return undefined;
}

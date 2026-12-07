import { openStore } from '../../cli/common.ts';
import { openDrafts } from '../../drafts/drafts.ts';
import { partitionActive, readJournal, recordApplied } from '../../checkpoints/journal.ts';
import { buildCheckpoint } from '../../checkpoints/checkpoint.ts';
import { renderStopCheckpointReason, renderStopConflictReason, renderStopDraftReason } from '../../vocabulary/protocol-card.ts';
import { ensureSession } from '../../sessions/sessions.ts';
import { CHECKPOINT_MESSAGES, MARKERS, MESSAGES, citationEffects, citationPassages, citedPrincipleIds } from '../../vocabulary/vocabulary.ts';
import { cliPath, hookJson, isInitialized, type HookCtx } from './common.ts';
import { PrinciplesError } from '../../foundation/errors.ts';

export function stop({ input, paths, tag }: HookCtx): string | undefined {
  if (typeof input.last_assistant_message !== 'string') throw new PrinciplesError('E_USAGE', 'hook input has no last_assistant_message string');
  if (!isInitialized(paths)) return undefined;
  const message = input.last_assistant_message;
  const { config, registry } = openStore(paths);
  const session = ensureSession(paths, tag);
  const { active, inactive } = partitionActive(registry, citedPrincipleIds(message));
  if (active.length > 0) {
    recordApplied(registry, config, paths, tag, active, undefined, session.injected_meaning, {
      request: session.turn_request,
      automated: session.turn_automated === true,
      passages: citationPassages(message),
      effects: citationEffects(message),
    });
  }
  const notice = inactive.length > 0 ? hookJson({ systemMessage: MESSAGES.notRecorded(inactive) }) : undefined;
  if (input.stop_hook_active === true) return notice;
  const since = session.turn_started_at;
  const block = (reason: string): string => hookJson({ decision: 'block', reason });

  const undisplayed = openDrafts(paths).filter((d) => d.session === tag && d.created_at >= since && !message.includes(d.token));
  if (undisplayed.length > 0) return block(renderStopDraftReason(undisplayed.map((d) => d.token), cliPath()));

  const conflict = (session.conflicts ?? []).find(
    (c) => c.at >= since && !message.includes(MARKERS.conflict(c.a, c.b)) && !message.includes(MARKERS.conflict(c.b, c.a)),
  );
  if (conflict !== undefined) return block(renderStopConflictReason(conflict.a, conflict.b));

  const due = readJournal(paths, tag).filter((e) => e.review === 'needed' && e.status === 'unreviewed' && e.at >= since);
  if (due.length > 0) {
    const ids = [...new Set(due.map((e) => e.id))];
    const cp = buildCheckpoint({ paths, config, registry }, tag, { markShown: false });
    const acted = session.last_checkpoint_action_id === cp.checkpoint_id;
    const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();
    const replyLines = message.split('\n').map((l) => l.trim());
    const replyFlat = collapse(message);
    const shown = replyLines.includes(CHECKPOINT_MESSAGES.idLine(cp.checkpoint_id)) && cp.entries.every((e) => replyFlat.includes(collapse(e.statement)));
    if (!acted && !shown) {
      return block(
        renderStopCheckpointReason({
          ids,
          cli: cliPath(),
          session: tag,
          checkpointId: cp.checkpoint_id,
          checkpointText: cp.text,
          options: [...cp.options],
          keys: cp.entries.map((e) => e.key),
        }),
      );
    }
  }
  return notice;
}

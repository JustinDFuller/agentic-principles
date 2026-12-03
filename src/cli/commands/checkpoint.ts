import { buildCheckpoint, commitCheckpoint, correctUse, endSession } from '../../checkpoints/checkpoint.ts';
import { openDrafts } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { pendingEntries } from '../../checkpoints/journal.ts';
import { markCheckpointAction } from '../../sessions/sessions.ts';
import { CHECKPOINT_MESSAGES } from '../../vocabulary/vocabulary.ts';
import { flag, idList, openStore, parseCmd, readStdin, requireSession, str } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { summaryOf } from '../common.ts';

export function checkpointShow(args: string[]): CommandResult {
  const { values } = parseCmd(args, { session: { type: 'string' } }, 'checkpoint show --session S-…');
  const tag = requireSession(str(values, 'session'));
  const data = buildCheckpoint(openStore(), tag);
  return {
    data: { ...data },
    next: data.due
      ? ['Paste data.text to the user, then ask with the options in data.options', 'On "Looks right — save" run: principles checkpoint commit --session ' + tag + ' --approved']
      : ['Nothing to review; do not mention the checkpoint'],
  };
}

export function checkpointCommit(args: string[]): CommandResult {
  const { values } = parseCmd(
    args,
    { session: { type: 'string' }, approved: { type: 'boolean' }, promote: { type: 'string' }, except: { type: 'string' } },
    'checkpoint commit --session S-… --approved [--promote P-…,P-…] [--except P-…,P-…]',
  );
  const tag = requireSession(str(values, 'session'));
  if (!flag(values, 'approved')) {
    throw new PrinciplesError('E_NEEDS_USER', 'confirming uses needs the user to approve the checkpoint', {
      hint: 'Show data.text from principles checkpoint show; commit only after the user chose "Looks right — save"',
    });
  }
  const store = openStore();
  const r = commitCheckpoint(store, tag, { promote: idList(str(values, 'promote'), '--promote'), except: idList(str(values, 'except'), '--except') });
  markCheckpointAction(store.paths, tag);
  return { data: { ...r }, next: ['Paste data.message to the user verbatim'] };
}

export function checkpointCorrect(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, { session: { type: 'string' } }, 'checkpoint correct <id> --session S-…', { min: 1, max: 1 });
  const tag = requireSession(str(values, 'session'));
  const note = readStdin().trim();
  const store = openStore();
  const r = correctUse(store, tag, positionals[0]!, note === '' ? undefined : note);
  markCheckpointAction(store.paths, tag);
  return { data: { id: r.id, reset: r.reset, version: r.version, message: r.message }, next: r.next };
}

export function checkpointDefer(args: string[]): CommandResult {
  const { values } = parseCmd(args, { session: { type: 'string' } }, 'checkpoint defer --session S-…');
  const tag = requireSession(str(values, 'session'));
  markCheckpointAction(openStore().paths, tag);
  return { data: { message: CHECKPOINT_MESSAGES.deferred } };
}

export function checkpointSessionEnd(args: string[]): CommandResult {
  const { values } = parseCmd(args, { session: { type: 'string' } }, 'checkpoint session-end --session S-…');
  const tag = requireSession(str(values, 'session'));
  return { data: { ...endSession(openStore(), tag) } };
}

export function pending(args: string[]): CommandResult {
  parseCmd(args, {}, 'pending');
  const { paths } = openStore();
  const held = pendingEntries(paths);
  const drafts = openDrafts(paths).map((d) => ({ token: d.token, kind: d.kind, op: d.op, summary: summaryOf(d.entity), expires_at: d.expires_at }));
  return {
    data: {
      due: held.length > 0,
      held_count: held.length,
      held_ids: [...new Set(held.map((e) => e.id))],
      open_drafts: drafts,
      text: held.length + drafts.length > 0 ? CHECKPOINT_MESSAGES.pending(held.length, drafts.length) : '',
    },
  };
}

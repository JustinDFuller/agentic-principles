import { assertCheckpoint, buildCheckpoint, checkpointArg, commitCheckpoint, correctUse, endSession } from '../../checkpoints/checkpoint.ts';
import { openDrafts } from '../../drafts/drafts.ts';
import { PrinciplesError } from '../../foundation/errors.ts';
import { pendingEntries } from '../../checkpoints/journal.ts';
import { withStateLock, withStoreLocks } from '../../store/lock.ts';
import { assertCanApprove, markCheckpointAction } from '../../sessions/sessions.ts';
import { CHECKPOINT_MESSAGES, CHECKPOINT_NEXT } from '../../vocabulary/vocabulary.ts';
import { flag, idList, openStore, parseCmd, readStdin, requireSession, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';
import { summaryOf } from '../common.ts';

export const checkpointShowSpec: CommandSpec = {
  usage: 'checkpoint show --session S-…',
  options: { session: { type: 'string' } },
};

export function checkpointShow(args: string[]): CommandResult {
  const { values } = parseCmd(args, checkpointShowSpec);
  const tag = requireSession(str(values, 'session'));
  const data = buildCheckpoint(openStore(), tag);
  return {
    data: { ...data },
    next: data.due ? [...CHECKPOINT_NEXT.show(tag, data.checkpoint_id)] : [...CHECKPOINT_NEXT.nothing],
  };
}

function listOf(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
}

export const checkpointCommitSpec: CommandSpec = {
  usage: 'checkpoint commit --session S-… --checkpoint <id> --approved [--promote P-…,P-…] [--except <S-…:P-…|P-…>,…]',
  options: { session: { type: 'string' }, checkpoint: { type: 'string' }, approved: { type: 'boolean' }, promote: { type: 'string' }, except: { type: 'string' } },
};

export function checkpointCommit(args: string[]): CommandResult {
  const { values } = parseCmd(args, checkpointCommitSpec);
  const tag = requireSession(str(values, 'session'));
  if (!flag(values, 'approved')) {
    throw new PrinciplesError('E_NEEDS_USER', 'confirming uses needs the user to approve the checkpoint', {
      hint: 'Show data.text from principles checkpoint show; commit only after the user chose "Looks right — save"',
    });
  }
  const checkpoint = checkpointArg(str(values, 'checkpoint'));
  const store = openStore();
  assertCanApprove(store.paths, tag);
  const r = withStoreLocks(store.registry.primaryRoots(), () =>
    withStateLock(store.paths, () => {
      store.registry.refresh();
      return commitCheckpoint(store, tag, {
        promote: idList(str(values, 'promote'), '--promote'),
        except: listOf(str(values, 'except')),
        checkpoint,
      });
    }),
  );
  markCheckpointAction(store.paths, tag, checkpoint);
  return { data: { ...r }, next: ['Paste data.message to the user verbatim'] };
}

export const checkpointCorrectSpec: CommandSpec = {
  usage: 'checkpoint correct <key> --session S-… --checkpoint <id> --approved',
  options: { session: { type: 'string' }, checkpoint: { type: 'string' }, approved: { type: 'boolean' } },
};

export function checkpointCorrect(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, checkpointCorrectSpec, { min: 1, max: 1 });
  const tag = requireSession(str(values, 'session'));
  if (!flag(values, 'approved')) {
    throw new PrinciplesError('E_NEEDS_USER', 'a correction needs the user to say this use was wrong', {
      hint: 'Ask the user which use was wrong; run checkpoint correct with --approved only after they told you',
    });
  }
  const note = readStdin().trim();
  const checkpoint = checkpointArg(str(values, 'checkpoint'));
  const store = openStore();
  assertCanApprove(store.paths, tag);
  const r = withStoreLocks(store.registry.primaryRoots(), () =>
    withStateLock(store.paths, () => {
      store.registry.refresh();
      return correctUse(store, tag, positionals[0]!, note === '' ? undefined : note, checkpoint);
    }),
  );
  markCheckpointAction(store.paths, tag, checkpoint);
  return { data: { id: r.id, reset: r.reset, version: r.version, message: r.message }, next: r.next };
}

export const checkpointDeferSpec: CommandSpec = {
  usage: 'checkpoint defer --session S-… --checkpoint <id>',
  options: { session: { type: 'string' }, checkpoint: { type: 'string' } },
};

export function checkpointDefer(args: string[]): CommandResult {
  const { values } = parseCmd(args, checkpointDeferSpec);
  const tag = requireSession(str(values, 'session'));
  const checkpoint = checkpointArg(str(values, 'checkpoint'));
  const { paths, config, registry } = openStore();
  assertCheckpoint({ paths, config, registry }, tag, checkpoint);
  markCheckpointAction(paths, tag, checkpoint);
  return { data: { message: CHECKPOINT_MESSAGES.deferred } };
}

export const checkpointSessionEndSpec: CommandSpec = {
  usage: 'checkpoint session-end --session S-…',
  options: { session: { type: 'string' } },
};

export function checkpointSessionEnd(args: string[]): CommandResult {
  const { values } = parseCmd(args, checkpointSessionEndSpec);
  const tag = requireSession(str(values, 'session'));
  return { data: { ...endSession(openStore(), tag) } };
}

export const pendingSpec: CommandSpec = {
  usage: 'pending',
  options: {},
};

export function pending(args: string[]): CommandResult {
  parseCmd(args, pendingSpec);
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

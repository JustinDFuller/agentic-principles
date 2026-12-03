import { PrinciplesError } from '../foundation/errors.ts';
import { errorEnvelope, okEnvelope, type CommandResult, type Envelope } from './envelope.ts';
import { caseDraft } from './commands/case.ts';
import { checkpointCommit, checkpointCorrect, checkpointDefer, checkpointSessionEnd, checkpointShow, pending } from './commands/checkpoint.ts';
import { doctor } from './commands/doctor.ts';
import { commit, draftDiscard, draftList, draftShow } from './commands/draft.ts';
import { principleDraft, principleMerge, principleRetire, principleRevise } from './commands/principle.ts';
import { indexRebuild } from './commands/indexcmd.ts';
import { journalRecord } from './commands/journal.ts';
import { legend, list, renderCmd, show } from './commands/read.ts';
import { relationDraft, relationRetire } from './commands/relation.ts';
import { gate, resolveCmd } from './commands/resolve.ts';
import { protocol } from './commands/protocol.ts';
import { relevant, search } from './commands/retrieve.ts';
import { settingsSet, settingsShow } from './commands/settings.ts';
import { init, status } from './commands/setup.ts';
import { termDraft, termRevise } from './commands/term.ts';

type Handler = (args: string[]) => CommandResult | Promise<CommandResult>;

export const COMMANDS: Record<string, Handler | Record<string, Handler>> = {
  init,
  status,
  doctor,
  list,
  show,
  legend,
  commit,
  principle: { draft: principleDraft, revise: principleRevise, retire: principleRetire, merge: principleMerge },
  term: { draft: termDraft, revise: termRevise },
  relation: { draft: relationDraft, retire: relationRetire },
  case: { draft: caseDraft },
  draft: { show: draftShow, list: draftList, discard: draftDiscard },
  settings: { show: settingsShow, set: settingsSet },
  render: renderCmd,
  search,
  relevant,
  resolve: resolveCmd,
  gate,
  pending,
  journal: { record: journalRecord },
  checkpoint: { show: checkpointShow, commit: checkpointCommit, correct: checkpointCorrect, defer: checkpointDefer, 'session-end': checkpointSessionEnd },
  index: { rebuild: indexRebuild },
  protocol,
};

function usage(message: string): PrinciplesError {
  const names = Object.entries(COMMANDS).map(([k, v]) => (typeof v === 'function' ? k : `${k} <${Object.keys(v).join('|')}>`));
  return new PrinciplesError('E_USAGE', message, { hint: `Commands: ${names.join(', ')}` });
}

export async function run(argv: string[]): Promise<{ env: Envelope; human: boolean }> {
  const human = argv.includes('--human');
  const args = argv.filter((a) => a !== '--human');
  let command = '';
  try {
    const first = args[0];
    if (first === undefined) throw usage('no command given');
    const entry = COMMANDS[first];
    if (entry === undefined || !Object.hasOwn(COMMANDS, first)) throw usage(`unknown command "${first}"`);
    let handler: Handler;
    let rest: string[];
    if (typeof entry === 'function') {
      handler = entry;
      rest = args.slice(1);
      command = first;
    } else {
      const sub = args[1];
      const subHandler = sub === undefined ? undefined : Object.hasOwn(entry, sub) ? entry[sub] : undefined;
      if (subHandler === undefined) throw usage(`${first} needs one of: ${Object.keys(entry).join(', ')}`);
      handler = subHandler;
      rest = args.slice(2);
      command = `${first} ${sub}`;
    }
    return { env: okEnvelope(command, await handler(rest)), human };
  } catch (e) {
    return { env: errorEnvelope(command, e), human };
  }
}


// Every command path the dispatcher accepts: "status", "checkpoint show", ...
export const COMMAND_PATHS: string[] = Object.entries(COMMANDS).flatMap(([k, v]) => (typeof v === 'function' ? [k] : Object.keys(v).map((s) => `${k} ${s}`)));

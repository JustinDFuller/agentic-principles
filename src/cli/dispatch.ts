import { PrinciplesError } from '../foundation/errors.ts';
import { errorEnvelope, okEnvelope, type CommandResult, type Envelope } from './envelope.ts';
import type { CommandSpec } from './common.ts';
import { caseDraft, caseDraftSpec } from './commands/case.ts';
import { checkpointCommit, checkpointCommitSpec, checkpointCorrect, checkpointCorrectSpec, checkpointDefer, checkpointDeferSpec, checkpointSessionEnd, checkpointSessionEndSpec, checkpointShow, checkpointShowSpec, pending, pendingSpec } from './commands/checkpoint.ts';
import { doctor, doctorSpec } from './commands/doctor.ts';
import { commit, commitSpec, draftDiscard, draftDiscardSpec, draftList, draftListSpec, draftShow, draftShowSpec } from './commands/draft.ts';
import { problems, problemsSpec } from './commands/problems.ts';
import { principleDraft, principleDraftSpec, principleMerge, principleMergeSpec, principleRetire, principleRetireSpec, principleRevise, principleReviseSpec } from './commands/principle.ts';
import { indexRebuild, indexRebuildSpec } from './commands/indexcmd.ts';
import { journalRecord, journalRecordSpec } from './commands/journal.ts';
import { help, helpSpec, type CommandListing } from './commands/help.ts';
import { guide, guideSpec, legend, legendSpec, list, listSpec, renderCmd, renderCmdSpec, show, showSpec } from './commands/read.ts';
import { relationDraft, relationDraftSpec, relationRetire, relationRetireSpec } from './commands/relation.ts';
import { gate, gateSpec, resolveCmd, resolveCmdSpec } from './commands/resolve.ts';
import { protocol, protocolSpec } from './commands/protocol.ts';
import { relevant, relevantSpec, search, searchSpec } from './commands/retrieve.ts';
import { settingsSet, settingsSetSpec, settingsShow, settingsShowSpec } from './commands/settings.ts';
import { init, initSpec, status, statusSpec } from './commands/setup.ts';
import { termDraft, termDraftSpec, termRevise, termReviseSpec } from './commands/term.ts';

type Handler = (args: string[]) => CommandResult | Promise<CommandResult>;

interface Leaf {
  spec: CommandSpec;
  run: Handler;
}

type CommandTable = Record<string, Leaf | Record<string, Leaf>>;

const leaf = (spec: CommandSpec, run: Handler): Leaf => ({ spec, run });

export const COMMANDS: CommandTable = {
  init: leaf(initSpec, init),
  status: leaf(statusSpec, status),
  doctor: leaf(doctorSpec, doctor),
  list: leaf(listSpec, list),
  show: leaf(showSpec, show),
  legend: leaf(legendSpec, legend),
  guide: leaf(guideSpec, guide),
  commit: leaf(commitSpec, commit),
  principle: {
    draft: leaf(principleDraftSpec, principleDraft),
    revise: leaf(principleReviseSpec, principleRevise),
    retire: leaf(principleRetireSpec, principleRetire),
    merge: leaf(principleMergeSpec, principleMerge),
  },
  term: { draft: leaf(termDraftSpec, termDraft), revise: leaf(termReviseSpec, termRevise) },
  relation: { draft: leaf(relationDraftSpec, relationDraft), retire: leaf(relationRetireSpec, relationRetire) },
  case: { draft: leaf(caseDraftSpec, caseDraft) },
  draft: { show: leaf(draftShowSpec, draftShow), list: leaf(draftListSpec, draftList), discard: leaf(draftDiscardSpec, draftDiscard) },
  settings: { show: leaf(settingsShowSpec, settingsShow), set: leaf(settingsSetSpec, settingsSet) },
  render: leaf(renderCmdSpec, renderCmd),
  search: leaf(searchSpec, search),
  relevant: leaf(relevantSpec, relevant),
  resolve: leaf(resolveCmdSpec, resolveCmd),
  gate: leaf(gateSpec, gate),
  pending: leaf(pendingSpec, pending),
  problems: leaf(problemsSpec, problems),
  journal: { record: leaf(journalRecordSpec, journalRecord) },
  checkpoint: {
    show: leaf(checkpointShowSpec, checkpointShow),
    commit: leaf(checkpointCommitSpec, checkpointCommit),
    correct: leaf(checkpointCorrectSpec, checkpointCorrect),
    defer: leaf(checkpointDeferSpec, checkpointDefer),
    'session-end': leaf(checkpointSessionEndSpec, checkpointSessionEnd),
  },
  index: { rebuild: leaf(indexRebuildSpec, indexRebuild) },
  protocol: leaf(protocolSpec, protocol),
  help: leaf(helpSpec, (args) => help(args, listCommands(COMMANDS))),
};

function isLeaf(entry: Leaf | Record<string, Leaf>): entry is Leaf {
  return 'run' in entry;
}

export function listCommands(table: CommandTable): CommandListing[] {
  const leaves: Array<[string, Leaf]> = Object.entries(table).flatMap(([k, v]) => (isLeaf(v) ? [[k, v]] : Object.entries(v).map(([s, l]): [string, Leaf] => [`${k} ${s}`, l])));
  return leaves
    .map(([path, l]) => ({ path, usage: l.spec.usage, flags: Object.keys(l.spec.options) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function usage(message: string): PrinciplesError {
  const names = Object.entries(COMMANDS).map(([k, v]) => (isLeaf(v) ? k : `${k} <${Object.keys(v).join('|')}>`));
  return new PrinciplesError('E_USAGE', message, { hint: `Commands: ${names.join(', ')}` });
}

export async function run(argv: string[]): Promise<{ env: Envelope; human: boolean }> {
  const human = argv.includes('--human');
  const args = argv.filter((a) => a !== '--human');
  let command = '';
  try {
    const first = args[0];
    if (first === undefined) throw usage('no command given');
    if (!Object.hasOwn(COMMANDS, first)) throw usage(`unknown command "${first}"`);
    const entry = COMMANDS[first]!;
    let handler: Handler;
    let rest: string[];
    if (isLeaf(entry)) {
      handler = entry.run;
      rest = args.slice(1);
      command = first;
    } else {
      const sub = args[1];
      const subEntry = sub === undefined || !Object.hasOwn(entry, sub) ? undefined : entry[sub];
      if (subEntry === undefined) throw usage(`${first} needs one of: ${Object.keys(entry).join(', ')}`);
      handler = subEntry.run;
      rest = args.slice(2);
      command = `${first} ${sub}`;
    }
    return { env: okEnvelope(command, await handler(rest)), human };
  } catch (e) {
    return { env: errorEnvelope(command, e), human };
  }
}

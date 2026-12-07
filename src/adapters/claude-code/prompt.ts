import { openStore } from '../../cli/common.ts';
import { renderPromptHeader } from '../../vocabulary/protocol-card.ts';
import { attendedFromEnv, beginTurn, loadSession, startSession } from '../../sessions/sessions.ts';
import { getSetting } from '../../settings/settings.ts';
import { selectRelevant } from '../../cli/commands/retrieve.ts';
import { hookJson, isInitialized, type HookCtx } from './common.ts';
import { PrinciplesError } from '../../foundation/errors.ts';

export function prompt({ input, paths, tag }: HookCtx): string | undefined {
  if (typeof input.prompt !== 'string') throw new PrinciplesError('E_USAGE', 'hook input has no prompt string');
  if (!isInitialized(paths)) return undefined;
  if (loadSession(paths, tag) === null) startSession(paths, tag, 'startup', attendedFromEnv(process.env));
  beginTurn(paths, tag, input.prompt);
  const text = input.prompt;
  if (text.trim().startsWith('/')) return undefined;

  const store = openStore(paths);
  const header = renderPromptHeader();
  const topK = Number(getSetting(store.config, 'inject.prompt_top_k'));
  const budget = Number(getSetting(store.config, 'inject.prompt_max_chars')) - header.length - 1;
  const r = selectRelevant(store, tag, text, topK, budget);
  if (r.text === '' && r.cue === undefined && r.requirement_cue === undefined) return undefined;
  let context = '';
  if (r.text !== '') context = `${header}\n${r.text}`;
  if (r.cue !== undefined) context = context === '' ? r.cue : `${context}\n${r.cue}`;
  if (r.requirement_cue !== undefined) context = context === '' ? r.requirement_cue : `${context}\n${r.requirement_cue}`;
  return hookJson({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } });
}

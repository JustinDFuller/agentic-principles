export interface ProtocolCardInput {
  cli: string;
  session: string;
  protocolPath: string;
  newSkill?: string;
  legend?: string;
}

export function renderProtocolCard(i: ProtocolCardInput): string {
  const skill = i.newSkill !== undefined ? ` For elicit, use the ${i.newSkill} skill.` : '';
  const legend = i.legend !== undefined ? `\nThe user can see what cards mean with ${i.legend}.` : '';
  return [
    `agentic-principles is active: work from this user's principles, not your own defaults. Full protocol: ${i.protocolPath}`,
    `CLI: ${i.cli}`,
    `Session: ${i.session} (pass --session ${i.session} to the CLI)`,
    '',
    'Every turn:',
    `1. At a trigger (the user corrects you; states a preference such as "always", "never", "I prefer"; a fork where the choice reflects values or taste; your default may differ from theirs; two principles disagree; an edge case of a principle), run: ${i.cli} gate --trigger <correction|preference|fork|default_mismatch|conflict|boundary> --session ${i.session} with the situation and the user's exact words on stdin. Do what data.action and next[] say.${skill} When ask_now is true, ask now.`,
    '2. When you apply a principle, cite it exactly as the CLI gives it, and put what you did differently after "changed:" in the same paragraph: Applying P-…: "<its statement>" — changed: <what you did differently because of it> for workshop principles, [P-…] — changed: <what you did differently> for the rest. Cite a principle only when it changed what you did. For example: Applying P-X: "<statement>" — changed: I split the change into three commits. Without "changed:" the user sees your citation flagged as a possible name-drop.',
    `3. The store changes only through ${i.cli} commit D-… --approved, after the user picked that exact card. Paste cards and messages from the CLI verbatim.`,
    '4. Mark an option "(Recommended)" only as the gate\'s next[] allows (by default: only when a stored principle or the user\'s quoted words support it, and name that basis).',
    '5. A requirement (specific to one project or feature) belongs in the plan or spec, not the store. Ask before writing there.',
    `6. Before ending a turn that cited a workshop or tested principle, run ${i.cli} checkpoint show --session ${i.session}. If data.due is true, paste data.text and ask with data.options.`,
    '7. You can ask the user only if the AskUserQuestion tool is in your tool list. Without it (claude -p, subagents, evals), pass --headless to gate. When data.halt is true, do not answer or decide the question yourself: your whole reply is the Principle check.',
  ].join('\n') + legend;
}

export function renderUnattendedNotice(): string {
  return 'This session is unattended: no one can answer questions. At a fork that depends on values or taste, do not decide it yourself: the gate will tell you to halt, and your whole reply is then the Principle check. After a correction or a stated preference, do what the user said, record nothing, and end with the Principle check.';
}

export function renderPairsHeader(): string {
  return 'Between these principles:';
}

export interface PairResolvedInput {
  a: string;
  b: string;
  message: string;
  winner: string;
  judgment: string[];
}

export function renderPairResolved(p: PairResolvedInput): string {
  if (p.judgment.length === 0) return `If both apply here: ${p.message}. Follow ${p.winner}, and paste that Resolved line in your reply.`;
  const judgment = p.judgment.map((j) => j.replace(/\s+/g, ' ').trim()).join('; ');
  return `If both apply here: ${p.message}. Follow ${p.winner} only if: ${judgment}. If that doesn't hold here, treat it as unresolved: paste "Conflict: ${p.a} vs ${p.b}" and ask the user.`;
}

export function renderPairUnresolved(a: string, b: string): string {
  return `If ${a} and ${b} point different ways here, nothing recorded decides between them: do not choose yourself. Paste "Conflict: ${a} vs ${b}" and ask the user (principles:resolve skill).`;
}

export function renderNotSetUpNotice(): string {
  return 'agentic-principles is installed but not set up. If the user wants it, they can run /principles:onboard. Do not try to record principles until then.';
}

export function renderPendingNotice(held: number, drafts: number): string {
  const parts: string[] = [];
  if (held > 0) parts.push(`${held} held checkpoint ${held === 1 ? 'entry' : 'entries'} from earlier sessions`);
  if (drafts > 0) parts.push(`${drafts} open ${drafts === 1 ? 'draft' : 'drafts'}`);
  return `Pending: ${parts.join('; ')}. Mention this to the user at a natural moment and offer /principles:checkpoint.`;
}

export function renderPromptHeader(): string {
  return 'Principles that may apply to this prompt. If you apply one, cite it in your reply and say what you did differently: Applying P-…: "<its statement>" — changed: <what you did differently because of it> for a workshop principle, [P-…] — changed: <what you did differently> for a tested or stable one. Without "changed:" the user sees your citation flagged as a possible name-drop.';
}

export function renderStopDraftReason(tokens: string[], cli: string): string {
  const discard = tokens.length === 1 ? tokens[0]! : '<token>';
  return `You drafted ${tokens.join(', ')} this turn but did not show it to the user. Show each card as a Principle check, or run: ${cli} draft discard ${discard}.`;
}

export function renderStopConflictReason(a: string, b: string): string {
  return `The conflict between ${a} and ${b} is unresolved. Paste its Conflict line and ask the user (principles:resolve skill).`;
}

export interface StopCheckpointReasonInput {
  ids: string[];
  cli: string;
  session: string;
  checkpointId: string;
  checkpointText: string;
  options: string[];
  keys: string[];
}

export function renderStopCheckpointReason(v: StopCheckpointReasonInput): string {
  const at = `--session ${v.session} --checkpoint ${v.checkpointId}`;
  return [
    `You applied ${v.ids.join(', ')} this turn. End your reply with this principle checkpoint, pasted verbatim in a code block, then ask the user to choose: ${v.options.map((o) => `"${o}"`).join(', ')} (principles:checkpoint skill).`,
    'After their answer, run one of these, with the checkpoint id from the checkpoint you pasted:',
    `- "Looks right — save": ${v.cli} checkpoint commit ${at} --approved (add --promote <ids> only for the promotions the user accepted)`,
    `- "Something's wrong": ${v.cli} checkpoint correct <key> ${at} --approved, once per wrong use, with the user's note on stdin; keys: ${v.keys.join(', ')}. Then run ${v.cli} checkpoint show --session ${v.session} and use its new checkpoint_id`,
    `- "Review later": ${v.cli} checkpoint defer ${at}`,
    'If the user is not here to answer, still paste the checkpoint and list the options.',
    '',
    v.checkpointText,
  ].join('\n');
}

export const PRE_COMPACT_MAX_CHARS = 1000;

export function renderPreCompactInstructions(tag: string, citedIds: string[], draftTokens: string[], conflicts: Array<[string, string]>): string {
  const clauses = [`the session tag ${tag}`];
  if (citedIds.length > 0) clauses.push(`principles applied this session: ${citedIds.join(', ')}`);
  if (draftTokens.length > 0) clauses.push(`open principle drafts: ${draftTokens.join(', ')}`);
  if (conflicts.length > 0) clauses.push(`unresolved principle conflicts: ${conflicts.map(([a, b]) => `${a} vs ${b}`).join(', ')}`);
  clauses.push('and any Principle check the user has not answered yet');
  const text = `When summarizing this conversation, keep: ${clauses.slice(0, -1).join('; ')}; ${clauses[clauses.length - 1]}.`;
  return text.length <= PRE_COMPACT_MAX_CHARS ? text : text.slice(0, PRE_COMPACT_MAX_CHARS - 1) + '…';
}

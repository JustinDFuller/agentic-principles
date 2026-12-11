# Fix two checkpoint quoting bugs seen in the deck session

## Context

In another session, a principle checkpoint showed two wrong things:

1. **"You said" quoted a helper agent's report, not the user.** Commit eb3ca76 was meant to fix this: automated prompts are recognised by their opening text and never replace the user's last real message. But real hand-back prompts start with `<agent-message from="…">` followed by a newline and then `[Subagent hand-back]`. The marker list in `src/vocabulary/vocabulary.ts` (`AUTOMATED_PROMPT_MARKERS`) only checks for `[Subagent hand-back]` at the very start, so these prompts slip through. Confirmed against real transcripts in `~/.claude/projects`. (The session also ran an older installed copy of the plugin, from before eb3ca76, which is why it still said "You said" rather than "Your message". Updating the plugin alone would not fix the quote, though.)

2. **The checkpoint showed P-2HAGD7Z's old wording.** The session stores a snapshot of each principle the first time it is injected (`markInjected` in `src/sessions/sessions.ts`), and later snapshots never replace it. Once injected, a principle is not injected again (`selectRelevant` in `src/cli/commands/retrieve.ts`). So when the user approves a revision mid-session, the agent works from the new wording but the use is journaled with the old wording **and the old meaning version**. That means "Looks right — save" credits a version that no longer exists, and "Something's wrong" would try to reset a version that is no longer current.

## Changes

### 1. Recognise `<agent-message` prompts as automated
- `src/vocabulary/vocabulary.ts`: add `'<agent-message'` to `AUTOMATED_PROMPT_MARKERS.leading`.
- `test/adapters/claude-code.test.ts`: add the real shape to the existing automated-prompt cases (around lines 471 and 682): `<agent-message from="a1e8ef36be1793316">\n[Subagent hand-back] …`. The test checks that the checkpoint keeps the user's earlier message and shows the "started by an automated report" line.

### 2. Refresh the session's snapshot when the session commits a revision
- `src/sessions/sessions.ts`: add a function that replaces the snapshot for one id, but only if that id is already in the session's `injected_meaning` (a principle never injected stays uninjected).
- `src/cli/commands/draft.ts` `finishCommit`: when a principle draft with a `session` is committed and changes the meaning version, call it with the new record's `meaning_version`, `statement`, `maturity` and `strength`. Check that the state lock (`withStateLock`, which has a `heldHere` set) can be taken again from inside `commit` without deadlocking. If it can't, write the session without taking the lock a second time.
- Other sessions keep their old snapshot on purpose: their agents only saw the old wording.
- `docs/architecture.md` (Checkpoints section, line 137): add one sentence saying that a revision committed in a session replaces that session's snapshot.
- Test (black-box, in `test/cli/revise.test.ts` or `checkpoint.test.ts`): inject a principle, commit a revision to it in the same session, cite it, then run `checkpoint show`. The entry should show the new statement and new meaning version. A second session that injected the old wording should still show the old one.

## Who does the work
Applying P-G6XK04B: "Prefer Opus to coordinate and validate, Haiku for work the spec has already settled (including most implementation), and Sonnet for open work and for checking Haiku's output." changed: change 1 and its test go to a Haiku worker; change 2 goes to a Sonnet worker, because the lock question is still open. I review both diffs.

## Verification
- `npm test` passes, including the new cases.
- Manual: pipe a hook payload whose prompt starts with `<agent-message from="x">\n[Subagent hand-back] …` into the prompt hook, then run `principles checkpoint show`. "Your message" should show the earlier real prompt.

## Not in scope
- Publishing a new plugin version. The installed copies (`8038be59801d`, `d43a84667a6c`) are older than eb3ca76. You'll need to update the plugin after this lands.
- Answering the other session's checkpoint. "Review later" there is the safe choice until the fix ships, since saving now would credit the old version.

---
description: "Show and confirm the principle checkpoint: the uses of workshop and tested principles logged this turn or session, promotions, and held entries. Use before ending a turn that cited a workshop or tested principle, when a hook says a checkpoint is due, or when the user runs /principles:checkpoint."
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint correct *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint defer *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle revise *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles case draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles draft discard *)", "AskUserQuestion"]
---

Show the principle checkpoint and record the user's review. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below.

**Session tag:** use the line `Session: S-…` in your context, or `S-0000000` if it's missing.

1. **Show it.** Run `principles checkpoint show --session <S-tag>`.
   - If `data.due` is false and `data.promotions` is empty, say `Principle checkpoint — nothing to review` and stop.
   - Otherwise paste `data.text` verbatim in a code block.

2. **Ask.** The person answering may not have seen your work, so the question has to carry all of it.

   If this is the first checkpoint in the session, or the user seems unsure what a checkpoint is, first say in one or two plain sentences: "A checkpoint is a log of the times I used one of your principles to guide my work. Confirming a good use helps that principle earn trust. A wrong use is recorded so the principle can be fixed."

   Then use AskUserQuestion with one question. Build its text from `data.entries`, with one block for each use, up to four. For each use, write in plain words:
   - **Your last message:** the entry's `request`, which is the user's last real message. Quote it. Never present any other text as something the user said.
     - If `request` is "(not recorded)", write: "The checkpoint has no message of yours for this use."
     - If the entry has `automated: true`, add: "This turn started from an automated report (for example a helper agent finishing a task), not from a message of yours. The work was a follow-up to your last message above."
   - **What I wrote:** the entry's `passage`, the paragraph of my reply that cited the principle. Quote it, or sum it up in one sentence.
   - **The principle:** its `statement`, word for word.
   - **Why it exists:** its `rationale`.
   - **What it changed:** its `effect`, the sentence of my reply that says what the principle changed. Use it as written. Never make up an effect.
     - If `effect` is "(none stated: this may be a name-drop)", write: "I didn't say what it changed, so this may be a name-drop."
     - If `effect` is "(not recorded)", write: "The checkpoint cannot show what this changed." Then use the statement only for that use.

   If there are more than four uses, write the first four, then say how many more there are and name their principles in one line.

   If `passage` is "(not recorded)", say so in one clause and give only the statement for that use.

   Do not use ids or shorthand. If you say you cited a principle, say what it guided. If a use has no stated effect, or the `passage` shows I named the principle without changing what I did, say so in the question, and say why: for example, "The citation looks like a stretch: my reply only confirmed two details, and does not show the principle changing anything."

   The question itself is: "Did <the principle, in short words> fairly guide what I did here? It counts as fair when the choice I name really changed because of it, that is what the principle says to do, and the situation is one it covers." If the uses cite different principles, ask: "Did these principles fairly guide what I did here?" and name each one in its block.

   Do not mark any option "Recommended" unless you can name its basis in the question. Never recommend an option for a use with no stated effect.
   - **header:** `Checkpoint`
   - **options:** exactly `data.options`, in order, each with this description:
     - `Looks right — save`: "Yes, all three hold. This use counts toward the principle earning trust."
     - `Something's wrong`: "No: nothing really changed, I misapplied it, or it doesn't cover this situation. I'll ask which."
     - `Review later`: "I can't tell right now. Ask me again next session."

   If `data.promotions` is not empty, ask a second question in the same call: "Promote these principles?", multi-select, with one option per promotion (label = its id; description = `<from> → <to>, <confirmed> confirmed uses`).

   If the AskUserQuestion tool isn't available, end with `data.text` and the options as numbered text, and do nothing else.

3. **Act on the answer:**
   - **`Looks right — save`:** run `principles checkpoint commit --session <S-tag> --checkpoint <data.checkpoint_id> --approved`, adding `--promote <ids>` for the promotions they picked. Paste `data.message`.
   - **`Something's wrong`:** ask which use was wrong. List the entries from `data.entries` as options. The label is the entry's principle id (the part of its `key` after the colon), or the full `key` when two uses cite the same principle, so the labels stay distinct. The description gives the principle's statement, the effect (its `effect`, or "no effect stated" when it is a name-drop or "not recorded"), and its `where`, if it has one. Use the `key` for the `correct` command.
     - Correct **one** entry at a time: run `principles checkpoint correct <key> --session <S-tag> --checkpoint <data.checkpoint_id> --approved` with the user's note on stdin, only after the user said which use was wrong, and paste `data.message`.
     - After each `correct`, run `principles checkpoint show --session <S-tag>` again. A corrected use is no longer pending, so the checkpoint id has changed: use the new `data.checkpoint_id` for the next action, including the next `correct`.
     - When no wrong use is left, if `data.due` is true, ask "Save the other uses as confirmed?" and commit with the latest `data.checkpoint_id`.
     - After each `correct`, and after re-running `show`, ask about the wording with this flow:
       a. Draft the example before asking, so its card can be shown. Put this on stdin, using the quoted heredoc, and run `principles case draft --session <S-tag>`:
          ```
          principles case draft --session <S-tag> <<'EOF'
          situation: <what you did that turn, one or two plain sentences>
          principles:
            - id: <the principle id>
              role: applied
              meaning_version: <the entry's mv from data.entries>
          decision: <what should have happened, in the user's words where they gave them>
          outcome: corrected
          feedback_quote: "<the user's note, if any>"
          EOF
          ```
          The principle id is the part of the entry's `key` after the colon. Leave out `feedback_quote` if the user gave no note.
       b. Ask with AskUserQuestion:
          - **question:** `Was the problem the principle's wording, or how it was applied?`
          - **header:** `Wording`
          - **options:**
            - `Change the wording now` (description: "Revise the principle with the principles:new skill.")
            - `Keep this example for later` (description: "Saves the example below. The wording stays as it is. You decide once there are several."; put the case card `data.card` in this option's preview)
            - `The wording is fine` (description: "My mistake. Nothing more to record.")
       c. Act on the answer:
          - `Change the wording now`: discard the case draft (`principles draft discard <D-token>`), then use the `principles:new` skill with `principles principle revise`.
          - `The wording is fine`: discard the case draft (`principles draft discard <D-token>`).
          - `Keep this example for later`: the pick approves the card. Run `principles commit <D-token> --approved` and paste `data.message`. If `data.problems` is not empty, say so in one plain sentence taken from the `next[]` line, then ask with AskUserQuestion:
            - **question:** `Look at them together now?`
            - **header:** `Problems`
            - **options:** `Yes, review them now` (description: "Opens the Problems to look at area of /principles:review.") and `Later` (description: "They stay saved and are listed in /principles:review any time."). On yes, use the `principles:review` skill.
   - **`Review later`:** run `principles checkpoint defer --session <S-tag> --checkpoint <data.checkpoint_id>` and paste `data.message`.

4. **Firmer versions.** If `data.firming_offers` is not empty and the principle was promoted to the level in the offer, offer a firmer wording as a Principle check (`principles:new` skill, using `principles principle revise <id> --expected-version <v> --firming`).

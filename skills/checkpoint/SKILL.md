---
description: "Show and confirm the principle checkpoint: the uses of workshop and tested principles logged this turn or session, promotions, and held entries. Use before ending a turn that cited a workshop or tested principle, when a hook says a checkpoint is due, or when the user runs /principles:checkpoint."
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint correct *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles checkpoint defer *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle revise *)", "AskUserQuestion"]
---

Show the principle checkpoint and record the user's review. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below.

**Session tag:** use the line `Session: S-…` in your context, or `S-0000000` if it's missing.

1. **Show it.** Run `principles checkpoint show --session <S-tag>`.
   - If `data.due` is false and `data.promotions` is empty, say `Principle checkpoint — nothing to review` and stop.
   - Otherwise paste `data.text` verbatim in a code block.

2. **Ask.** Use AskUserQuestion with one question:
   - **question:** `Principle checkpoint: are these uses right?`
   - **header:** `Checkpoint`
   - **options:** exactly `data.options`, in order.

   If `data.promotions` is not empty, ask a second question in the same call: "Promote these principles?", multi-select, with one option per promotion (label = its id; description = `<from> → <to>, <confirmed> confirmed uses`).

   If the AskUserQuestion tool isn't available, end with `data.text` and the options as numbered text, and do nothing else.

3. **Act on the answer:**
   - **`Looks right — save`:** run `principles checkpoint commit --session <S-tag> --checkpoint <data.checkpoint_id> --approved`, adding `--promote <ids>` for the promotions they picked. Paste `data.message`.
   - **`Something's wrong`:** ask which use was wrong. List the entries from `data.entries` as options: the label is the entry's `key`, and the description gives its principle's statement and its `where`, if it has one.
     - Correct **one** entry at a time: run `principles checkpoint correct <key> --session <S-tag> --checkpoint <data.checkpoint_id> --approved` with the user's note on stdin, only after the user said which use was wrong, and paste `data.message`.
     - After each `correct`, run `principles checkpoint show --session <S-tag>` again. A corrected use is no longer pending, so the checkpoint id has changed: use the new `data.checkpoint_id` for the next action, including the next `correct`.
     - When no wrong use is left, if `data.due` is true, ask "Save the other uses as confirmed?" and commit with the latest `data.checkpoint_id`.
     - Follow `next[]`: ask what was wrong and revise the principle with the `principles:new` skill.
   - **`Review later`:** run `principles checkpoint defer --session <S-tag> --checkpoint <data.checkpoint_id>` and paste `data.message`.

4. **Firmer versions.** If `data.firming_offers` is not empty and the principle was promoted to the level in the offer, offer a firmer wording as a Principle check (`principles:new` skill, using `principles principle revise <id> --expected-version <v> --firming`).

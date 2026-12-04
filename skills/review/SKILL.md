---
description: "Review and tidy the user's principle store: held checkpoint entries, open drafts, store health, promotions, near-duplicates, and individual principles to revise, retire or merge. Run when the user asks to review their principles or runs /principles:review."
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles status *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles pending *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles doctor *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles list *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles search *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle revise *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle retire *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle merge *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings set *)", "AskUserQuestion"]
---

Review the principle store with the user. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below. Nothing here changes the store without the user's yes.

**Session tag:** use the line `Session: S-…` in your context, or `S-0000000` if it's missing.

1. **Overview.** Run `principles status`, `principles pending` and `principles doctor`. Summarize in at most five lines:
   - counts by kind and maturity;
   - held entries;
   - open drafts;
   - health issues.

2. **Pick an area.** Use AskUserQuestion: "What would you like to review?" Offer up to four of these, leaving out any that have nothing in them. `Settings` is always available: if all five apply, drop `Possible duplicates` and say it can be asked for in Other:
   - `Held entries` (the checkpoint);
   - `Health issues`;
   - `A principle`;
   - `Possible duplicates`;
   - `Settings`.

3. **Held entries:** use the `principles:checkpoint` skill.

4. **Health issues:** list each issue from `principles doctor` in one line. If any are `fixable`, ask:
   - `Fix them`
   - `Leave them`
   - `Something else`

   Run `principles doctor --fix` only if they say `Fix them`. For unfixable errors, show the file (`locator`) and the error, and offer to help edit it. That's a hand edit of their file, so ask first.

5. **A principle:** run `principles list --fields id,statement,maturity,strength`. Ask which one to review (up to four options; they can type another id in Other). Then run `principles show <id> --with relations,terms,cases`, paste `data.card`, and ask what to do:
   - `Revise it`: use the `principles:new` skill with `principles principle revise`.
   - `Retire it`: ask for a reason, run `principles principle retire <id> --expected-version <v> --reason "<reason>"`, show the card, ask to confirm, then `principles commit <D> --approved`.
   - `Merge it into another`: ask which one, run `principles principle merge <id> --into <other> --expected-version <v>`, show the card, ask to confirm, then commit.
   - `Leave it`

6. **Possible duplicates:** for each active principle, run `principles search "<its statement>" --limit 3`. Report pairs where another principle scores high. For each pair, ask:
   - `Merge them`
   - `Keep both`
   - `Record how they relate`

   Use the `principles:resolve` skill for the last option.

7. **Settings:** run `principles settings show`. The questions are in `data.questions`, keyed by setting. List each question with the `header` and the option marked "Current value", and ask which to change (multi-select, up to four at a time). For each one they pick, say its `explain` line, then use AskUserQuestion with exactly its `question`, `header` and `options`. Never mark one (Recommended). Run `principles settings set <key> <value> --approved` with the chosen option's `value`.

When you're done, say what changed, in one line per change.

---
description: "Review and tidy the user's principle store: held checkpoint entries, open drafts, store health, promotions, near-duplicates, and individual principles to revise, retire or merge. Run when the user asks to review their principles or runs /principles:review."
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles status *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles pending *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles problems *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles doctor *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles list *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles search *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle revise *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle retire *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle merge *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings set *)", "AskUserQuestion"]
---

Review the principle store with the user. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below. Nothing here changes the store without the user's yes.

**Session tag:** use the line `Session: S-…` in your context, or `S-0000000` if it's missing.

1. **Overview.** Run `principles status`, `principles pending`, `principles problems` and `principles doctor`. Summarize in at most five lines:
   - counts by kind and maturity;
   - held entries;
   - open drafts;
   - problems (the principles with open examples);
   - health issues.

2. **Pick an area.** Use AskUserQuestion: "What would you like to review? Settings and duplicate checks: type them in Other." Offer the first four of these that apply, in this order. Leave out any area with nothing in it:
   - `Held entries` (the checkpoint);
   - `Problems to look at`;
   - `Health issues`;
   - `A principle`.

   `Settings` and `Possible duplicates` are reached by typing them in Other.

3. **Held entries:** use the `principles:checkpoint` skill.

4. **Problems to look at:** paste `data.text` from `principles problems`. For each principle in `data.groups`, ask (AskUserQuestion, header `Problems`), with the question naming the principle and how many open examples it has:
   - `Revise it, with these examples in mind` (description: "Shows the examples first, then uses the principles:new skill with principles principle revise.")
   - `Keep collecting` (description: "Leave the examples as they are.")
   - `Look at the principle first` (description: "Runs principles show <id> --with cases and pastes data.card.")

   For `Revise it`, first run `principles show <id> --with cases` and paste the card of each open example, then use `principles:new`. A revision that changes the meaning makes the earlier examples history, so tell the user that counting for this principle starts fresh.

5. **Health issues:** list each issue from `principles doctor` in one line. If any are `fixable`, ask:
   - `Fix them`
   - `Leave them`
   - `Something else`

   Run `principles doctor --fix` only if they say `Fix them`. For unfixable errors, show the file (`locator`) and the error, and offer to help edit it. That's a hand edit of their file, so ask first.

6. **A principle:** run `principles list --fields id,statement,maturity,strength`. Ask which one to review (up to four options; they can type another id in Other). Then run `principles show <id> --with relations,terms,cases`, paste `data.card`, and ask what to do:
   - `Revise it`: use the `principles:new` skill with `principles principle revise`.
   - `Retire it`: ask for a reason, run `principles principle retire <id> --expected-version <v> --reason "<reason>"`, show the card, ask to confirm, then `principles commit <D> --approved`.
   - `Merge it into another`: ask which one, run `principles principle merge <id> --into <other> --expected-version <v>`, show the card, ask to confirm, then commit.
   - `Leave it`

7. **Possible duplicates** (typed in Other): for each active principle, run `principles search "<its statement>" --limit 3`. Report pairs where another principle scores high. For each pair, ask:
   - `Merge them`
   - `Keep both`
   - `Record how they relate`

   Use the `principles:resolve` skill for the last option.

8. **Settings** (typed in Other): run `principles settings show`. The questions are in `data.questions`, keyed by setting. List each question with the `header` and the option marked "Current value", and ask which to change (multi-select, up to four at a time). For each one they pick, say its `explain` line, then use AskUserQuestion with exactly its `question`, `header` and `options`. Never mark one (Recommended). Run `principles settings set <key> <value> --approved` with the chosen option's `value`.

When you're done, say what changed, in one line per change.

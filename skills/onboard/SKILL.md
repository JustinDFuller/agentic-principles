---
description: "Set up agentic-principles for this user: explain the cards, create their principle store (only with consent), choose autonomy settings, and import principles they already wrote down. Run when the user asks to set up or onboard, or runs /principles:onboard."
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles init *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles status *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles guide *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings set *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles term draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles relation draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles draft discard *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles render *)", "Bash(mkdir -p ~/.local/bin)", "Bash(ln -s ${CLAUDE_PLUGIN_ROOT}/principles ~/.local/bin/principles)", "Bash(ln -s ~/.claude/plugins/marketplaces/agentic-principles/principles ~/.local/bin/principles)", "Edit(~/.claude/settings.json)", "Edit(.claude/settings.local.json)", "Write(~/.claude/settings.json)", "Write(.claude/settings.local.json)", "Read", "AskUserQuestion"]
---

Set up agentic-principles. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below. Every command prints one JSON object. Follow its `next[]`.

Everything this skill creates belongs to the user: the config, the store, a git repo, a symlink, settings. Create each one only after the user says yes to it in this conversation. When you ask to do something, offer to do it, not to do it, or to do something else.

**Session tag:** use the line `Session: S-…` in your context, or `S-0000000` if it's missing.

## 1. Already set up?

Run `principles status`.
- If `data.initialized` is true: say it's already set up, summarize `data.counts` and `data.sources` in two lines, suggest `/principles:review`, and stop.

## 2. How this works

Run `principles guide --human` and show the output in a code block. Then say, in one sentence: the next few questions set up how this works, each one is explained first, and every answer can be changed later. Mention that `/principles:legend` explains the parts of a card.

**Teach before you ask.** The user is new here and does not know what these words mean. Before every question below, say in one or two plain sentences what it is about and how it fits the day-to-day picture from the guide. Use the wording given. Do not use other internal words. A question the user can't understand gets a guess, which is worthless.

## 3. Where the store lives

Say: "Your principles are saved as small text files in a folder called the store. Nothing leaves your machine unless you put the folder somewhere shared."

Use AskUserQuestion with three questions. Before the call, add these two lines to your message so they are read first:
- "Git is a tool that keeps a history of changes. If you use it on the store, you can see how your principles changed and copy them to another computer."
- "A terminal command lets you run `principles` yourself, outside Claude, for example to list your principles."

Questions:
1. **Where should your principle store live?** (header `Store`). Options:
   - `~/.principles/store` (description: "the default");
   - `Somewhere else` (description: "type the path in Other").
2. **Keep a history of the store with git?** (header `Git`). Options:
   - `Yes, git init it` (description: "you can push it anywhere later");
   - `No git`.
3. **Make `principles` a terminal command?** (header `Terminal`). Options:
   - `Yes, link it` (description: `adds a symlink at ~/.local/bin/principles`);
   - `No`.

Then:
- Run `principles init --store <chosen path>`, adding `--git` if they chose git. If `ok` is false, show `errors[0].message` and `hint`, and stop.
- If they chose the link: run `mkdir -p ~/.local/bin`, then make the link. If `${CLAUDE_PLUGIN_ROOT}` is inside `~/.claude/plugins/cache/`, the plugin was installed from the marketplace and that folder changes with each update, so link to the marketplace copy, which stays put: `ln -s ~/.claude/plugins/marketplaces/agentic-principles/principles ~/.local/bin/principles`. Otherwise run `ln -s ${CLAUDE_PLUGIN_ROOT}/principles ~/.local/bin/principles`. If the link already exists, say so and leave it.

## 3b. Let the CLI run without a prompt each time

Say: "I save and check principles by running a small program called `principles`. Claude Code normally asks you before each run. That gets noisy, so you can allow it once."

Ask, with AskUserQuestion: "Allow the principles program to run without asking each time?" (header `Permission`). Options:
- `Allow it, in all projects` (description: `adds Bash(${CLAUDE_PLUGIN_ROOT}/principles *) to ~/.claude/settings.json`)
- `Allow it, in this project only` (description: "adds the same rule to .claude/settings.local.json here")
- `Keep asking`
- `Something else`

If they pick one of the allow options:
1. Read the target settings file, if it exists.
2. Add the exact string `Bash(${CLAUDE_PLUGIN_ROOT}/principles *)` to `permissions.allow`, keeping everything else in the file unchanged.
3. Write the file back.
4. Tell them that a plugin update changes this path, so the rule may need refreshing after an update.

## 4. How much to ask

Run `principles settings show`. The questions are in `data.questions`, keyed by setting. Until the user says otherwise, the plugin asks the most and acts the least on its own.

Ask these three settings, one question at a time, in this order: `ask.policy`, `checkpoint.review`, `maturity.promotion`. For each one:
1. Say its `explain` line.
2. Use AskUserQuestion with exactly its `question`, its `header`, and its `options` (each option's `label` and `description`). Never mark one (Recommended). The option that says "Current value" is what applies if they change nothing.
3. If they chose an option other than the current one, run `principles settings set <key> <value> --approved`, with that option's `value`. If they typed something in Other, read it: if it means one of the options, use that option's `value`; if it is a question, answer it and ask again; otherwise explain in one sentence what the options do differently and ask again.

Then say that other settings exist (what to do with unreviewed uses, runs with no one watching, how many confirmed uses earn trust, how readily principles are brought up, and when firmer wording is offered), that the current values are safe starting points, and that `/principles:review` can change them once they have seen the plugin work.

## 5. Import principles they already wrote down

Say: "If you have already written down beliefs about how work should be done, I can turn them into principles now, so you don't start from nothing. I show you each one and save it only if you approve."

Ask: "Do you have principles written down already, such as in a plan, in notes, or in CLAUDE.md?"
- `Yes, I'll point you to it` (description: "give the path in Other")
- `Check my ~/.claude/CLAUDE.md`
- `No, start empty`

If there is a source, read it with the Read tool and find each principle and term in it. Draft each one, **terms first**, so principles can link them:
- terms: `principles term draft --session <S-tag>`;
- principles: `principles principle draft --session <S-tag> --model <your model id>`, with `origin: imported` and the source text as a quote.

Keep the wording exactly as written in the source. If a draft is rejected:
- `E_FIRM_TOO_EARLY`: keep the source's words and pass `--firm-reason "imported as written"` only if the source shows the user already approved that exact wording. Otherwise soften it and mark it as changed.
- `E_INVALID`: fix the field using its `hint` and mark it as changed.

Then ask for approval:
- **The source shows the user already approved these exact wordings** (for example, a plan's list of approved seeds): show every card in one message, then ask a single question:
  - `Import all`
  - `Let me pick` (one question per card follows)
  - `None`
- **Otherwise, or for any card you had to change:** ask one Principle check per card (see the `principles:new` skill, §4).

Commit each approved draft with `principles commit <D-token> --approved` and paste each `data.message`. Discard the rest with `principles draft discard <D-token>`.

If the source listed relations between these principles (for example, "P-J refines P-I"), draft each with `principles relation draft` and ask before committing it.

Leave the source file exactly as it is. If it's `~/.claude/CLAUDE.md`, it's the user's file, and this tool never edits it (R11). If they want duplicated lines removed, tell them which lines, and let them do it.

## 6. Open questions

Say: "Some of your notes left questions open. I'll ask each one as a principle check: a card with my best guess and some choices."

If the source listed open questions or checks (for example, "P-G's rationale" or "ask why behind R6"), ask about each one now, as a Principle check (`principles:new` skill).

## 7. Done

Run `principles render index --human` and show it. Say that from now on the agent sees your principles at the start of each session, and will ask you a principle check when you correct it or state a preference.

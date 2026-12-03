---
description: "Set up agentic-principles for this user: explain the cards, create their principle store (only with consent), choose autonomy settings, and import principles they already wrote down. Run when the user asks to set up or onboard, or runs /principles:onboard."
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles init *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles status *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles legend *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles settings set *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles term draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles relation draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles draft discard *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles render *)", "Bash(mkdir -p ~/.local/bin)", "Bash(ln -s ${CLAUDE_PLUGIN_ROOT}/principles ~/.local/bin/principles)", "Edit(~/.claude/settings.json)", "Edit(.claude/settings.local.json)", "Write(~/.claude/settings.json)", "Write(.claude/settings.local.json)", "Read", "AskUserQuestion"]
---

Set up agentic-principles. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below. Every command prints one JSON object. Follow its `next[]`.

Everything this skill creates belongs to the user: the config, the store, a git repo, a symlink, settings. Create each one only after the user says yes to it in this conversation. When you ask to do something, offer to do it, not to do it, or to do something else.

**Session tag:** use the line `Session: S-…` in your context, or `S-0000000` if it's missing.

## 1. Already set up?

Run `principles status`.
- If `data.initialized` is true: say it's already set up, summarize `data.counts` and `data.sources` in two lines, suggest `/principles:review`, and stop.

## 2. Explain

Run `principles legend --human` and show the output in a code block. Then say, in at most three sentences:
- you'll ask about principles as they come up;
- a card is approved only when they pick it;
- they can see the legend again any time with `/principles:legend`.

## 3. Where the store lives

Use AskUserQuestion with three questions:
1. **Store location.** Options:
   - `~/.principles/store` (description: "the default");
   - `Somewhere else` (description: "type the path in Other").
2. **Version the store with git?** Options:
   - `Yes, git init it` (description: "you can push it anywhere later");
   - `No git`.
3. **Make `principles` a terminal command?** Options:
   - `Yes, link it` (description: `adds a symlink at ~/.local/bin/principles`);
   - `No`.

Then:
- Run `principles init --store <chosen path>`, adding `--git` if they chose git. If `ok` is false, show `errors[0].message` and `hint`, and stop.
- If they chose the link: run `mkdir -p ~/.local/bin` and then `ln -s ${CLAUDE_PLUGIN_ROOT}/principles ~/.local/bin/principles`. If the link already exists, say so and leave it.

## 3b. Let the CLI run without a prompt each time

Outside a skill, every `principles` command asks for Bash permission. Ask, with AskUserQuestion: "Allow the principles CLI to run without asking each time?" Options:
- `Allow it, in all projects` (description: `adds Bash(${CLAUDE_PLUGIN_ROOT}/principles *) to ~/.claude/settings.json`)
- `Allow it, in this project only` (description: "adds the same rule to .claude/settings.local.json here")
- `Keep asking`
- `Something else`

If they pick one of the allow options:
1. Read the target settings file, if it exists.
2. Add the exact string `Bash(${CLAUDE_PLUGIN_ROOT}/principles *)` to `permissions.allow`, keeping everything else in the file unchanged.
3. Write the file back.
4. Tell them that a plugin update changes this path, so the rule may need refreshing after an update.

## 4. Autonomy settings

Run `principles settings show`. Explain that the defaults (the `hands-on` profile) ask the most and act the least on their own.

Use AskUserQuestion: "Keep the hands-on defaults, or change some?"
- `Keep the defaults`
- `Change some` (description: "pick which in the next question")

If they chose `Change some`, ask a multi-select question listing these settings, each with its current value in the description: `ask.policy`, `ask.headless`, `checkpoint.review`, `checkpoint.unreviewed_at_session_end`, `maturity.promotion`. For each one they pick, ask for the value: the options are its allowed values. Then run `principles settings set <key> <value> --approved`.

Then tell them these values are model defaults and ask whether each one is right (one question each, multi-select not needed):
- `maturity.thresholds.tested.confirmed_uses` (3)
- `maturity.thresholds.stable.confirmed_uses` (10)
- `maturity.thresholds.stable.sessions` (3)
- `strength.firming` (`at_stable`)
- `inject.prompt_min_score` (2.5)

The options for each are: `Keep <value>`, plus one or two alternatives. Never mark one (Recommended). Run `principles settings set <key> <value> --approved` for each change.

## 5. Import principles they already wrote down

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

If the source listed open questions or checks (for example, "P-G's rationale" or "ask why behind R6"), ask about each one now, as a Principle check (`principles:new` skill).

## 7. Done

Run `principles render index --human` and show it. Say that from now on principles are injected at the start of each session, and that you'll ask when something new comes up.

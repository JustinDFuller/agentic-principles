---
description: "Find out, word and record one of the user's principles. Use when the user corrects you, states a preference (\"always\", \"never\", \"I prefer\"), when a choice depends on values or taste, when your default may differ from what the user considers good, when the principles gate returns action elicit, or when the user asks to record or change a principle."
argument-hint: "[what the principle is about]"
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles gate *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles principle revise *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles term draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles case draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles commit *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles draft discard *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles search *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles show *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles status *)", "AskUserQuestion", "Read"]
---

Find out, word and record one of the user's principles. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below. Every command prints one JSON object. Read `ok`, `data`, `errors[0].code` and `next[]`, and follow `next[]`.

**Session tag:** use the tag from the line `Session: S-…` in your context. If there is no such line, use `S-0000000`.

**Setup check:** run `principles status`. If `data.initialized` is false:
- **The user ran `/principles:new` or asked to record a principle:** tell them agentic-principles isn't set up yet, and ask whether to start `/principles:onboard` now. Stop until they answer.
- **You chose this skill yourself:** say once, in one sentence, that principles can't be recorded until `/principles:onboard` is run. Then continue the user's task without recording anything.

## 1. Gate

If you already ran `principles gate` for this situation in this turn, use that result. Otherwise run it:
```
principles gate --trigger <correction|preference|fork|default_mismatch|boundary> --session <S-tag> [--kind-guess principle|requirement] [--headless] <<'EOF'
<the situation in one or two sentences, then the user's exact words in quotes>
EOF
```
- Use `--kind-guess requirement` when the candidate is specific to this project or feature (an expectation, not a general belief).
- Use `--headless` when the AskUserQuestion tool is not available to you.

Branch on `data.action`:
- `apply_existing`: put `data.matches[0].cite` in your reply where you apply it. Stop; there's nothing to record.
- `route_requirement`: follow `next[]`. Never write to a plan or spec file without the user's yes. Stop.
- `none`: if `data.reason` is `rejected before`, don't propose it again. Stop.
- `resolve`: use the `principles:resolve` skill with `data.resolve`. Stop.
- `elicit` with `data.mode: compare`: (1) compare the user's words with the cite in `data.matches[0].cite`; (2) if they agree, cite it as shown and record nothing new, then stop; (3) if they differ, this is a revision: draft it with `principles principle revise <data.target> --expected-version <data.target_version>` (§3), then ask (§4). The ask-at-end rule below still applies.
- `elicit`: continue. If `data.halt` is true, you will still draft (§2–3), but in §4 output the question as your final message and do nothing else.
  If data.ask_at_end is true, do what the user explicitly asked, record nothing, and end your reply with the Principle check (§4, headless form).

## 2. Hypothesis

Write the principle you think the user holds:
- **statement:** one sentence, at most 200 characters, describing how things should generally be done, not this task. Use `should` or `prefer` wording. Leave out "always", "never" and "must", even if the user used them: new principles start soft, and the user's exact words are kept as a quote.
- **rationale:** starts with "Because", and gives the belief behind it in the user's terms.
- **applies_when.summary:** the kind of situation it governs. Also `tags` (lowercase-with-hyphens) and `keywords` (phrases likely to appear when it applies).
- **quotes:** the user's exact words that led here.

**Check for ambiguous words.** List the load-bearing words in the statement that could be read more than one way. For each one, run `principles search "<word>" --kind term`.
- **A matching term exists:** add its id to `terms`.
- **No term matches:** draft one with `principles term draft --session <S-tag>` (stdin: `term`, `definition`, `includes`, `excludes`). Ask about the term first, in its own question, with its card shown. Once the user approves it, run `principles commit <D-token> --approved`. Then draft the principle (§3) with the term's `T-` id in `terms`. A `D-` token in `terms` is refused with `E_INVALID`.

## 3. Drafts

Draft the hypothesis:
```
principles principle draft --session <S-tag> --model <your model id> <<'EOF'
statement: "..."
rationale: "Because ..."
applies_when:
  summary: "..."
  tags: [tag-one]
  keywords: [phrase one]
terms: [T-XXXXXXX]
quotes:
  - text: "<the user's exact words>"
EOF
```
For `data.mode: revise`, run `principles principle revise <data.target> --expected-version <data.target_version>` instead, with only the changed fields on stdin.

If `errors[0].code` is:
- `E_FIRM_TOO_EARLY`: soften the wording and draft again. Use `--firm-reason "<their reason>"` only if the user explicitly said they want it firm now.
- `E_INVALID`: fix the named `field` using `hint`, and draft again once.

Then draft one or two other options, each as its own draft, so each one has a card:
- an **alternative** (a different emphasis, or the opposite belief);
- a **narrower** version (the same belief, limited to the situations where you are most confident it applies).

If `data.similar` is not empty, replace the alternative with the option `Refine P-… instead`. That option needs no draft.

## 4. Ask now

Use AskUserQuestion with one question:
- **question:** starts with `Principle check:`, then the concrete situation in one sentence.
- **header:** `Principle`.
- **options (at most 4):**
  1. your hypothesis;
  2. the alternative (or `Refine P-… instead`);
  3. the narrower version, or `It's a requirement` when the candidate could be specific to this project;
  4. `Just this case`.

  Each option with a draft has `preview` set to that draft's `data.card`, exactly as given. Labels are 1–5 words.
- **(Recommended):** follow the recommend line in `next[]` from the draft or revise command.

**No AskUserQuestion, or `data.halt` is true:** end your reply with `Principle check:`, the situation, each draft's `data.card` pasted verbatim in a code block, and numbered options. Do nothing after that.

## 5. Answer

- **They picked a card:** follow the confirm line in `next[]` from the draft or revise command. Once it's satisfied, run `principles commit <that D-token> --approved`. If they added a note, add `--approval-quote "<their note>"`. Paste `data.message` verbatim.
- **Their note changes the wording:** draft again with the change (§3) and ask again with the new card. Never commit wording they haven't seen.
- **`Refine P-… instead`:** run `principles show <id>`, then `principles principle revise <id> --expected-version <version>` with the change, and ask again with the revised card.
- **`It's a requirement`:** follow `route_requirement` from §1: offer to add it to the plan or spec, then ask once why they want it.
- **`Just this case`:** record the rejection (the user's choice approves this record):
  ```
  principles case draft --session <S-tag> <<'EOF'
  situation: "<the situation>"
  principles: []
  decision: "Rejected candidate: <your hypothesis statement>"
  outcome: rejected
  EOF
  ```
  Then run `principles commit <D-token> --approved`.

Then run `principles draft discard <D-token>` for every draft from this question that wasn't committed.

## 6. Notes

Read any note the user added to their answer. Each refinement, edge case or "this should be configurable" in a note is a new candidate. Go back to §1 for each one, using `--trigger boundary`.

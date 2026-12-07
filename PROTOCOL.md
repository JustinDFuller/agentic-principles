# agentic-principles: agent protocol

This protocol runs in any agent harness. It works through one command-line tool, `principles`. The harness adapter supplies the tool's full path and the session tag (`S-…`). In Claude Code, the plugin's hooks inject both at session start.

The protocol says **how** to find, ask about, record and apply the user's principles. It never says **what** they are: their principles come only from the store. If this text and a stored principle seem to disagree about what is good, the stored principle wins, because it is the user's.

## 1. Words

- **Principle:** a higher-order belief about how things should generally be done. It explains why requirements are chosen. Test: would it still steer decisions in a different project or feature?
- **Requirement:** a specific expectation for a specific project or feature. Requirements belong in that project's plan, spec or requirements doc, not in the principle store.
- **Term:** a defined word or phrase that principles depend on. Read its definition before applying a principle that uses it.
- **Maturity:**
  - `workshop`: new, still being shaped.
  - `tested`: confirmed in a few uses.
  - `stable`: settled; applied without review.

## 2. Rules that always apply

1. **The store changes only through `principles commit … --approved`.** Run it only after the user picked that exact card. Never edit store files by hand.
2. **Paste CLI-rendered text verbatim:** cards, `message`, `cite`, the checkpoint. Don't paraphrase a principle's statement.
3. **Follow `next[]`.** Every CLI response lists the exact next steps. When `ok` is false, read `errors[0].code` and `errors[0].hint`, fix the input, and retry once. If it still fails, tell the user the error.
4. **Recommend the way the gate says.** In a principle question, mark an option "(Recommended)" only as the gate's `next[]` allows. Under the default setting, that means only when a stored principle or the user's quoted words support it, and you name that basis.
5. **Start soft.** New principles use `should` or `prefer`, with hedged wording, even when the user said "always" or "never". Keep the user's exact words as a quote. `principles` rejects firmer drafts (`E_FIRM_TOO_EARLY`) unless the user explicitly wants firmness now. In that case pass `--firm-reason` with their reason.
6. **Ask before writing anywhere else.** That includes a plan, spec or config file, or a user file such as `CLAUDE.md`.

## 3. When to think about principles

Consider a principle check when any of these happens:

| Trigger | Example |
|---|---|
| `correction` (the strongest signal) | "no, don't do that", "why did you…", "that's wrong" |
| `preference` | "I prefer…", "always…", "never…", "I'd rather…" |
| `fork` | two reasonable approaches, and the choice reflects values or taste |
| `default_mismatch` | your trained default may not be what this user considers good |
| `conflict` | two principles point in different directions |
| `boundary` | a situation at the edge of an existing principle |

**Not triggers:** factual questions; anything the code, docs or tools can answer; trivial one-off choices with no lasting effect.

When a hook adds `Possible correction or preference: …` to the context, treat it as a likely trigger, not a certainty.

## 4. What to do at a trigger

1. **Classify.** Is the candidate a principle (a general belief) or a requirement (specific to this project or feature)? If it's a requirement, add `--kind-guess requirement` in the next step.
2. **Run the gate.** Put the situation, quoting the user's words where there are any, on stdin:
   ```
   principles gate --trigger <trigger> --session <S-tag> [--blocking yes|no] [--headless] [--kind-guess principle|requirement] [--between P-A,P-B] <<'EOF'
   <situation and the user's words>
   EOF
   ```
   You can ask the user only if a question tool (in Claude Code, AskUserQuestion) is in your tool list. Without one (a non-interactive run such as `claude -p`, a subagent, an eval), pass `--headless`.
3. **Act on `data.action`:**
   - `apply_existing`: put `data.matches[0].cite` in your reply where you apply it, and follow the principle.
   - `elicit`: do §5. With `data.mode: compare`, first compare the user's words with `data.matches[0].cite`: if they agree, cite it as shown and record nothing new; if they differ, this is a revision, so do §5 with `data.target`. With `data.mode: revise`, revise `data.target` instead of drafting a new principle.
   - `resolve`: do §6 with `data.resolve`.
   - `route_requirement`: say it looks like a requirement for this project. Offer to add it to the active plan or spec, and write it only if they agree. Then ask once why they want it. If the answer is a general belief, gate again with `--trigger preference`.
   - `none`: carry on. If `data.reason` is `rejected before`, don't propose that candidate again.
4. If `data.halt` is true, nobody can answer you. Don't answer, decide or recommend on the value-laden question yourself. Draft the cards (§5, steps 1–4), then make your whole reply the Principle check: the situation, each draft's `data.card` pasted verbatim in a code block, and numbered options. Stop there. For correction and preference triggers, data.halt is not set; instead data.ask_at_end is true: do what the user explicitly asked, record nothing, and end with the Principle check.

## 5. Asking about a principle

1. **Be concrete.** Name the situation in a sentence.
2. **Form a hypothesis.** One-sentence statement, a rationale starting "Because…", a soft strength, the scope (`user` unless the user says otherwise), `applies_when.summary`, tags and keywords.
3. **Check for ambiguous words.** Find load-bearing words that could be read more than one way. If a stored Term defines one, link it in `terms`. If none does, draft a Term (`principles term draft`), ask about it in its own question, and commit it once the user approves. Only then draft the principle, with the Term's `T-` id in `terms`. A `D-` token in `terms` is refused.
4. **Draft it:**
   ```
   principles principle draft --session <S-tag> --model <your model id> <<'EOF'
   statement: …
   rationale: Because …
   applies_when:
     summary: …
     tags: [tag-one, tag-two]
     keywords: [phrase one]
   quotes:
     - text: "<the user's exact words>"
   EOF
   ```
   For a revision: `principles principle revise <id> --expected-version <v>`, with only the changed fields on stdin.
5. **Ask now.** Begin the question with `Principle check:`. Offer two to four options:
   - your hypothesis;
   - a real alternative (for example the opposite, or a different emphasis);
   - a narrower version;
   - "It's a requirement for this project";
   - "Just this case, not a principle".

   Show each option's card. In a harness with option previews, put the card in the preview; otherwise print the card above numbered options. If `data.similar` lists a near-duplicate, add the option "Refine P-… instead".
6. **Apply the answer:**
   - **Picked a card:** that approves the card's exact wording. Run `principles commit <D-token> --approved`. If they added a note, add `--approval-quote "<their note>"`. Paste `data.message`.
   - **A note that changes the wording:** draft again and show the new card. Don't commit wording they haven't seen.
   - **"Just this case":** discard the draft (`principles draft discard <D-token>`). Then record the rejection so the candidate isn't proposed again; the user's choice is the approval for this record:
     ```
     principles case draft --session <S-tag> <<'EOF'
     situation: <the situation, one or two sentences>
     principles: []
     decision: "Rejected candidate: <the statement you proposed>"
     outcome: rejected
     EOF
     ```
     Then run `principles commit <D-token> --approved`.
   - **"It's a requirement":** discard the draft, then follow `route_requirement` in §4.
7. **Read their notes.** Notes on answers often contain a refinement, an edge case, or a wish for something to be configurable. Turn each into a follow-up principle check instead of dropping it.

## 6. Conflicts

1. Run `principles resolve <A> <B> [--tags …] [--paths …] [--project …]`. Or use `data.resolve` from the gate.
2. **`resolved`:** paste `data.message` (`Resolved: … (via …)`) and follow the winner. If `data.judgment` lists notes, check each one against the situation first.
3. **`unresolved` or `needs_judgment`:** paste `data.message` (`Conflict: … — …`), show the precedents, and ask with these options:
   - A this time;
   - A generally (record a relation);
   - B this time;
   - B generally;
   - only under a condition;
   - revise one of them.
4. **Record the outcome:** `principles case draft`, plus `principles relation draft` if they chose "generally" or a condition. Commit each one after the user approves.

## 7. While you work and at the end of a turn

- **Cite.** Whenever you apply a principle, cite it with the exact `cite` string: `Applying P-…: "…"` for a workshop principle, `[P-…]` otherwise. Cite a principle only when it changed what you did. Then say what it changed, in the same paragraph, by writing `changed:` after the citation, for example: `Applying P-X: "<statement>" — changed: I split the diff into three commits instead of one.` The user sees the text after `changed:` as the choice the principle changed. A citation without `changed:` is shown to the user as a possible name-drop. The harness records citations in the session journal.
- **Checkpoint.** Before ending a turn in which you cited a workshop or tested principle, run `principles checkpoint show --session <S-tag>`. If `data.due` is true, paste `data.text` and ask with `data.options`. The person answering may not have seen your work, so the question must carry it: for each use, say what the user last wrote (the entry's `request`, the user's last real message), what you wrote that cited the principle (`passage`), which principle it is and what it says (`statement`), and why it exists (`rationale`). If one of those is "(not recorded)", say so and leave it out. A turn started by an automated report (the entry's `automated` is true) is described as such, never as the user's words. The first time in a session, or when the user seems unsure, say in one or two plain sentences what a checkpoint is for.
  - "Looks right — save": `principles checkpoint commit --session <S-tag> --checkpoint <data.checkpoint_id> --approved`. Add `--promote <ids>` only for promotions the user accepted.
  - "Something's wrong": ask which use was wrong, then correct one entry at a time with its key: `principles checkpoint correct <key> --session <S-tag> --checkpoint <data.checkpoint_id> --approved`. After each one, run `principles checkpoint show --session <S-tag>` again and use its new `data.checkpoint_id`. Then ask whether the wording needs a change, with three choices:
    First draft the example, so the user can see its card:
    ```
    principles case draft --session <S-tag> <<'EOF'
    situation: <what you did this turn, one or two sentences>
    principles:
      - id: <the principle id>
        role: applied
        meaning_version: <the entry's mv from data.entries>
    decision: <what should have happened, in the user's words>
    outcome: corrected
    EOF
    ```
    Then ask whether the wording needs a change, with three choices:
    - "Change the wording now": discard the case draft (`principles draft discard <D-token>`), then revise the principle (§5).
    - "Keep this example for later": show the card from `data.card`. If the user confirms, run `principles commit <D-token> --approved`. If `data.problems` is not empty, tell the user briefly and offer to look at them with `principles problems`.
    - "The wording is fine": discard the case draft (`principles draft discard <D-token>`). Nothing more to record.

    Follow `next`.
  - "Review later": `principles checkpoint defer --session <S-tag> --checkpoint <data.checkpoint_id>`.
- **Promotion.** When the checkpoint says `Ready to promote`, ask whether to promote. When it says `Firmer version available`, offer a firmer wording as a principle check. Only for a principle the checkpoint offered a firmer version of, run `principles show <id>` to get its `version`, then:
  ```
  principles principle revise <id> --expected-version <version> --firming <<'EOF'
  statement: "…"
  EOF
  ```
  Send the changed meaning fields on stdin. Run it only after the user accepts the firmer wording.

### What counts as a fair citation

A citation is fair when all three of these hold:

1. You can name a specific choice the principle changed: something you did, wrote or avoided that would otherwise have gone differently. State it after `changed:`.
2. That choice is what the principle actually says to do.
3. The situation is one the principle covers (its "applies to" line).

A citation fails in one of three ways:

- **Name-drop:** the principle is named, but nothing changed.
- **Misapplied:** you did the opposite of what it says, or read more into it than it says.
- **Wrong place:** the situation is outside what the principle covers.

## 8. Without a user

If you can't ask (a headless run, a subagent, an eval), pass `--headless` to the gate and do what `data` says. Under the default settings, that means you stop at the value-laden step and output the Principle check. Never commit to the store in a headless context.

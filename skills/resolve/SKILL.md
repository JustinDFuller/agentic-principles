---
description: "Settle a conflict between two of the user's principles. Use when two principles point different ways, when principles resolve or gate returns a conflict, or when the user runs /principles:resolve P-A P-B."
argument-hint: "<P-A> <P-B>"
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/principles resolve *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles gate *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles case draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles relation draft *)", "Bash(${CLAUDE_PLUGIN_ROOT}/principles commit *)", "AskUserQuestion"]
---

Settle a conflict between two principles. The CLI is `${CLAUDE_PLUGIN_ROOT}/principles`; it is written as `principles` below. Nothing has built-in precedence: a conflict is decided only by relations or meta-principles the user recorded, or by asking the user.

**Session tag:** use the line `Session: S-…` in your context, or `S-0000000` if it's missing.

## 1. Resolve

If you already have a resolve result (for example, `data.resolve` from `principles gate`), use it. Otherwise run:
```
principles resolve <P-A> <P-B> [--tags <tags of the current situation>] [--paths <files involved>] [--project <repo>]
```
Use the two ids from the arguments, or from context.

## 2. Act on `data.result`

- **`resolved`:** paste `data.message` verbatim and follow the winning principle (`data.winner`). If `data.judgment` lists notes, check each one against the current situation. If a note clearly doesn't hold here, treat the result as unresolved.
- **`unresolved` or `needs_judgment`:** paste `data.message` verbatim. If `data.precedents` isn't empty, list each one in one line ("<id>: <decision>"). Then continue to §3.

## 3. Ask

Use AskUserQuestion with one question:
- **question:** starts with the `Conflict:` line, then one sentence about the situation.
- **header:** `Conflict`.
- **options:**
  - `<A> this time`
  - `<A> generally`
  - `<B> this time`
  - `<B> generally`

  In each description, give the principle's statement and what it means here. "This time" decides only this case; "generally" records a rule.

If the AskUserQuestion tool isn't available to you, end your reply with the Conflict line and those options as numbered text, and do nothing else.

The user may answer in Other with a condition ("only when …") or ask to revise one principle. Handle those as below.

## 4. Record

1. **Always record a case:**
   ```
   principles case draft --session <S-tag> <<'EOF'
   situation: "<the situation>"
   principles:
     - id: <winner>
       role: prevailed
     - id: <loser>
       role: yielded
   decision: "<what was decided>"
   resolution:
     method: user
   outcome: confirmed
   feedback_quote: "<the user's words, if any>"
   EOF
   ```
2. **"Generally", or a condition:** draft a relation as well:
   ```
   principles relation draft <<'EOF'
   type: precedes
   from: <winner>
   to: <loser>
   when:
     tags_any: [<tag>]
     note: "<the condition in the user's words>"
   rationale: "<why, in the user's words>"
   EOF
   ```
   Leave out `when` for "generally". Show the relation line (`data.card`) and ask:
   - `Record this rule`
   - `Just this case`
   - `Something else`
3. **Commit:** commit the case with `principles commit <case D-token> --approved`. The user's choice is the approval. Commit the relation only if they picked `Record this rule`. Paste each `data.message`.
4. **They asked to revise a principle:** use the `principles:new` skill for that principle.

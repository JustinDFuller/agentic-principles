# Store and file format

The store is yours: plain files you can read, edit and keep in git. `principles doctor` checks hand edits and reports anything it can't read.

## Layout

```
~/.principles/
  config.yaml                         profile, settings, sources
  store/
    SOURCE.yaml                       store id, scope, format version
    principles/P-XXXXXXX--slug.md     one file per principle
    terms/T-XXXXXXX--slug.md
    relations/R-XXXXXXX.md
    cases/YYYY/MM/C-XXXXXXX.md
    ledger/YYYY-MM.jsonl              confirmed uses, for maturity
```

Each record is a markdown file: YAML front matter between `---` lines, then optional notes for yourself. The notes are never shown to the agent.
- The `id` in the front matter is the record's identity. The slug in the filename is only there to help you find it.
- The CLI writes keys in a fixed order, so diffs stay small.

Working files that aren't yours to manage live outside the store:
- drafts, the session journal and session state: `${XDG_STATE_HOME:-~/.local/state}/agentic-principles/`;
- the derived index: `${XDG_CACHE_HOME:-~/.cache}/agentic-principles/`.

Deleting either loses nothing you approved.

Files and folders whose names start with `.` (temporary files, `.DS_Store`, lock files) are ignored by the store and by bookkeeping scans.

## The YAML subset

Store files, `config.yaml` and everything piped into the CLI use a strict subset of YAML. That way they parse the same in this tool and in any YAML editor, with no third-party parser.

**Supported:**
- block mappings and block lists, indented with spaces;
- a list directly under its key at the same indent (`key:` then `- item`);
- single-line flow lists of scalars on input, such as `tags: [code, "a b"]`. The writer always writes block lists;
- plain, double-quoted (`\" \\ \n \t \r \uXXXX`) and single-quoted (`''`) strings;
- integers, `true`, `false`, `null` and `~`;
- literal blocks `|` and `|-`;
- the empty collections `[]` and `{}`;
- full-line comments (ignored, and not kept when the CLI rewrites a file).

**Rejected with `E_YAML` and a line number, never misread:**
- flow mappings and nested flow collections;
- anchors, aliases and tags;
- folded `>` blocks;
- tabs in indentation;
- duplicate keys;
- inline comments;
- unquoted values containing `: ` or ` #`, or words YAML readers disagree on (`yes`, `no`, `on`, `off`);
- quoted strings that span lines;
- raw U+2028 and U+2029 characters, anywhere in the file. Write them as `\u2028` and `\u2029`; the writer always escapes them.

## Example

```markdown
---
schema: "principles/principle@1"
id: P-7K3M9XQ
slug: delete-superseded-code-paths
kind: principle
status: active
scope:
  level: user
  key: local
statement: "Prefer deleting superseded code paths over hiding them behind feature flags."
rationale: "Because flags left in place become untested permanent branches."
strength: should
maturity: workshop
applies_when:
  summary: "Replacing or removing behavior in application code"
  tags:
    - code
meaning_version: 1
version: 1
provenance:
  origin: elicited
  origin_store: st_5WQ2M8RA
  quotes:
    - text: "no, just delete the old one, I don't want flags lying around"
      at: "2026-11-02T15:04:00Z"
history:
  - version: 1
    meaning_version: 1
    at: "2026-11-02T15:06:12Z"
    change: created
    summary: Created
created_at: "2026-11-02T15:06:12Z"
updated_at: "2026-11-02T15:06:12Z"
---
Notes for yourself go here.
```

# Align the codebase with the architecture principles in CLAUDE.md

## Context

v1 was built before your `~/.claude/CLAUDE.md` stated your architecture principles. The code breaks several of them:

- **Comments:** about 280 comment lines across `src/` and `test/`.
- **Bash:** a bash script, `scripts/run-evals.sh`.
- **Layout:** a flat `src/core/` folder that holds 20 unrelated modules.
- **Fallbacks:** a few places quietly skip a broken record or a failed step instead of reporting it.

This pass fixes that. It changes no product behavior except where an invariant violation used to be swallowed; those are now reported.

## Changes

### 1. Domain-driven layout

Each domain gets a named home, and `docs/architecture.md` records the layout and the invariants.

| Domain | Folder | Was |
|---|---|---|
| Foundation (errors, clock, atomic writes, the YAML subset) | `src/foundation/` | `src/core/{errors,clock,atomic,yaml}.ts` |
| Records (ids, schemas for principle, term, relation, case) | `src/records/` | `src/core/{ids,model}.ts` (model becomes schema) |
| Store (sources, registry, backends) | `src/store/` | `src/core/{registry,config}.ts`, `src/backends/` |
| Drafts (two-step writes, near-duplicates, slugs) | `src/drafts/` | `src/core/{drafts,similar}.ts` |
| Gate (what to do at a trigger) | `src/gate/` | `src/core/gate.ts` |
| Conflicts (resolution from recorded rules) | `src/conflicts/` | `src/core/resolve.ts` |
| Retrieval (scoring, relevant principles, pairs) | `src/retrieval/` | `src/core/retrieve.ts` |
| Checkpoints (journal, checkpoint, maturity) | `src/checkpoints/` | `src/core/{journal,checkpoint,maturity}.ts` |
| Sessions | `src/sessions/` | `src/core/sessions.ts` |
| Settings and profiles | `src/settings/` | `src/core/settings.ts` |
| Vocabulary (user-facing and agent-facing text) | `src/vocabulary/` | `src/core/{vocabulary,protocol-card}.ts` |
| CLI | `src/cli/` | unchanged |
| Claude Code adapter | `src/adapters/claude-code/` | unchanged |

Tests mirror this layout.

### 2. Invariant protection

- **Each domain names its invariants** in `docs/architecture.md`.
- **The store checks its invariants once, when the registry opens:**
  - every record parses and validates;
  - no id refers to unrelated records in two sources;
  - every reference resolves (terms, relation endpoints, successors).

  A violation stops the command with `E_STORE_INVARIANT`, which lists each broken file and points to `principles doctor`. This replaces three things:
  - returning invalid records marked `valid: false` for callers to skip;
  - turning collisions into warnings during listing;
  - skipping a principle pair whose resolution throws.
- **`doctor` is the one command that runs against a broken store**, because it exists to report and repair.
- **Hooks still never block a session.** A hook that hits an error no longer exits silently. It prints one `systemMessage` naming the violation and the fix, so you see it. Not being set up is a normal state, not a violation, and stays silent after the startup notice.
- **The Stop hook's fallback reason is removed.** If the checkpoint can't be rendered, that's an invariant violation, and it's reported the same way.

### 3. No comments

Every comment is removed from `src/` and `test/`, with one exception: the `principles` launcher keeps a single line saying why it's plain JavaScript that parses as either CommonJS or ESM. The YAML subset's supported and rejected forms move from the `yaml.ts` header to `docs/file-format.md`, along with the store layout.

### 4. No bash

- `scripts/run-evals.sh` becomes `scripts/run-evals.ts`.
- The eval cases' `scaffold.sh` files stay. `claude plugin eval` requires a Bash scaffold script, so each one is just a shebang plus one line that runs the TypeScript fixture builder.

### 5. Black-box tests

A Sonnet reviewer lists the tests that assert internal details, for example:
- spying on a backend's calls;
- reading session or journal files directly instead of going through `principles pending` or `checkpoint show`.

Each one is rewritten to check inputs and outputs through public interfaces: the CLI, hook stdin and stdout, the store files that users edit, and module exports. The store's file layout is a user-facing contract (you edit those files and keep them in git), so tests may assert it.

### 6. Review

An adversarial review by the GPT panel follows (Sol, Terra and Luna; Sol alone in rounds 4–5; at most five rounds). Sonnet checks each finding before Haiku fixes it.

## Verification

After each step:
- `npm run typecheck` and `npm test` pass;
- the hook benchmark's prompt p95 stays under 150ms;
- `grep` finds no comments outside the launcher exception, and no `.sh` outside `evals/*/scaffold.sh`.

Each verified step is committed and pushed.

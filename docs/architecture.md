# Architecture

agentic-principles finds out a user's principles, stores them, and gives them to an agent so it works from them instead of its trained defaults. The design and the reasons behind it are in [`plans/`](../plans/). This page says where each part lives and which invariants protect it.

## Where things live

| Domain | Folder | What it is |
|---|---|---|
| Foundation | `src/foundation/` | Errors with stable codes, the clock, atomic file writes, and the strict YAML subset used for every file and every stdin. |
| Records | `src/records/` | The four record kinds (principle, term, relation, case), their ids, their schemas and validation, and the check for wording that's too firm. |
| Store | `src/store/` | Sources and the registry that composes them, config loading, and the backends: `files` (canonical, human-editable) and `json-index` (derived, for speed). |
| Drafts | `src/drafts/` | Two-step writes (draft, then commit with the user's approval), near-duplicate detection, and slugs. |
| Gate | `src/gate/` | What the agent should do at a trigger: apply, elicit, resolve, route a requirement, or nothing. The user's settings are applied here. |
| Conflicts | `src/conflicts/` | Resolution of two principles from recorded relations and meta-principles only. |
| Retrieval | `src/retrieval/` | Scoring principles against text, choosing what to inject for a prompt, and resolving pairs of injected principles. |
| Checkpoints | `src/checkpoints/` | The session journal of principles applied, the checkpoint the user reviews, and maturity computed from confirmed uses. |
| Sessions | `src/sessions/` | Per-session state: turn, injected principles, attended or not, open conflicts. |
| Settings | `src/settings/` | Profiles (`hands-on`) and validated overrides. |
| Vocabulary | `src/vocabulary/` | Every sentence a user or agent reads: cards, legend, checkpoint, markers, the protocol card, hook reasons. |
| CLI | `src/cli/` | `principles …`: one JSON envelope per command, stable exit codes. The only writer of the store. |
| Claude Code adapter | `src/adapters/claude-code/` | Hook translators: Claude Code hook JSON in, CLI behavior, Claude Code hook JSON out. |

Outside `src/`:
- `PROTOCOL.md`: the protocol in plain prose, for any harness.
- `skills/` and `hooks/hooks.json`: the Claude Code plugin.
- `evals/`: behavior tests run against real models.
- `scripts/`: the benchmark and the eval runner.

**Dependencies point one way**, from the edges inward: adapter → CLI → feature domains → store → records → foundation. Every feature domain reads its text from vocabulary, and nothing below the CLI prints.

## Invariants

Each command checks its invariants before it does anything else. A violation stops the command with a stable error code and a message that says exactly what is wrong and how to fix it. Nothing falls back or quietly skips.

### Store
Checked when the registry opens:
- `config.yaml` exists and is valid. Otherwise `E_NOT_INITIALIZED` or `E_INVALID`.
- Every trusted source's path exists and has a `SOURCE.yaml`.
- Every record file parses and passes its schema.
- No id names unrelated records in two sources. The same lineage (same `origin_store` and `created_at`) is a copy, not a collision.
- Every reference resolves: a principle's terms, a relation's endpoints, and successors.
- `SOURCE.yaml` has the source schema, a store id, format version 1, a valid scope and a timestamp (`INVALID_SOURCE`).
- Following `successor.id` from any record ends within 5 hops without revisiting a record (`SUCCESSOR_CYCLE`).
- Every non-empty line of `ledger/*.jsonl` is a JSON event with a string `at` and `id`, a number `mv` and a known `outcome` (`LEDGER_DAMAGED`).

- An index file, if present, parses. A stale index is normal and is rebuilt; a damaged one is a violation.

A violation stops the command with `E_STORE_INVARIANT`, listing each broken file.
- `principles doctor` and `principles status` still run on a broken store, because their job is to report. doctor also repairs what it can.
- A store root or record directory that is a symbolic link is a `SYMLINKED_DIRECTORY` warning from doctor. Nothing else changes.
- A failure to read or write the index is `E_INDEX`, and the fix is to delete the index file; it is rebuilt from the store.

### Bookkeeping files
- Session files, journal lines and draft files parse.
- The drafts directory holds only `D-XXXXXXX.json` files.

They're checked when a command reads them (a session file when that session is used, the drafts directory when drafts are listed or committed), not when the store opens. A violation is `E_STATE_DAMAGED`, naming the file. These files hold only internal bookkeeping, so the fix is to delete the file.

### Records
- Ids are a kind prefix plus 7 Crockford base32 characters, and never encode scope.
- A statement is one sentence of at most 200 characters.
- A rationale starts with "Because".
- A `workshop` principle has no `must` and no absolute words, unless the draft carried `--firm-reason`.

### Setup
- `init --git` checks that git runs before it creates anything.

### Drafts
- A token exists, hasn't expired, and was created by this CLI.
- Flags that don't apply to a draft's kind, such as `--approval-quote` on a case, are usage errors, not ignored.
- `commit` requires `--approved`. Without it: `E_NEEDS_USER`.
- A revision commits only if the record is still at the version it was drafted from. Otherwise `E_VERSION_CONFLICT`.
- A write never replaces another record's file. If the target file's `id` differs or the file doesn't parse, the write fails with `E_STORE_INVARIANT` and writes nothing.
- A commit or checkpoint write holds the store's commit lock (`<state>/locks/<store id>.lock`) for the whole operation, and re-reads the store after taking it. A lock whose process is gone is removed. A lock held by a live process fails with `E_LOCKED` after 5 seconds.
- Each draft is re-checked at commit: its entity is validated with the final id and timestamps, and firmness is checked unless `--firm-reason` was given.
- A merge commits only while its target is still active, and a retire or merge only while its record is still active. Otherwise `E_INVALID`.
- No commits from unattended sessions. A draft or checkpoint in a session recorded as unattended fails with `E_NEEDS_USER`.
- A draft file is read only if its token equals its file name and its fields have the expected types. Otherwise `E_STATE_DAMAGED`.

### Conflicts
- Precedence comes only from recorded relations and meta-principles.
- With no applicable rule, the result is `unresolved` and the user decides. No default, scope order or strength order is assumed.

### Checkpoints
- Every id the agent cites is an active principle. If one isn't, nothing is recorded, and the error names the ids.
- Every journal entry in a checkpoint still resolves to a principle.
- Each principle counts toward maturity at most once per session.
- A checkpoint counts as reviewed only after `checkpoint commit`, `correct` or `defer`. Running `checkpoint show` doesn't count.
- `commit`, `correct` and `defer` need `--checkpoint <id>`, the id from the `show` the user answered. A stale id is `E_VERSION_CONFLICT`.
- `correct` only applies to a principle in the checkpoint, and writes to the session that recorded the use.
- A `relation` whose endpoint changed meaning after it was recorded is stale. `resolve` returns `needs_judgment` (`stale_rule`) for it, and doctor warns `STALE_RELATION`.

### Claude Code adapter
- Hook stdin is valid hook JSON with a `session_id`.
- **Hooks never block a session for an error.** A violation prints one `systemMessage` that names it and the fix. Not being set up is a normal state: one notice at startup, then silence.
- **Whether a session is attended is decided by the adapter, from Claude Code's environment, not by the model.**

## A session, end to end

1. **SessionStart** records the session and whether it's attended. It injects the protocol card, the principle index, and anything pending from earlier sessions.
2. **UserPromptSubmit** injects the principles relevant to the prompt, a line for each pair of them (resolved by a recorded rule, or flagged as a conflict), and a cue when the prompt looks like a correction, a preference or a requirement.
3. **The agent** runs `principles gate` at a trigger, and follows `data.action` and `next[]`. It drafts and asks; the user approves; the agent commits.
4. **Stop** records the principles cited in the reply, then blocks once if a draft wasn't shown, a conflict wasn't raised, or a checkpoint is due and missing from the reply.
5. **SessionEnd** applies the user's policy to anything left unreviewed (by default, hold it for next time).

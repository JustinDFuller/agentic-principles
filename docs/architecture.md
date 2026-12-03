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

Files and folders whose names start with `.` (temporary files, `.DS_Store`, lock files) are ignored by the store and by bookkeeping scans.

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
- Everything in `ledger/` is a regular `.jsonl` file. Anything else (a directory, a symlink, another file type) is `LEDGER_DAMAGED`, naming it.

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
- Every store write holds that store's lock (see Locks), and re-reads the store after taking it.
- A commit writes ahead. Before it writes a record, it records `pending: {id, at}` in the draft file: the id it allocates (or the target id) and the time. Every record it writes uses `at` for `created_at` (a create) and `updated_at`. Then it marks the draft committed and clears `pending`. A draft with `pending` never expires.
- A retry of a draft with `pending` checks whether its write landed first, and marks the draft committed without writing again if it did. For a create, a record with `pending.id` and `created_at` equal to `pending.at`. For a revise, retire or merge, the target's `updated_at` equal to `pending.at`. Otherwise the commit runs as normal, with its version check.
- Each draft is re-checked at commit: its entity is validated with the final id and timestamps, and firmness is checked unless `--firm-reason` was given.
- A merge commits only while its target is still active and has no successor, and a retire or merge only while its record is still active. Otherwise `E_INVALID`.
- A merge repoints its tombstones. At commit, every record whose successor is the merged principle X is moved to the target T (`successor.id`), with a history entry `successor moved to T by merging X`. X's own merge is written last, so a retry finds it only after the repoints. The draft's card lists those records (`Also points … at T, since they were merged into X`). Chains stay one hop.
- Unattended sessions cannot approve. `commit`, `checkpoint commit` and `checkpoint correct` fail with `E_NEEDS_USER` when `CLAUDE_CODE_SESSION_ATTENDED=0`, or when the draft's session, or `--session`, is recorded as unattended. `session-start` records attendance on every source, including resume and clear. The SessionEnd `commit` policy is not an approval and still runs.
- A draft file is read only if its token equals its file name and its fields have the expected types, including `pending`. Otherwise `E_STATE_DAMAGED`.

### Locks
Three lock files, each a regular file holding its owner's token:
- the store: `<store root>/.principles.lock`, one per store;
- the state: `<state dir>/.state.lock`, for the journal and the session files;
- the config: `<home>/.config.lock`, for `settings set`.

Which operation takes which lock:
- every store write (commit, `checkpoint commit`, `checkpoint correct`, ledger appends from the Stop hook, the SessionEnd commit policy, and `doctor --fix`) takes the store lock of each store it writes. Commits of a merge, and every checkpoint operation, take all primary stores' locks;
- journal and session reads-then-writes take the state lock;
- `settings set` takes the config lock.

Order: store locks in ascending store id, then the state lock. The config lock is never held with another.

- **Token:** `<host>:<pid>:<nonce>:<time>`. A lock is taken by writing its token to a temporary file next to it and hard-linking that file to the lock path, so a lock never exists half-written. A filesystem without hard links is `E_STORE_INVARIANT`.
- **Stale:** a lock is stale if its token doesn't parse, if its pid is gone on this host, or if it is more than 10 minutes old. Otherwise it is live.
- **Breaking:** a stale lock is removed under `<lock>.break`, which only breakers take. The breaker re-reads the lock and removes it only if it still holds the stale token. Holders never take the break lock.
- **Waiting:** a live lock is retried every 50 ms until the deadline. The deadline is 5 seconds, or 1 second in a hook. A timeout is `E_LOCKED`, naming the holder's pid and host when known, with the hint to delete the lock if no command is running.
- **Not a file:** a lock path that is a symlink or any other non-regular file is `E_STORE_INVARIANT`, at once.
- **Release:** removes the lock only if it still holds our token. Release never replaces the command's result or error.

The lock files are ignored by git. `init` writes `<store>/.gitignore` with `.principles.lock*`. If a store has a `.gitignore` without that line, doctor reports `LOCK_NOT_IGNORED` (warning, fixable), and `doctor --fix` appends it. Temporary and break files older than 10 minutes are `LOCK_LEFTOVER` (warning, fixable), and `doctor --fix` removes them.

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

## Accepted risks
- A recycled pid on the same host can hold a dead lock for up to 10 minutes, until it is stale by age.
- An index cache edited by hand is trusted while its fingerprint still matches.
- A process that can write the state directory can edit draft files directly, including `pending` and `committed`. Write-ahead protects against crashes, not against tampering.

## A session, end to end

1. **SessionStart** records the session and whether it's attended. It injects the protocol card, the principle index, and anything pending from earlier sessions.
2. **UserPromptSubmit** injects the principles relevant to the prompt, a line for each pair of them (resolved by a recorded rule, or flagged as a conflict), and a cue when the prompt looks like a correction, a preference or a requirement.
3. **The agent** runs `principles gate` at a trigger, and follows `data.action` and `next[]`. It drafts and asks; the user approves; the agent commits.
4. **Stop** records the principles cited in the reply, then blocks once if a draft wasn't shown, a conflict wasn't raised, or a checkpoint is due and missing from the reply.
5. **SessionEnd** applies the user's policy to anything left unreviewed (by default, hold it for next time).

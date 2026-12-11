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
| Problems | `src/problems/` | Recorded problems: examples of a principle applied wrongly, kept until the user decides. |
| Sessions | `src/sessions/` | Per-session state: turn, the user's last real message (`turn_request`), injected principles, attended or not, open conflicts. |
| Settings | `src/settings/` | Profiles (`hands-on`) and validated overrides. |
| Vocabulary | `src/vocabulary/` | Every sentence a user or agent reads: cards, legend, the how-it-works guide, onboarding settings questions, checkpoint, markers, the protocol card, hook reasons. |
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
- `principles doctor` and `principles status` still run on a broken store, because their job is to report. doctor also repairs what it can. When the store has invariant violations, both skip the stale-relation scan: doctor reports no `STALE_RELATION` issues, and status reports `stale_relations: null`.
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
- A meta-principle's card shows its resolver.
- A draft card for a merge shows the destination and the records it will move. Draft cards show the matching tags, keywords and paths, the examples, and, for a revise, which fields changed. Cards for merged principles show `Merged into:`.

### Setup
- `init --git` checks that git runs before it creates anything.

### Settings
- A numeric value must read back as a plain decimal. Values such as `1e-7` or very large numbers are `E_INVALID`.
- An integer setting must be a safe integer.

### Drafts
- A token exists, hasn't expired, and was created by this CLI.
- Flags that don't apply to a draft's kind, such as `--approval-quote` on a case, are usage errors, not ignored.
- `commit`, `checkpoint commit`, `checkpoint correct` and `settings set` require `--approved`. Without it: `E_NEEDS_USER`.
- A revision commits only if the record is still at the version it was drafted from. Otherwise `E_VERSION_CONFLICT`.
- A write never replaces another record's file. If the target file's `id` differs or the file doesn't parse, the write fails with `E_STORE_INVARIANT` and writes nothing.
- Every store write holds that store's lock (see Locks), and re-reads the store after taking it.
- A commit writes ahead. Before it writes a record, it records `pending: {id, at}` in the draft file: the id it allocates (or the target id) and the time. Every record it writes uses `at` for `created_at` (a create) and `updated_at`. Then it marks the draft committed and clears `pending`. A draft with `pending` never expires.
- The history entry a commit writes carries the draft token. A retry of a draft with `pending` decides that its write landed only by finding that token, and marks the draft committed without writing again if it did. A case has no history, so it is found by its reserved id and `created_at` equal to `pending.at`. Otherwise the commit runs as normal, with its version check.
- A draft with `pending` reserves the records it touches: its target and, for a merge, its merge destination. Another draft that touches one of them is refused with `E_VERSION_CONFLICT` until the interrupted draft is retried or abandoned. Only `draft discard <token> --abandon` discards a pending draft. Records it already moved stay moved.
- Each draft is re-checked at commit: its entity is validated with the final id and timestamps, and firmness is checked unless `--firm-reason` was given.
- A commit re-checks its references (a principle's terms, a relation's endpoints, a case's principles) under the lock, after it re-reads the store.
- A merge commits only while its target is still active and has no successor, and a retire or merge only while its record is still active. Otherwise `E_INVALID`.
- A merge repoints its tombstones. At commit, every record whose successor is the merged principle X is moved to the target T (`successor.id`), with a history entry `successor moved to T by merging X`. X's own merge is written last, so a retry finds it only after the repoints. The draft's card lists those records (`Also points … at T, since they were merged into X`), and the draft stores that same list. If more records were merged into X before commit, the commit is `E_VERSION_CONFLICT`. Chains stay one hop.
- Unattended sessions cannot approve. `commit`, `settings set`, `checkpoint commit` and `checkpoint correct` fail with `E_NEEDS_USER` when the environment says the session is unattended (`CLAUDE_CODE_SESSION_ATTENDED=0`, or `CLAUDE_CODE_ENTRYPOINT=sdk-cli` without `CLAUDE_CODE_SESSION_ATTENDED=1`), or when the draft's session, or `--session`, says `attended: false`. `session-start` records attendance on every source, including resume and clear. The SessionEnd `commit` policy is not an approval and still runs.
- Every draft card shows the draft's token.
- A draft file is read only if its token equals its file name and its fields have the expected types, including `pending`. Otherwise `E_STATE_DAMAGED`.
- A draft or revision refuses a line break, carriage return, U+2028 or U+2029 in the fields the agent reads (`when.note`, a term's `definition`, `includes`, `excludes` and `examples`, a principle's `rationale`, `exceptions`, `examples[].text` and `applies_when.summary`). It is `E_INVALID` naming the field. Records already on disk are read as they are; doctor warns `MULTILINE_TEXT`.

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
- **Breaking:** a stale lock is removed under `<lock>.break`, which only breakers take. The break lock is stale when its token doesn't parse, its pid is gone on this host, or it is more than 10 seconds old (it is held only for an instant). A stale break lock is removed only if it is unchanged since it was read, with no further lock. The breaker re-reads the stale lock and removes it only if it still holds the stale token. Holders never take the break lock.
- **Waiting:** a live lock is retried every 50 ms until the deadline. The deadline is 5 seconds for a command, 200 ms in the SessionEnd hook, and 1 second in the other hooks. A timeout is `E_LOCKED`, naming the holder's pid and host when known, with the hint to delete the lock if no command is running.
- **Not a file:** a lock path that is a symlink or any other non-regular file is `E_STORE_INVARIANT`, at once.
- **Release:** removes the lock only if it still holds our token. Release never replaces the command's result or error.

The lock files are ignored by git. `init` writes `<store>/.gitignore` with `.principles.lock*`. If a store has a `.gitignore` without that line, doctor reports `LOCK_NOT_IGNORED` (warning, fixable), and `doctor --fix` appends it. Temporary and break files older than 10 minutes are `LOCK_LEFTOVER` (warning, fixable), and `doctor --fix` removes them.

### Conflicts
- Precedence comes only from recorded relations and meta-principles.
- With no applicable rule, the result is `unresolved` and the user decides. No default, scope order or strength order is assumed.
- Conditions are compared by what they imply, with tags lowercased. A relation whose condition is narrower than another's wins over it. A `tension` applies only when its `when` holds or needs judgment, like `precedes`.
- A chain of `precedes`, an order between meta-principles, and a `refines` count only when their condition is known to hold in the current situation. A direct `precedes` or `tension` between the two principles also applies when its condition needs judgment, and its note is passed on.
- A relation whose endpoint, after following merges, is not an active principle (retired, superseded or moved) is ignored.

### Checkpoints
- Cited ids that aren't active principles under their own id (retired, or merged into another) are not recorded and are named in a system message. The other citations are still recorded. A use is never credited to a merge successor.
- Each ledger append rewrites the month file atomically, adding a missing final newline first.
- Every journal entry in a checkpoint still resolves to a principle. The journal records each cited principle's statement as it was when cited, and the checkpoint shows that statement. A journal entry missing a required field is `E_STATE_DAMAGED`.
- Each principle counts toward maturity at most once per session.
- A checkpoint counts as reviewed only after `checkpoint commit`, `correct` or `defer`. Running `checkpoint show` doesn't count.
- The checkpoint id is the first 12 hex characters of a hash over the entries (key, meaning version, status, statement hash), the promotions (with each promoted principle's meaning version) and the firming offers. The rendered text is not hashed. The text ends with a `Checkpoint <id>` line.
- `commit`, `correct` and `defer` need `--checkpoint <id>`, the id from the `show` the user answered. A stale id is `E_VERSION_CONFLICT`. Each one records the id it acted on in the session.
- An entry's key is `<session>:<principle>`. `correct` and `commit --except` take keys. A bare principle id works only when exactly one entry has it; otherwise `E_INVALID` lists the keys.
- `correct` only applies to an entry in the checkpoint, and writes to the session that recorded the use.
- `correct` writes its ledger event first. It resets maturity only for the exact record the use was journaled with: it must be active, at the same meaning version, and not a merge successor. It updates the journal last.
- A use is journaled with the meaning that was injected into the session, when it was injected. Otherwise it is journaled with the current record. The snapshot also holds its maturity and strength, and those decide whether the use is reviewed. A revision committed with `--session` replaces that session's snapshot of the principle, if the session had it injected, so a later use is journaled with the revised wording and meaning version. Other sessions keep the snapshot their agents saw.
- Each journal entry also records three pieces of context, all as one line of text cut to a fixed length: the user's last real message (`request`, taken from `turn_request` in the session), the paragraph of the reply that cited the principle (`passage`), and the principle's rationale (`rationale`). The checkpoint shows them with the use. They are not part of the checkpoint id. An automated prompt, such as a helper agent's report or a task notification (the markers are in the code), never replaces the user's last real message. A turn that such a prompt started is flagged `automated` on the entry. The checkpoint shows the user's message as `Your message:` and, for an automated turn, adds a `This turn:` line saying so. Entries journaled before this was added have none of them, and the checkpoint shows `(not recorded)`.
- Each journal entry also records `effect`: the text after `changed:` in the paragraph of the reply that cites the principle. The paragraph runs up to the next citation of another principle. It is one line, cut to 240 characters, and it needs at least 3 words. When the paragraph has no such text (no `changed:`, or a `changed:` that comes before the citation or in another paragraph), the checkpoint shows `(none stated: this may be a name-drop)`. Entries without a passage show `(not recorded)`. `effect` is not part of the checkpoint id.
- **A fair citation** has three parts: the citing agent can name a choice the principle changed; that choice is what the principle says to do; and the situation is one the principle covers. It fails as a name-drop (nothing changed), misapplied (the opposite of what it says, or more than it says), or wrong place (outside its coverage). The checkpoint shows the effect so the user can check the first part. Nothing judges the citation automatically.
- A `relation` is stale when an endpoint changed meaning after it was recorded, or when an endpoint was merged. If a stale `precedes` or `tension` relation touches either principle and its `when` isn't false here, `resolve` returns `needs_judgment` (`stale_rule`) before anything else. Stale relations are never used for chains, refinement or meta-principle order. doctor warns `STALE_RELATION`.

### Problems
- A problem example is a case with outcome `corrected` and one principle with role `applied`. It records the meaning version the use was recorded under.
- An example is open while its principle's meaning version is unchanged. A semantic revision makes earlier examples history, so counting starts fresh.
- An example counts only for an active principle under its own id. A merge successor never gets it.
- `principles problems` lists, per principle, its open examples and how many earlier (history) examples it has.
- `principles case draft` accepts `meaning_version` on each principles entry. Use the checkpoint entry's `mv`.
- When a saved example brings a principle to `review.problem_threshold` open examples (default 3), `principles commit` returns it in `data.problems`, with a `next[]` line. `checkpoint show` does not nudge, so the checkpoint id and text are unaffected.

### Claude Code adapter
- Hook stdin is valid hook JSON with a `session_id`.
- The prompt hook's cue commands include the session tag.
- **Text the agent reads is one line per field.** Renderers collapse every run of whitespace in a record field, including line breaks, to one space.
- **Hooks never block a session for an error.** A violation prints one `systemMessage` that names it and the fix. Not being set up is a normal state: one notice at startup, then silence.
- **Whether a session is attended is decided by the adapter, from Claude Code's environment, not by the model.**

## Codes

Every error code and every doctor issue code. A `--fix` column of "yes" means `doctor --fix` repairs it.

| Error code | Exit | Meaning |
|---|---|---|
| `E_USAGE` | 1 | A command, flag or stdin value is wrong. |
| `E_INVALID` | 2 | A record, draft, patch or setting is not valid; `errors` names each field. |
| `E_YAML` | 2 | Stdin or a store file is not valid YAML in the supported subset. |
| `E_FIRM_TOO_EARLY` | 2 | A new or weakened principle is firm (must, always, never) before it has been tested. |
| `E_STORE_INVARIANT` | 2 | The store breaks an invariant; `doctor` lists each problem. |
| `E_STATE_DAMAGED` | 2 | A session, journal or draft file does not parse or is missing a required field; deleting it is the fix. |
| `E_INDEX` | 2 | The derived index cannot be read or written; deleting it is the fix. |
| `E_NOT_FOUND` | 3 | No record or checkpoint entry matches the id. |
| `E_NOT_INITIALIZED` | 3 | No store is set up here. |
| `E_VERSION_CONFLICT` | 4 | The record or checkpoint changed since it was read. |
| `E_ID_EXISTS` | 4 | A store already exists at that path, or a record already holds that id. |
| `E_ALREADY_EXISTS` | 4 | A term with that name already exists. |
| `E_LOCKED` | 4 | Another command held a lock past the deadline. |
| `E_NEEDS_USER` | 5 | An approval is needed from an attended user. |
| `E_READ_ONLY` | 10 | The source is read-only (an index, or a source without write support). |
| `E_SCOPE_MISMATCH` | 10 | A record's scope does not match the source it is written to. |
| `E_NO_WRITABLE_SOURCE` | 10 | No primary source is configured for the record's scope. |
| `E_INTERNAL` | 10 | An unexpected failure; the message says what. |

| Doctor code | Severity | `--fix` | Meaning |
|---|---|---|---|
| `E_YAML` | error | no | A store file does not parse. |
| `E_INVALID` | error | no | A record fails its schema. |
| `MISSING_STORE` | error | no | The store directory does not exist. |
| `MISSING_SOURCE` | error | no | `SOURCE.yaml` is missing, so the store cannot be identified. |
| `INVALID_SOURCE` | error | no | `SOURCE.yaml` has a bad field. |
| `UNPARSEABLE` | error | no | A record file does not parse. |
| `UNREADABLE` | error | no | A file cannot be read. |
| `INVALID` | error | no | A record fails its schema, as seen by the store invariants. |
| `MISSING_ID` | error | no | A record has no string `id`. |
| `COLLISION` | error | no | One id names unrelated records in two sources. |
| `DANGLING_REFERENCE` | error | no | A reference names a record that does not exist. |
| `INDEX_DAMAGED` | error | no | The index file is damaged; deleting it rebuilds it. |
| `SUCCESSOR_CYCLE` | error | no | Merge successors loop or go past 5 hops. |
| `LEDGER_DAMAGED` | error | no | A ledger file or line is not valid. |
| `LOCK_NOT_IGNORED` | warning | yes | `.gitignore` does not ignore the lock files. |
| `LOCK_LEFTOVER` | warning | yes | A lock or break file was left by an interrupted command. |
| `TEMP_FILE` | warning | yes | A temporary file was left by an interrupted write. |
| `FILENAME_DRIFT` | warning | yes, when the right name is free | A record file is not named the way its backend would name it. |
| `SYMLINKED_DIRECTORY` | warning | no | The store or a record folder is a symbolic link. |
| `UNKNOWN_KEY` | warning | no | A record has a top-level key the schema does not know; it is kept. |
| `MULTILINE_TEXT` | warning | no | A field the agent reads has a line break or U+2028/U+2029. |
| `STALE_RELATION` | warning | no | A relation's endpoint changed meaning or was merged after it was recorded. |

## Accepted risks
- A recycled pid on the same host can hold a dead lock for up to 10 minutes, until it is stale by age.
- An index cache edited by hand is trusted while its fingerprint still matches.
- A process that can write the state directory can edit draft files directly, including `pending` and `committed`. Write-ahead protects against crashes, not against tampering.
- A lock held by a live process for more than 10 minutes is treated as stuck and broken. Every command finishes in well under a second, so this means the machine slept or the process was stopped mid-command. If that process resumes, it can overwrite a change made meanwhile.
- Two processes that find the same dead break lock at the same instant can both enter the break step, and one may then remove a live store lock. This needs a crash followed by a race of microseconds.
- If the journal write fails after a checkpoint's store writes, the entries stay pending and are shown again. The user re-reviews them, and the ledger ignores duplicate confirmations.
- A principle cited from the session-start index or from `principles show` is journaled with its meaning at Stop time, because no injected meaning exists for it.
- A crash during `checkpoint commit --promote`, after the uses are confirmed but before the promotion is written, leaves the promotion unapplied. The next checkpoint offers it again for approval.
- The plugin cannot tell whether the stated effect is true. The user judges that at the checkpoint.

## A session, end to end

1. **SessionStart** records the session and whether it's attended. It injects the protocol card, the principle index, and anything pending from earlier sessions.
2. **UserPromptSubmit** injects the principles relevant to the prompt, a line for each pair of them (resolved by a recorded rule, or flagged as a conflict), and a cue when the prompt looks like a correction, a preference or a requirement.
3. **The agent** runs `principles gate` at a trigger, and follows `data.action` and `next[]`. It drafts and asks; the user approves; the agent commits.
4. **Stop** records the principles cited in the reply, then blocks once if a draft wasn't shown, a conflict wasn't raised, or a checkpoint is due and missing from the reply. A checkpoint counts as shown only when the reply has the line `Checkpoint <id>` on a line of its own and contains the statement of every listed use.
5. **SessionEnd** applies the user's policy to anything left unreviewed (by default, hold it for next time).

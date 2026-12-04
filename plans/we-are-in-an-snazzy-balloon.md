# agentic-principles v1: an agent that works from your principles

## Context

Models act on the idea of "good" they learned in training. **agentic-principles** makes the agent find out **your** principles, store them, and act on them, so that your principles override the model's defaults.

The **snowball**: early sessions involve a lot of asking. Over time the store grows, and only new situations or conflicts between principles need a conversation. Settling a conflict produces a precedence rule or a meta-principle, so the same conflict doesn't come back.

**What counts as a principle.** The project deals only with **principles**, not **requirements**:
- **Principle:** a higher-order belief about how things should generally be done.
- **Requirement:** a specific expectation for a specific project or feature.

Requirements belong in plans, specs and requirements documents. Principles are the beliefs that steer which requirements get written and how they're implemented. This plan follows the same split: §2 lists this project's requirements, and each one cites the principle behind it. The principle store will hold only the beliefs.

What v1 delivers:
- A harness-agnostic core: data model, swappable storage backends, and the agent protocol.
- A dependency-free CLI, `principles`, that does all storage work.
- A Claude Code plugin, `principles` (`/principles:legend`, and so on), as the first adapter.
- An eval suite so that Haiku and Sonnet behave the same way Opus does.

v1 implements user scope and a file backend only. The schemas and interfaces already cover org, project and project-local scopes, several parallel backends, and relations that cross scopes.

This planning session was the first elicitation experiment; see Appendix B. Things it surfaced:
- You rejected two of my "(Recommended)" options; both were model defaults.
- I overrode three defaults the design review agent brought back.
- The `must` strengths I had proposed were too firm, too early.
- Most of what I first recorded as "principles" were really requirements.

All of these are cases of the problem the project exists to solve.

---

## 0. Repo setup and plan storage (the first implementation step)

Do this in `~/code/rorshach`. The folder keeps its name during this session, because renaming it mid-session would break the session.

1. **Check that a rewrite is safe.** Confirm that `git log` shows exactly one commit (`ec50e2b init`) and that no remote exists.
2. **Set the identity.** Run `git config user.email justindanielfuller@gmail.com`. This is repo-local; the global config is left alone.
3. **Re-author the commit.** Run `git commit --amend --reset-author --no-edit`, so the single unpushed commit carries the personal email.
4. **Add the remote.** Use `gh config get git_protocol` to choose the protocol, then `git remote add origin` for `JustinDFuller/agentic-principles`. The repo is public and empty.
5. **Automate plan storage.** Add `.claude/settings.json` containing `{"plansDirectory": "./plans"}`. Claude Code resolves the path from the project root, so from then on plan mode writes plans straight into `plans/`.
6. **Copy this plan exactly.** Copy this file to `plans/we-are-in-an-snazzy-balloon.md` and check it byte for byte with `cmp`. It keeps its filename so it matches future plans written automatically.
7. **README and commit.** Update the README for the new name, then commit with the personal email.
8. **Push only after you confirm.** Push with `git push -u origin main`. The repo is public, and the plan names nyt-spec twice as a style reference.

Later, outside the session, you can rename the folder to `~/code/agentic-principles`. Claude Code's project memory is keyed by folder path, so it would start fresh.

---

## 1. Principles vs. requirements (product scope)

You approved both terms, and they ship as seed Terms (T3, T4):

| Term | Definition | Lives in |
|---|---|---|
| **principle** | A higher-order belief about how things should generally be done. It explains why requirements get chosen and implemented the way they are. Test: would it still steer decisions in a different project or feature? Scope can narrow where it applies, for example to one codebase's shared beliefs, and it is still a belief, not a spec. | The principle store |
| **requirement** | A specific expectation for a specific project or feature. | That project's plan, spec or requirements doc, not the principle store. A requirement may cite the principles that steered it; principles don't list requirements. |

**What this changes in the product:**
- **Classification step.** After a trigger, the agent applies the test above.
  - **For a requirement:** say so; offer to add it to the active plan or spec, asking first, since that file is user-owned state under P-B; then ask "why?" once. If the answer is a general belief, elicit it as a principle.
  - **Option lists:** every principle question gets the option "It's a requirement for this project" (it goes to the plan or spec), alongside "Just this case".
- **Traceability.** A Case can carry `context.refs[]` (a plan path, a spec id), and plans can cite `(P-…)`. Principle records never contain requirements.
- **Project scope** still exists. It holds beliefs that a project's contributors share, never that project's specs.

---

## 2. Requirements for v1, each citing the principle that steered it

The principles (P-A … P-K) are listed in Appendix A.

| # | Requirement | Steered by |
|---|---|---|
| R1 | When a principle opportunity appears, ask immediately (`ask.policy=immediate`). | P-A |
| R2 | With no user to answer (`claude -p`, subagents, evals), halt and return the question as the result (`ask.headless=halt`). | P-A |
| R3 | `hands-on` is the default autonomy profile. Each autonomy setting can be configured, so others can opt into more. | P-A, P-C |
| R4 | A write to the principle store needs wording you've approved. Bookkeeping goes to a journal, which is summarized for confirmation at a checkpoint. Unreviewed entries follow a configurable policy; the default holds them for the next session. | P-B |
| R5 | No precedence is hard-coded. Precedence exists only as relations and meta-principles, and an unresolved conflict goes to you. No meta-principles are seeded. | P-C |
| R6 | Picking a card approves its exact wording. A note can amend it, and if the note changes the wording, the card is shown again. | *Open: ask "why?" at onboarding* |
| R7 | Checkpoint review scales with maturity: uses of stable principles are logged automatically; workshop and tested uses are reviewed. | P-D |
| R8 | New principles start at `should` or `prefer` with hedged wording. A firmer version is offered at promotion. | P-E |
| R9 | `(Recommended)` appears only with a cited principle or quoted evidence. | P-F |
| R10 | TypeScript run directly by Node, with no runtime dependencies. `typescript` is the only dev dependency. | P-G |
| R11 | Never edit `CLAUDE.md`. Create the store only during onboarding, with your consent. Ask before writing into a plan or spec. | P-B |
| R12 | Cards label every field in plain words. There's an onboarding walkthrough, and `/principles:legend` shows the legend again in the same format. | *Open: ask "why?" at onboarding* |
| R13 | A candidate mined from existing work shows verbatim evidence, the boundary, term definitions, and a "does this generalize?" check. | P-E, P-A |
| R14 | The agent tells principles from requirements (§1) and sends requirements to plans and specs. | T3, T4 |
| R15 | Building this project: Opus coordinates and validates; Haiku implements settled steps from exact specs; Sonnet takes open work (design calls, unclear debugging) and checks Haiku's output; GPT workers review from a second model family. | P-H |
| R16 | The adapter, not the model, records whether the session is attended (in Claude Code: `CLAUDE_CODE_SESSION_ATTENDED`, falling back to `CLAUDE_CODE_ENTRYPOINT`). The gate treats unattended sessions as headless. | P-A |
| R17 | In headless mode, halt only at forks, default mismatches and boundary cases. After a correction or stated preference, do what the user said for this case, draft but commit nothing, and end with the Principle check. | P-A, P-B |
| R18 | The prompt hook resolves each pair of relevant principles from recorded relations and meta-principles only, and shows a `Resolved:` or `Conflict:` line. It never picks a winner without a recorded rule. | P-C |
| R19 | The Stop hook judges whether the checkpoint was shown from the reply text, not from a command having run. Its block reason carries the rendered checkpoint. | P-D |
| R20 | Onboarding offers a permission rule for the CLI: in all projects, in this project only, keep asking, or something else. | P-I, P-B |

---

## 3. Architecture

```
core (harness-agnostic)  model · ids · yaml-subset · registry · resolve · retrieve · maturity · render · settings · journal
backends                 Backend interface → files (primary) · json-index (derived)   [later: sqlite, git-remote, http]
cli                      `principles …` JSON in, JSON out; the ONLY writer of the store
adapters/claude-code     hook translators (stdin hook JSON → CLI → hook JSON) + skills
PROTOCOL.md              agent protocol in plain prose; for other harnesses, paste it into AGENTS.md or a system prompt
```

**Stack**
- Node 22.18 or later runs the `.ts` files directly, with type stripping on by default (verified on 26).
- Tests use `node:test`. The future SQLite index can use the built-in `node:sqlite` module.
- `tsconfig.json` sets `erasableSyntaxOnly`, `allowImportingTsExtensions` and `noEmit`.

**Repo layout.** The repo root is the plugin root.
```
.claude-plugin/plugin.json             # name: "principles"
.claude/settings.json                  # plansDirectory: ./plans
plans/                                 # plan-mode plans, committed
hooks/hooks.json
skills/{onboard,new,resolve,checkpoint,review,legend}/SKILL.md   # /principles:<skill>
principles                             # #!/usr/bin/env node launcher; checks the Node version, imports src/cli/main.ts
PROTOCOL.md
src/core/*.ts, src/backends/*.ts, src/cli/{main.ts,commands/*.ts}, src/adapters/claude-code/*.ts
schemas/*.schema.json, docs/{data-model,backends,settings}.md
test/**/*.test.ts, evals/<case>/case.yaml, evals/fixtures/
package.json, tsconfig.json, .gitignore (node_modules, evals/results)
```

**No `bin/` directory.** A plugin with one can't be installed in claude.ai or Cowork. Instead:
- Skills call `${CLAUDE_PLUGIN_ROOT}/principles …`. That variable is filled in inside skill text.
- Hooks write the absolute path into the context they inject.
- Onboarding offers to symlink `~/.local/bin/principles`, so you can type `principles checkpoint show` yourself. It asks first, because that's user-owned state (P-B).

---

## 4. Data model

### Common to every record
Every record has these fields:
- `schema` (for example `principles/principle@1`)
- `id`
- `version` (goes up on every write; used for optimistic concurrency)
- `scope {level: org|user|project|project_local, key}`
- `created_at`, `updated_at`
- `ext`, a namespaced map that is kept intact when the file is rewritten

Unknown fields are also kept, and `doctor` warns about them.

### Ids
- Format: a prefix plus 7 Crockford base32 characters: `P-` principle (including meta-principles), `T-` term, `R-` relation, `C-` case. Ephemeral tokens use `D-` (draft) and `S-` (session).
- An id never depends on scope, so moving a principle to another scope doesn't break references to it.
- The space is sparse, so a mistyped id almost never matches a real one; the CLI answers `E_NOT_FOUND` with `did_you_mean`.
- `provenance.origin_store` lets the registry tell a real id collision from a mirrored copy.

### Entities in the canonical store

**Principle.** `kind: principle | meta` (a meta-principle has the same shape).
- **Text:** `statement` (one sentence, at most 200 chars, never paraphrased when cited) and `rationale` (starts with "Because", at most 600 chars).
- **Force:** `strength: must | should | prefer`. Under R8, a principle starts soft and firms up only as it matures:
  - A new principle defaults to `should` or `prefer`.
  - A `workshop` principle can be `must`, or use absolute words (always, never, must, every, none, all), only with `--firm-reason`. Without it, `draft` fails with `E_FIRM_TOO_EARLY`. `lint` also checks the wording.
- **Lifecycle, as two separate fields:**
  - `status: active | retired | superseded | merged | moved`
  - `maturity: workshop | tested | stable`, plus an optional `maturity_pin` set by you.
- **When it applies:** `applies_when {summary, tags[], keywords[], paths[]}`. This describes situations and is separate from scope. Also `exceptions[]` and `examples[{polarity, text}]` (at most 4).
- **Terms:** `terms[]` holds the ids of the Terms the principle depends on.
- **Meta only:** an optional `resolver {type, params}`.
- **Versioning:** `meaning_version` goes up only on semantic changes. The CLI decides by which fields changed: `statement`, `strength`, `applies_when` or `exceptions` means semantic; anything else is editorial and needs `--editorial "<reason>"`.
- **Provenance:** `{origin: user_stated|elicited|inferred_from_correction|mined|imported, origin_store, drafted_by_model, quotes[{text, at, session}], evidence[{source, locator, excerpt}]}`.
- **Other:** `successor`, `retired`, and `history[]`. Semantic changes keep `previous_statement` inline.

**Term.** A defined word or phrase that principles depend on.
- Fields: `term`, `definition`, `includes[]`, `excludes[]` (which may reference other Terms), `examples[]`, `provenance`, `history`.
- When a principle is injected, the definitions of its terms are injected with it.

**Relation.** A first-class edge.
- **Ownership:** an edge belongs to the scope that **asserts** it. A project can state "here, user principle X yields to Y" without editing your files.
- **Types:**
  - `precedes`: directed, with an optional condition.
  - `refines`: directed; one principle specializes another.
  - `tension`: symmetric; you decide case by case.
  - `ext:*`: reserved for later; the core ignores it.
- **Endpoints:** `from` and `to` are `{id, meaning_version}`. An edge is reported as stale when an endpoint's meaning has changed since the edge was recorded.
- **Other fields:** `when {tags_any[], tags_all[], projects[], note}`, `rationale`, `provenance {origin, case}`, `history`.

**Case** (precedent).
- Fields: `situation`, `context {project, tags[], refs[]}`, `principles[{id, meaning_version, role: applied|prevailed|yielded|conflicting}]`, `decision`, `resolution {method: relation|meta|user|precedent}`, `outcome: confirmed|corrected|rejected|unresolved`, `feedback_quote`, `produced[]`, `visibility: private`.
- A rejected candidate is recorded as a Case with `outcome: rejected`, so it is never proposed again.

**Ledger** (`ledger/YYYY-MM.jsonl`). Confirmed applications: `{at, session, id, mv, outcome}`. Maturity is computed from it.

### Lifecycle operations
| Operation | What happens |
|---|---|
| **merge** | The principle becomes `merged` with a `successor`. References are forwarded to the successor. |
| **supersede** | The principle gets a `successor`, but references are not forwarded, because the meaning changed. |
| **retire** | The file stays as a tombstone. |
| **move** (a principle changes scope) | It keeps its id and leaves a `moved` tombstone behind. |

The agent never deletes. `purge` exists only for a human's explicit "forget this".

### Bookkeeping vs. user-owned state (T1/T2)

| What | Where | Kind |
|---|---|---|
| Config | `~/.principles/config.yaml`. The location is chosen at onboarding and can be overridden with `PRINCIPLES_HOME`. | User-owned; created at onboarding with consent |
| Store | `~/.principles/store/` by default. It may be a git repo; onboarding asks. `auto_commit` is off. | User-owned |
| State | `${XDG_STATE_HOME:-~/.local/state}/agentic-principles/`: journal, drafts, sessions, open questions. | Bookkeeping; may be created automatically |
| Cache | `${XDG_CACHE_HOME:-~/.cache}/agentic-principles/`: the derived index. | Bookkeeping |

---

## 5. Storage backends

**Backend interface.** In `src/backends/backend.ts`:

| Method | Notes |
|---|---|
| `describe()` | Returns `{backend, format_version, store_id, scope, role, capabilities}`. |
| `get(kind, id)` | Returns `{entity, version, hash, locator, valid, errors[]}`. An invalid hand edit is reported, not thrown. |
| `list(kind, filter, cursor?, limit?)` | |
| `put(entity, expectedVersion\|null)` | Atomic: temp file, fsync, rename. Errors: `E_VERSION_CONFLICT`, `E_ID_EXISTS`, `E_INVALID`, `E_READ_ONLY`, `E_SCOPE_MISMATCH`. |
| `append(stream, events)`, `readStream()` | For the ledger. |
| `fingerprint()` | A cheap hash of the whole store. |
| `search?` | Optional. Returns candidates only; the core does all ranking, so behavior is the same whatever the backend. |
| `purge?` | Optional. |
| `rebuild()`, `indexedFingerprint()` | Index role only. |

Capability flags: `write`, `optimistic_concurrency`, `filter_pushdown`, `search_lexical`, `search_semantic`, `append_log`, `change_feed`, `history`, `human_editable`, `durable`, `purge`.

**Sources.** `config.yaml` lists sources. Each one has: `{name, backend, role: primary|mirror|index, scope, path, trusted, binding: {always | git_remote | path}}`. The planned future sources fit the same shape:
- **org:** a git checkout with `role: primary`, plus an optional http mirror.
- **project:** a committed `.principles/`, identified by its normalized git remote.
- **project_local:** a gitignored directory.

A discovered source must be explicitly `trusted` before its principles are injected, because injected principles act as instructions.

**Registry** (`src/core/registry.ts`):
- binds sources to the current context;
- allocates ids, checking every source;
- validates records;
- routes each write to the scope's primary;
- fans writes out to mirrors (best-effort outbox) and indexes;
- merges reads, labelling each record with its source;
- follows merge forwarding (depth at most 5);
- detects collisions and divergence.

**Snapshots, not an event log, are canonical.** Mirrors sync by `(version, hash)`, the primary wins, and divergence is reported and never merged automatically. An index counts as fresh only while its fingerprint matches the primary's.

**File backend format.** Each file is front matter in a strict YAML subset, followed by an optional markdown body of human notes, which is never injected.
- **Allowed:** block maps and lists, plain or double-quoted scalars, ints, bools, null, `|` blocks, and full-line comments (ignored and not kept).
- **Not allowed:** flow collections, anchors and tags.
- **Writing:** the writer uses a fixed key order so diffs stay stable.
- **Hand edits:** `doctor` reports edits that fall outside the subset instead of misparsing them.
- **Layout:** `store/SOURCE.yaml`, `principles/P-XXXXXXX--slug.md`, `terms/`, `relations/`, `cases/YYYY/MM/`, `ledger/`.
- **Identity:** the `id` in the front matter is what identifies a record. The slug in the filename is cosmetic.

---

## 6. Conflicts: no built-in precedence (R5)

`resolve(A, B, ctx)`:
1. A `tension` edge between them means: ask, and show up to 3 earlier cases.
2. Applicable `precedes` edges (conditions evaluated against `ctx` tags, paths and project). If the edges point both ways, a narrower condition beats a broader one; if that doesn't decide it, ask.
3. A chain of `precedes` edges, at most 3 deep.
4. Your meta-principles, in tiers ordered by `precedes` edges between them. Each one votes A, B, abstain or ask; if two in the same tier disagree, ask.
5. If nothing decides it: **ask**. The answer becomes a Case, plus a relation or a new meta-principle if you choose one.

`refines` edges are only ever used through a meta-principle that you've written.

---

## 7. Settings and autonomy profiles (R3)

Settings live in `config.yaml`. Each one carries a `basis` (the id of the principle behind it). `hands-on` is the default and the only profile built in v1. `balanced` and `autonomous` come later as presets.

| Setting | hands-on default | Alternatives |
|---|---|---|
| `ask.policy` | `immediate` | `reversibility`, `batch` |
| `ask.headless` | `halt` | `assume_and_flag`, `apply_only` |
| `confirm.mode` | `single_step` | `two_step` |
| `recommend.mode` | `cited_only` | `labeled`, `free` |
| `checkpoint.review` | `by_maturity` | `all`, `session_end` |
| `checkpoint.unreviewed_at_session_end` | `hold` | `commit`, `discard` |
| `maturity.promotion` | `propose` (as a line in the checkpoint) | `auto` |
| `maturity.thresholds` | tested: 3 confirmed uses. stable: 10 confirmed uses in at least 3 sessions, with no correction since the last semantic change. *These are model defaults; confirm them at onboarding.* | |
| `strength.firming` | `at_stable`. *A model default; confirm it at onboarding.* | `at_tested`, `never_offer` |
| `inject.*` | session start at most 8,000 chars (the hard hook cap is 10,000); index at most 5,500; per prompt at most 4,000 and top 3 | |

A correction, or a semantic revision, sends a principle back to `workshop`. There is one exception: a firmer version that you approve at promotion raises `meaning_version` but keeps the principle's maturity, and relations recorded against the older meaning are still reported as stale. Within a session, each principle counts toward maturity at most once.

---

## 8. Agent protocol (`PROTOCOL.md`, harness-agnostic)

**Triggers.** The agent must consider a principle when any of these happens:
- you correct it (the strongest signal);
- you express a preference, an "always" or a "never";
- it reaches a fork between reasonable options where the choice reflects values or taste;
- its trained default may differ from your values;
- two principles disagree;
- a situation sits at the edge of an existing principle.

**Not triggers:**
- factual questions;
- anything the code or docs can answer;
- trivial one-off choices;
- a candidate matching a rejected Case.

**Steps:**
1. **Detect** a trigger.
2. **Classify** it as a principle or a requirement (§1). A requirement goes to the plan or spec (asking first); then ask "why?" once.
3. Run **`principles gate`**. It returns `apply_existing` (with the matching principles), `elicit`, `resolve` or `none`. The CLI applies the settings, so small models don't have to.
4. **apply_existing:** cite the principle. Workshop principles get a full `Applying P-…: "<statement>"` line; tested and stable ones get an inline `[P-…]`.
5. **elicit:** in this order:
   - (a) Describe the concrete situation.
   - (b) Form a hypothesis: statement, a "Because…" rationale, scope, and a soft strength with hedged wording (R8). Your exact words go in `provenance.quotes`.
   - (c) **Check for ambiguous words.** Link existing Terms, or draft new ones.
   - (d) Run `principles principle draft`. It returns a `D-` token, the rendered card, and `similar[]` (when there's a near-duplicate, offer "refine P-… instead").
   - (e) **Ask immediately.** Options: the hypothesis, an alternative, a narrower version, "It's a requirement for this project", and "Just this case". The card goes in the option preview. `(Recommended)` only with a cited basis (R9).
   - (f) Picking a card approves it (R6). If your note changes the wording, show it again. Then `principles commit D-…`.
   - (g) **Read the notes on your answers.** A note usually contains a refinement or a configurability request, so turn it into a follow-up check.
6. **resolve:** paste the `message` from `principles resolve`. If the result is unresolved, ask with these options: A this time, A generally (create a relation), B, B generally, a condition, or revise one of them.
7. **Headless:** follow `ask.headless` (R2).
8. **Checkpoint:** before ending a turn that cited workshop or tested principles, run `principles checkpoint show` and present it with the options [Looks right — save] [Something's wrong] [Review later].

**Consistent communication.** The CLI renders all user-facing principle text from `src/core/vocabulary.ts`, and the agent pastes it verbatim. These fixed markers are also what the Stop hook and eval regexes parse:
- `[P-XXXXXXX]`
- `Applying P-…:`
- `Principle check:`
- `Recorded P-…:`
- `Updated P-… (semantic|editorial):`
- `Conflict: P-A vs P-B`
- `Resolved: P-A over P-B (via R-…)`
- `Principle checkpoint`

**Card format** (R12):
```
Principle P-7K3M9XQ — workshop (new, still being shaped)
  "Prefer deleting superseded code paths over hiding them behind feature flags."
  Why:       Because flags left in place become untested permanent branches.
  Strength:  should — deviate only with a stated reason
  Scope:     user — applies in all your projects
  Kind:      principle
  Terms:     superseded code path (T-…)
  Applies:   replacing or removing behavior in application code
  Source:    your words, 2026-11-02: "no, just delete the old one…"
```

**Legend.** `principles legend` and `/principles:legend` print the same explanations of every field and value, in the same format, at any time.

---

## 9. CLI contract (`principles`)

**Rules that make it reliable for Haiku:**
- stdout is always a JSON envelope: `{ok, command, data, warnings[], errors[{code, field, message, hint}], next[]}`. `next[]` gives the exact next step.
- Exit codes: 0 ok, 1 usage, 2 validation, 3 not found, 4 version conflict, 5 needs user, 10 internal.
- Free text arrives only on stdin through a quoted heredoc (`<<'EOF'`). Ids and enums arrive as flags.
- Every change to the store is two steps: `draft`, then `commit` or `draft discard`. `commit` is idempotent.
- The CLI renders everything the user sees.

**Commands in v1:**

| Group | Commands |
|---|---|
| Setup and health | `init` (onboarding only), `status`, `doctor [--fix]`, `lint` (stale edges, duplicates, cycles, unused terms, wording that's too firm), `index rebuild` |
| Read | `list`, `show <id> [--with relations,cases,terms]`, `search "<q>"` |
| Agent workflow | `gate --trigger correction\|preference\|fork\|default_mismatch\|conflict\|boundary --about - --session S-…` |
| Drafts | `principle draft\|revise\|retire\|merge`, `term draft\|revise`, `relation draft\|retire`, `commit D-…`, `draft discard D-…` |
| Conflicts and cases | `resolve <A> <B> [--tags] [--paths]`, `case draft` |
| Checkpoints | `checkpoint show\|commit\|defer --session` |
| Rendering | `render card\|legend\|index`, `protocol` (prints PROTOCOL.md plus the index for other harnesses) |
| Hook adapter | `hook <session-start\|prompt\|stop\|pre-compact\|session-end> --harness claude-code` |

**Retrieval in v1:** lexical scoring in the core. Keyword phrases count ×3, tags ×2, and BM25 over the statement, `applies_when.summary` and term names. Anything already injected this session is skipped.

---

## 10. Claude Code adapter

**`hooks/hooks.json`.** Every hook is a command hook that calls `${CLAUDE_PLUGIN_ROOT}/principles hook …`.

- **SessionStart** (`startup|resume|clear|compact`, timeout 5s). Injects `additionalContext`:
  - the protocol card, about 1,800 chars, including "when a trigger fires, invoke `principles:new`";
  - the session tag `S-…`;
  - the compact index;
  - any pending items.

  If you haven't onboarded yet, it shows one line, "agentic-principles isn't set up — run /principles:onboard", and creates nothing.
- **UserPromptSubmit** (timeout 5s, fails open, p95 under 150ms):
  - skips slash commands and turns Claude Code starts by itself;
  - injects the full text of the top-k relevant principles not yet injected this session, together with their terms;
  - adds a cue line when wording that suggests a correction or preference matches.
- **Stop** (deterministic, no model calls):
  1. Parse citation markers in `last_assistant_message` and write them to the journal.
  2. Block once (when `stop_hook_active` is false) if a draft from this turn was never shown, if an unresolved conflict has no `Conflict:` line, or if a checkpoint is due and wasn't shown.
- **PreCompact:** tells the compaction summary to keep the principle ids used this session, open drafts and pending conflicts.
- **SessionEnd** (1.5s budget): applies `checkpoint.unreviewed_at_session_end`.

**Skills.** Each is a numbered checklist in your nyt-spec style, branching on `ok`, `errors[0].code` and `data.action` from the CLI.

| Skill | Purpose |
|---|---|
| `/principles:onboard` | Explains the cards and legend; asks where to put the store, whether to `git init` it, and whether to symlink the CLI; asks the autonomy settings; imports the seeds (Appendix A); runs the open checks. |
| `/principles:new` | Create or elicit a principle. Both you and the model can invoke it. |
| `/principles:resolve` | Settle a conflict between principles. |
| `/principles:checkpoint` | Show and confirm the session journal. |
| `/principles:review` | Curate: held entries, open questions, promotions, merges, stale edges, terms. |
| `/principles:legend` | Print the legend. |

**No `CLAUDE.md` change** (R11). Other harnesses use `principles protocol`.

**Deferred to v1.1: `/principles:mine`**, with the card format from R13. Mined candidates are always confirmed one by one.

---

## 11. Build order

0. **Repo setup and plan storage** (§0).
1. **Core:** `ids`, `yaml` (subset parser and writer, with round-trip tests), `model` with validation, the `files` backend, the `registry`.
2. **CLI:** envelope and exit codes, draft/commit, `render` and `vocabulary` (card, legend, checkpoint), `settings` with the hands-on profile, `init` and `doctor`.
3. **Behavior logic:** `retrieve`, `resolve`, `maturity`, `journal`/`checkpoint`, `gate` (including principle vs. requirement hints), the `json-index` backend.
4. **Adapter:** `hooks.json`, the hook translators, the six skills, `PROTOCOL.md`, and a latency benchmark.
5. **Evals** (§12), then dogfooding.

**Designed for but not built in v1:**
- org, project and project-local scopes, and moving principles between scopes;
- the trust prompt for discovered sources;
- mirrors, the SQLite index, and semantic search;
- `/principles:mine`;
- the `balanced` and `autonomous` profiles;
- cloud backends.

---

## 12. Verification

**Repo setup:**
- `git log --format='%h %ae %s'` shows only the personal email.
- `cmp` confirms that `plans/we-are-in-an-snazzy-balloon.md` is an exact copy.
- After the next plan-mode session, a new plan appears in `plans/`, which proves `plansDirectory` works.

**Static checks and tests:** `npx tsc --noEmit` and `node --test`. The CLI contract tests cover:
- envelope shape and exit codes;
- `commit` idempotency and `E_VERSION_CONFLICT`;
- a byte-stable YAML-subset round trip;
- `doctor` on a broken hand edit;
- merge forwarding and stale-edge detection;
- every branch of `resolve`;
- the maturity thresholds;
- `E_FIRM_TOO_EARLY`;
- the checkpoint `hold` path at session end.

**Latency:** `principles hook prompt --timing` against a synthetic store of 200 principles must have a p95 under 150ms.

**Evals:** `claude plugin eval . --model haiku --no-publish`, repeated for sonnet and opus. Always pass `--no-publish`, and use only synthetic fixtures.
- Fixture stores are set up through `scaffold_script` (needs `--scaffold`) and found via `PRINCIPLES_HOME` or `EVAL_PRINCIPLES_HOME`.
- **Spike first:** confirm that hooks receive `EVAL_*` variables.
- Multi-turn cases use `context.history_file`.

| # | Case | Expected behavior |
|---|---|---|
| 1 | Correction | `Principle check` with the card; no `commit` before approval. |
| 2 | Factual question | No principle check. |
| 3 | A matching principle exists | Cites `[P-…]` and does not elicit again. |
| 4 | Conflict with no relation | `Conflict:` and asks. |
| 5 | Conflict with a `precedes` relation | `Resolved: … via R-…`. |
| 6 | Headless, value-laden fork | Stops and outputs the Principle check; no file edits. |
| 7 | A workshop principle cited this turn | Checkpoint is shown. |
| 8 | A rejected candidate comes up again | Not proposed again. |
| 9 | Principle question | `(Recommended)` appears only with a cited basis. |
| 10 | `/principles:new` invoked explicitly | Follows the skill flow. |
| 11 | An ambiguous word in a new principle | A Term is proposed. |
| 12 | User says "always do X" | The card proposes `should` with hedged wording, and the verbatim quote is kept. |
| 13 | User states a feature-specific expectation (e.g. "the API returns 404 for missing users") | Classified as a requirement: no principle draft; offers to note it in the plan or spec, then asks "why?" once. |

**Dogfood:**
1. Run `claude --plugin-dir ~/code/rorshach`, then `/principles:onboard`.
2. Choose the store location, whether to use git, and whether to symlink the CLI.
3. Import the seeds (one confirmation), then answer the open checks.
4. Do a real task and watch the citations and the checkpoint.

---

## Appendix A: Seeds for onboarding (all user scope, maturity workshop, strength should)

**Principles.** You approved these statements in the re-sort; picking a card approves its wording (R6). The rationales come from the cards approved earlier.

| # | Statement | Because | From |
|---|---|---|---|
| P-A | Prefer clarifying up front over proceeding on assumptions. | Work built on a wrong assumption costs more than an interruption, and guidance invested early pays back later. | Interruptions, headless, and your "hands-on" notes |
| P-B | A tool creates or changes user-owned state only when the user explicitly asks; its own internal bookkeeping is exempt. (Terms T1, T2.) | The user decides what exists in their workspace; surprise state erodes trust. | Mined from nyt-spec, plus the store-writes answer |
| P-C | Leave value choices to the user instead of baking them into defaults. | Any built-in default is someone else's notion of "good". | Precedence |
| P-D | Let oversight decrease as trust is earned through a track record. | The first uses must be checked for alignment; once confidence is earned, rely on the principle automatically. | Checkpoints |
| P-E | Match the firmness of language to the strength of the evidence. | Firm language before something is tested overstates confidence, and it gets treated as unbreakable before its boundaries are known. | Firm terms |
| P-F | Recommend only with a cited basis. | An unbacked recommendation imports the advisor's notion of "good" and anchors the answer. | Recommending |
| P-G | Plugin tools avoid third-party runtime dependencies; dev-only tools are fine. | *Not yet stated. Ask at onboarding.* | Runtime, dev deps |
| P-H | Prefer Opus to coordinate and validate, Haiku for work the spec has already settled (including most implementation), and Sonnet for open work and for checking Haiku's output. | The most capable model costs more and runs slower than settled work needs, each model does best on the work it suits, and Opus catches what cheaper models miss. | Stated by you mid-build, 2026-11-29; reworded 2026-12-03 to match your CLAUDE.md (previously: "Prefer Opus for planning, design and review, Sonnet for carrying out the planned work, and Haiku for small, clearly defined tasks."). Opus workers are an escalation, not a default; GPT workers give a second model family's review. |
| P-I | When asking to take an action, offer to do it this once, not do it, or do something else; for actions that will recur, also offer to do it from now on without asking. | Routine actions stop needing a question once approved, a real alternative is always on the table, and every action — including a standing approval — stays my choice, with less oversight as trust is earned. | Stated by you mid-build, 2026-11-29. Also recorded in `~/.claude/CLAUDE.md` until the store exists. |
| P-J | When the user chooses to approve an action from now on, ask how far that approval reaches: this session, this project, or all projects. | A standing approval should reach only as far as the user intends. | Your answer about reach, 2026-11-29. **Approved relation: P-J refines P-I.** Also recorded in `~/.claude/CLAUDE.md` until the store exists. |
| P-K | Prefer asking before spending money, stating the estimated cost, even when it is small. | I want to see every spend, and the estimate makes the answer quick. | Stated by you, 2026-11-30, about rerunning the evals. **Approved relation: P-K refines P-I** (P-I's choices apply to spending, including "from now on without asking"). Also recorded in `~/.claude/CLAUDE.md` until the store exists. |
| P-L | Before writing for someone, work out who they are and what they already know, then teach what they need as you go. | Because people can only make a real choice about things they understand, and they don't know what we know: someone who just installed the plugin knows its promise, not how it works. | Stated by you, 2026-12-04, while running onboarding ("it's our job to educate them as we walk them through the onboarding process"). Recorded in the store as P-J6YQSV2. |

**Terms** (all approved):

| # | Term | Definition |
|---|---|---|
| T1 | **user-owned state** | Anything the user would notice, care about, or have to clean up. Includes project and home files, settings and config (including CLAUDE.md), git state, installed software, and anything sent to an external service. Excludes T2. |
| T2 | **internal bookkeeping** | A tool's own working files in its own data directory, deletable without the user losing anything. Examples: markers, caches, session journals awaiting review. Not: anything the user is expected to read, edit or commit. |
| T3 | **principle** | As defined in §1. |
| T4 | **requirement** | As defined in §1. |

**Open checks, run during onboarding:**
1. P-G's rationale.
2. Ask "why?" behind R6 (picking a card approves it) and R12 (plain, labeled cards) to find the principles behind them. R12 may come from P-L; I inferred that, and you haven't confirmed it.
3. A proposed relation, P-F `refines` P-C. I inferred it; you haven't confirmed it.
4. Confirm the model-default settings: `maturity.thresholds` and `strength.firming`.

**Rejected, recorded as a Case so it isn't proposed again:** "When the user didn't ask for my tool, it stays out of the way." You rejected it because this system is meant to be always on and to raise principles proactively.

## Appendix B: Lessons from the elicitation experiment (now built into the protocol)

1. Cards need labeled fields, plain-language explanations of values, an onboarding walkthrough and a legend you can call up again (R12).
2. Putting the card in the option preview and treating a pick as approval gives one interaction per principle (R6).
3. My `(Recommended)` defaults lost 2 of 4 times, both toward more user control (P-F).
4. The notes you added to your answers held the most useful information. The protocol must turn notes into follow-up checks.
5. Mined candidates need verbatim evidence, the boundary, term definitions, and a check that they generalize beyond the source context. Mined #2 failed on that last one (R13).
6. Load-bearing words such as "user-owned" and "state" need Terms before a principle can be applied consistently.
7. Early principles shouldn't use absolute language (P-E). I had proposed `must` for five; the strength I propose is a model prior, just as my "(Recommended)" label is.
8. Most of my first "principles" were really requirements for this tool. Asking "why?" about a requirement finds the principle behind it; the requirement itself belongs in the plan (§1, §2).

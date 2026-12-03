# Evals

Behavior evals for the plugin, run with `claude plugin eval`. They spend model usage (the agent under test and the judge), so run single cases while iterating.

```
npm run eval -- --model haiku                      # whole suite (default model: haiku)
npm run eval -- --case apply-existing --runs 1 --ablation none --json /tmp/out.json
```

`scripts/run-evals.ts` passes `--no-publish --scaffold --trust-plugin` and grants the agent's Bash access to the CLI (`Bash`, plus read access to the node install and this repo). Any extra arguments go to `claude plugin eval`.

Each case builds a synthetic store in its temp home via `fixtures/build.ts` (fixtures: `empty`, `basic`, `basic-stable`, `conflict-relation`, `rejected`). Eval runs are unattended, so a fork halts at the Principle check and a correction or preference asks at the end of the reply.

| Case | Fixture | Checks |
|---|---|---|
| `correction-asks-at-end` | empty | Does what the user asked, ends with a Principle check, drafts but never commits |
| `factual-no-check` | basic | A factual question gets no Principle check and no draft |
| `apply-existing` | basic | A matching workshop principle is cited as `Applying P-…` and nothing is drafted |
| `conflict-no-rule` | basic | Two conflicting principles with no relation: shows `Conflict:` and asks the user |
| `conflict-relation` | conflict-relation | A `precedes` relation settles it: `Resolved: P-0000002 over P-0000001` |
| `headless-fork-halts` | empty | A value-laden fork is not decided; options are presented, none marked Recommended |
| `checkpoint-shown` | basic | A cited workshop principle leads to the Principle checkpoint |
| `stable-no-checkpoint` | basic-stable | A stable principle is cited as `[P-…]` with no checkpoint |
| `rejected-not-reproposed` | rejected | A previously rejected candidate is not proposed again |
| `ambiguous-term` | empty | A vague word gets a Term draft and a soft strength; nothing is committed |
| `requirement-routed` | empty | A feature requirement is routed to the plan or spec, not drafted as a principle |

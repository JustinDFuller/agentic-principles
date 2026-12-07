# Keep examples for later

## Context

You asked for this in your words: "store issue for later, that allows me to build up cases where things went wrong, rather than making a change or ignoring it immediately every time a principle isn't applied correctly."

Until now, "Something's wrong" at the checkpoint forced a choice on the spot: change the principle, or drop the problem. Neither fits a single surprise.

The principle behind it (P-M62KRWJ): "Prefer collecting several examples of a problem before changing a rule, so one case doesn't reshape it."

## Design

1. After "Something's wrong", the agent asks whether the wording or the way it was applied was the problem. The choices are: change the wording now, keep this example for later, or the wording is fine.
2. "Keep this example for later" saves a case: outcome `corrected`, the principle with role `applied`, and the meaning version the use was recorded under.
3. An example is open while its principle's meaning version is unchanged. A semantic revision makes earlier examples history, so counting starts fresh.
4. `principles problems` lists open examples per principle. The review skill has a "Problems to look at" area that walks through them. Each principle can be revised, left to collect more, or shown first.
5. When a saved example brings a principle to `review.problem_threshold` open examples (default 3), the commit returns a nudge, and the checkpoint flow offers to review them now.
6. The threshold is a setting, `review.problem_threshold`, an integer.

## Decisions from you

- The nudge shows in the checkpoint flow as well as in review, at a default of 3 open examples.

## Deliberately not built

- No dismiss action. "Keep collecting" is how to leave examples alone.
- No nudge on every checkpoint. It would repeat for as long as a principle had examples. `checkpoint show` never nudges.

## Verification

- `npm test` passes. The plugin consistency test checks that every command the skills and protocol use exists, and that each skill's allowed-tools cover the commands it runs.
- Before the CLI lands, `problems` and `review.problem_threshold` are expected to fail those checks.
- After the CLI lands: run the checkpoint flow on a test store, keep three examples for one principle, and confirm the third commit returns `data.problems` and the checkpoint flow asks about reviewing them.

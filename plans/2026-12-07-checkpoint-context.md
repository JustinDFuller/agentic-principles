# Show the context of each checkpoint use

## Context

You asked for this in your words: "There is simply too much left unsaid so that I don't know how to answer it. These questions need to give enough information that the person can answer the question. For example, when you said you cited it, why exactly did you cite it? What was the message? I really need a lot more information."

The checkpoint question was: "Checkpoint e5d3d6c46786: I cited your principle P-M62KRWJ (collect several examples before changing a rule) in a message that only confirmed two details of the nudge feature. Was it a fair use of the principle?"

The cause: the journal kept only the principle's id and wording, so nothing recorded what you asked, which paragraph cited the principle, or why it exists.

## Design

1. When a use is recorded, the journal also keeps three one-line pieces of context: your request for that turn, the paragraph of the reply that cited the principle, and the principle's rationale.
2. `checkpoint show` displays them under each use as `You said:`, `I wrote:` and `Reason:`. Old entries show `(not recorded)`.
3. The checkpoint question carries them. It says what you asked, what the agent wrote, which principle it is, and why it exists.
4. The protocol card tells the agent to cite a principle only when it changed what it did, and to say how in the same sentence.

## Deliberately not built

- No automatic judgment of whether a citation was fair. You still decide.
- A prompt that arrives as an automated message, such as a subagent report, is recorded as it arrived.

## Verification

- Replay: a two-paragraph reply with one citation shows only that paragraph as `I wrote:`.
- `npm test` passes.

## Update: what changed, and what a fair citation is

The user confirmed this test. A citation of a principle is fair when all three hold:

1. The agent can name a specific choice the principle changed: something it did, wrote or avoided that would otherwise have gone differently.
2. That choice is what the principle actually says to do.
3. The situation is one the principle covers (its "applies to" line).

It fails in three ways: a name-drop (nothing changed), misapplied (the opposite of what it says, or more than it says), or wrong place (outside what it covers).

The journal also records `effect`: the sentence of the reply that says what the principle changed. The checkpoint shows it on its own line, under `What changed:`. A citation with no stated effect shows `(none stated: this may be a name-drop)`. The question to the user carries the effect, so the user can check the first condition directly.

## Update: whose words

The user said: "'You said' seems almost like something YOU handed to a subagent. That was not something I ever sent to you, those are not my words."

The cause: any text that started a turn was recorded as the user's request. A helper agent's report or a background-task notification could start a turn, so the checkpoint showed automated text as the user's words.

The fix: the journal keeps the user's last real message as `request`. Automated prompts never replace it. A turn started by one is flagged `automated: true`. The checkpoint shows `Your message:` and, for such turns, a `This turn:` line saying it started from an automated report.

## Update: an explicit marker

The guess picked sentences that were not effects. It often chose a nearby sentence that said nothing about what the principle changed. So the plugin no longer guesses. The agent now writes `changed:` after the citation, and the plugin records the text after it. If `changed:` is missing, the checkpoint says so and flags a possible name-drop. It never fills in a guess.

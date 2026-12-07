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

# agentic-principles

A principle-first agent. It finds out what you consider "good", records those principles, and works from them, even where they differ from the model's trained defaults.

- **Principles** are higher-order beliefs about how things should generally be done. They live in the principle store.
- **Requirements** are specific expectations for a specific project or feature. They belong in plans, specs and requirements docs, not in the principle store.

## Status

Version 1 is built and under review. It has not yet been used day to day.

## Install

Needs Node 22.18 or later. In your shell:

```sh
claude plugin marketplace add JustinDFuller/agentic-principles
claude plugin install principles@agentic-principles
```

Then start Claude Code and run `/principles:onboard`. It explains how the plugin works as it sets it up.

To get updates, run `claude plugin update principles@agentic-principles`, or turn on auto-update for the `agentic-principles` marketplace under **Marketplaces** in `/plugin`.

## Work on the plugin

To run Claude Code against a local checkout instead of the installed copy:

```sh
claude --plugin-dir <path to this repo>
```

Edits take effect at the next session, or after `/reload-plugins`.

## Read more

- [`PROTOCOL.md`](PROTOCOL.md): how the agent works with principles
- [`docs/architecture.md`](docs/architecture.md): how the code is organized
- [`docs/file-format.md`](docs/file-format.md): what the store files look like
- [`plans/`](plans/): the design and planning notes

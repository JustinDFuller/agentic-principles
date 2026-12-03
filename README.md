# agentic-principles

A principle-first agent. It finds out what you consider "good", records those principles, and works from them, even where they differ from the model's trained defaults.

- **Principles** are higher-order beliefs about how things should generally be done. They live in the principle store.
- **Requirements** are specific expectations for a specific project or feature. They belong in plans, specs and requirements docs, not in the principle store.

## Status

Version 1 is built and under review. It has not yet been used day to day.

## Try it

Run Claude Code with this repo as a plugin, then run onboarding:

```sh
claude --plugin-dir <path to this repo>
```

```
/principles:onboard
```

Needs Node 22.18 or later.

## Read more

- [`PROTOCOL.md`](PROTOCOL.md): how the agent works with principles
- [`docs/architecture.md`](docs/architecture.md): how the code is organized
- [`docs/file-format.md`](docs/file-format.md): what the store files look like
- [`plans/`](plans/): the design and planning notes

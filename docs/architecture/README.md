# Architecture

How `ai-dev-workflow` is built, in the views of the [C4 model](https://c4model.com). Every element names its source in a
comment. Decisions are in [`docs/adr/`](../adr/README.md).

| Diagram | Shows |
|---|---|
| [System context](diagrams/context.md) | Who uses adw, and the systems it works with |
| [Containers](diagrams/containers.md) | The parts that run separately, and how they communicate |
| [Deployment](diagrams/deployment.md) | Where each part runs, and how it is built and published |
| [Components: CLI](diagrams/cli.md) | The modules of the `adw` command, `adw e2e` included |
| [Components: self-test](diagrams/selftest.md) | How this repo's E2E self-test uses the shipped modules |

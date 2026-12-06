# Deployment

```mermaid
flowchart LR
  %% source: AGENTS.md
  subgraph host["Developer machine or CI container"]
    %% source: AGENTS.md, src/server.mjs
    proc["node src/server.mjs<br/>[Process]"]
  end
  %% source: AGENTS.md
  browser(["Browser"]) -- "HTTP :3000" --> proc
```

There is no build pipeline or registry: the app runs from the checkout.

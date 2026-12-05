# Architecture

demo-todo is one Node process that serves the todo list page and its JSON API and keeps the todos in
memory. It talks to nothing outside itself.

## Deployment

```mermaid
flowchart LR
  %% source: AGENTS.md
  browser([Browser])
  subgraph app["demo-todo (node src/server.mjs)"]
    %% source: src/server.mjs, src/app.mjs
    api[HTTP server: list page + /todos API]
    %% source: src/store.mjs
    store[(In-memory todo store)]
  end
  %% source: src/server.mjs, AGENTS.md
  browser -- "HTTP :3000, inbound" --> api
  %% source: src/app.mjs
  api --> store
```

## Components

The app has no module grouping (three files in `src/`), so it has no component diagram.

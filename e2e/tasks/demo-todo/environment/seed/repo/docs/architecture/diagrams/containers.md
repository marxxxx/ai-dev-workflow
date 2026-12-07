# Containers

```mermaid
flowchart LR
  %% source: AGENTS.md
  user(["User<br/>[Person]"])
  %% source: AGENTS.md
  subgraph system["demo-todo<br/>[Software system]"]
    %% source: src/app.mjs, public/index.html
    app["Web app and API<br/>[Container: Node 24]"]
  end
  %% source: src/server.mjs, AGENTS.md
  user -- "HTTP JSON (/todos) + the list page, :3000" --> app
```

The todos live in an in-memory store inside the app (src/store.mjs); nothing is persisted.

# Containers

```mermaid
flowchart LR
  %% source: AGENTS.md
  user(["User<br/>[Person]"])
  %% source: AGENTS.md
  subgraph system["demo-todo<br/>[Software system]"]
    %% source: src/DemoTodo/Program.cs, src/DemoTodo/Components
    app["Web app and API<br/>[Container: ASP.NET Core / Blazor Server]"]
  end
  %% source: src/DemoTodo/Program.cs, AGENTS.md
  user -- "HTTP JSON (/todos) + Blazor Server page (SignalR), :3000" --> app
```

The todos live in an in-memory store inside the app (src/DemoTodo/TodoStore.cs); nothing is persisted.

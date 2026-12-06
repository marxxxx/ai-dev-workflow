# Architecture

demo-todo is a todo list with a JSON API: one process serves the list page and the API and keeps the todos in memory.
It uses no external systems. Views follow the C4 model; see [deployment.md](deployment.md) for where
it runs.

## System context

```mermaid
flowchart LR
  %% source: AGENTS.md
  user(["User<br/>[Person]"])
  %% source: AGENTS.md
  system["demo-todo<br/>[Software system]"]
  %% source: AGENTS.md
  user -- "uses the list page and the API" --> system
```

## Containers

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

## Components

The app has no module grouping (one `DemoTodo` namespace; the `Components` folders are Blazor's scaffolding), so it has no component diagram.

# Architecture

demo-todo is one ASP.NET Core process (Blazor Server) that serves the todo list page and a JSON API
and keeps the todos in memory. It talks to nothing outside itself.

## Deployment

```mermaid
flowchart LR
  %% source: AGENTS.md
  browser([Browser])
  subgraph app["DemoTodo (dotnet run --project src/DemoTodo)"]
    %% source: src/DemoTodo/Program.cs
    web[Blazor Server list page + /todos API]
    %% source: src/DemoTodo/TodoStore.cs
    store[(In-memory TodoStore, singleton)]
  end
  %% source: AGENTS.md
  browser -- "HTTP + SignalR :3000, inbound" --> web
  %% source: src/DemoTodo/Program.cs
  web --> store
```

## Components

The app has no module grouping (one `DemoTodo` namespace; the `Components` folders are Blazor's
scaffolding), so it has no component diagram.

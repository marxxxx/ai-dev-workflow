# Deployment

```mermaid
flowchart LR
  %% source: AGENTS.md
  subgraph host["Developer machine or CI container<br/>[Deployment node]"]
    %% source: AGENTS.md, src/DemoTodo/Program.cs
    app["Web app and API<br/>[Container: ASP.NET Core / Blazor Server]"]
  end
  %% source: AGENTS.md
  browser["Web browser<br/>[Deployment node]"] -- "HTTP :3000" --> app
```

There is no build pipeline or registry: the app runs from the checkout (`dotnet run --project src/DemoTodo`).

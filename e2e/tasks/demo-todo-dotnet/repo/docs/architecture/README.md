# Architecture

demo-todo is a todo list with a JSON API: one process serves the list page and the API and keeps the todos in memory.
It uses no external systems. The diagrams follow the C4 model:

- [System context](diagrams/context.md)
- [Containers](diagrams/containers.md)
- [Deployment](diagrams/deployment.md)

The app has no module grouping (one `DemoTodo` namespace; the `Components` folders are Blazor's scaffolding), so it has no component diagram.

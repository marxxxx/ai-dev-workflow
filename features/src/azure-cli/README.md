# azure-cli

Installs the pinned Azure CLI from the Microsoft apt repository, the pinned `azure-devops` extension
(in `/opt/azure-cli/extensions`, set as `AZURE_EXTENSION_DIR`; telemetry off) and the pinned Azure DevOps
MCP server (`mcp-server-azuredevops` on the toolstack `PATH`). The `ado` MCP server itself is registered from
the project configs. Needs a Debian base image of the pinned release (currently Debian 12, bookworm) and Node 24 or newer.

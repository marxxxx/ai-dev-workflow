#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "az version" az version --output none
check "az devops --help" az devops --help
check "mcp-server-azuredevops --version" mcp-server-azuredevops --version
check "containerEnv is set" bash -c '[ "$AZURE_EXTENSION_DIR" = /opt/azure-cli/extensions ] && [ "$AZURE_CORE_COLLECT_TELEMETRY" = false ]'
# VS Code forwards credential requests to the host's Git Credential Manager, which needs the path for dev.azure.com.
check "useHttpPath for dev.azure.com in the system git config" bash -c '[ "$(git config --system --get credential.https://dev.azure.com.usehttppath)" = true ]'
check "the dev.azure.com credential section is written once" bash -c '[ "$(grep -cxF "[credential \"https://dev.azure.com\"]" /etc/gitconfig)" = 1 ]'
reportResults

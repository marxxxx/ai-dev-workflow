#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "az version" az version --output none
check "az devops --help" az devops --help
check "mcp-server-azuredevops --version" mcp-server-azuredevops --version
check "containerEnv is set" bash -c '[ "$AZURE_EXTENSION_DIR" = /opt/azure-cli/extensions ] && [ "$AZURE_CORE_COLLECT_TELEMETRY" = false ]'
reportResults

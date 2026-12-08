#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "Roslyn language server is provisioned" bash -c 'ls /opt/serena-runtime/ls/ | grep -x CSharpLanguageServer'
check "a Roslyn package directory exists" bash -c 'ls /opt/serena-runtime/ls/CSharpLanguageServer | grep -q roslyn-language-server'
check "marker forwards the .NET variables" node -e '
const m = JSON.parse(require("fs").readFileSync("/usr/local/share/adw/features.d/serena.json", "utf8"));
process.exit(JSON.stringify(m.mcp.envVars) === JSON.stringify(["ArtifactsPath", "NUGET_PACKAGES", "DOTNET_ROOT", "DOTNET_CLI_TELEMETRY_OPTOUT"]) ? 0 : 1)'
reportResults

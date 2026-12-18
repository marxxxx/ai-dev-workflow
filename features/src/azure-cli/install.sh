#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
TOOLS=/opt/agent-tools
PREFIX="$TOOLS/azure-cli"
export AZURE_EXTENSION_DIR=/opt/azure-cli/extensions
export AZURE_CORE_COLLECT_TELEMETRY=false

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"
# shellcheck disable=SC1091
. /etc/os-release
# The Microsoft apt suite follows the pin's ~<codename> suffix (e.g. 2.94.0-1~bookworm).
SUITE="${AZURE_CLI_VERSION##*~}"
if [[ "${ID:-}" != debian || "${VERSION_CODENAME:-}" != "$SUITE" ]]; then
  echo "adw azure-cli: the pinned Azure CLI (${AZURE_CLI_VERSION}) needs Debian (${SUITE}); found ${PRETTY_NAME:-unknown}" >&2
  exit 1
fi

command -v node >/dev/null 2>&1 || { echo 'adw azure-cli: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw azure-cli: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
need=()
command -v curl >/dev/null 2>&1 || need+=(curl)
command -v gpg >/dev/null 2>&1 || need+=(gnupg)
if ((${#need[@]})); then
  apt-get update
  apt-get install -y --no-install-recommends ca-certificates "${need[@]}"
fi

install -d -m 0755 "$ADW/pins"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/azure-cli.env"

# Honours the proxy and CA environment (curl, apt, az, npm). The apt repository is mutable, as in the image.
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://packages.microsoft.com/keys/microsoft.asc -o /tmp/microsoft.asc
gpg --dearmor --yes -o /etc/apt/keyrings/microsoft.gpg /tmp/microsoft.asc
rm /tmp/microsoft.asc
chmod go+r /etc/apt/keyrings/microsoft.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/microsoft.gpg] https://packages.microsoft.com/repos/azure-cli/ ${SUITE} main" \
  > /etc/apt/sources.list.d/azure-cli.list
apt-get update
apt-get install -y --no-install-recommends "azure-cli=${AZURE_CLI_VERSION}"
rm -rf /var/lib/apt/lists/*

# VS Code's credential helper forwards to the host's Git Credential Manager, which reads the Azure DevOps organization
# from the request path: git sends it only with useHttpPath. Git for Windows sets that in the host's system config,
# which VS Code does not copy. System config, not ~/.gitconfig: VS Code replaces that with the host's when it connects.
if ! grep -qxF '[credential "https://dev.azure.com"]' /etc/gitconfig 2>/dev/null; then
  printf '[credential "https://dev.azure.com"]\n\tuseHttpPath = true\n' >> /etc/gitconfig
fi
chmod 0644 /etc/gitconfig

# Extensions live in the image, not in the persisted ~/.azure. What az writes besides (config, logs) goes to a
# throwaway directory: ~/.azure may already be the toolstack's link into the state volume.
az_config="$(mktemp -d)"
AZURE_CONFIG_DIR="$az_config" az extension add --name azure-devops --version "${AZURE_DEVOPS_EXTENSION_VERSION}" --yes --only-show-errors
rm -rf "$az_config"
chmod -R a+rX "$AZURE_EXTENSION_DIR"

install -d -m 0755 "$TOOLS" "$TOOLS/node_modules/.bin" "$PREFIX"
install -m 0644 "$FEATURE_DIR/package.json" "$FEATURE_DIR/package-lock.json" "$PREFIX/"
npm ci --prefix "$PREFIX" --omit=dev --no-audit --no-fund
npm cache clean --force >/dev/null 2>&1 || true
ln -sfn "$PREFIX/node_modules/.bin/mcp-server-azuredevops" "$TOOLS/node_modules/.bin/mcp-server-azuredevops"
chmod -R a+rX "$TOOLS"

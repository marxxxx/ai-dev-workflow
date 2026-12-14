#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLS=/opt/agent-tools
PREFIX="$TOOLS/node-stack"

# shellcheck disable=SC1091
. /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in
  *debian*|*ubuntu*) ;;
  *) echo 'adw node-stack: needs a Debian or Ubuntu base image (apt)' >&2; exit 1 ;;
esac

command -v node >/dev/null 2>&1 || { echo 'adw node-stack: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw node-stack: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
# The headless JRE runs Java-based Node tooling such as @openapitools/openapi-generator-cli.
apt-get update
apt-get install -y --no-install-recommends build-essential default-jre-headless g++ make python3
rm -rf /var/lib/apt/lists/*
gcc --version
java -version

# Honours HTTPS_PROXY / NODE_EXTRA_CA_CERTS from the environment.
install -d -m 0755 "$TOOLS" "$TOOLS/node_modules/.bin" "$PREFIX"
install -m 0644 "$FEATURE_DIR/package.json" "$FEATURE_DIR/package-lock.json" "$PREFIX/"
npm ci --prefix "$PREFIX" --omit=dev --no-audit --no-fund
npm cache clean --force >/dev/null 2>&1 || true
for bin in pnpm yarn tsc typescript-language-server; do
  ln -sfn "$PREFIX/node_modules/.bin/$bin" "$TOOLS/node_modules/.bin/$bin"
done
chmod -R a+rX "$TOOLS"

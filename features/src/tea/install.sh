#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw

# shellcheck disable=SC1091
. /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in
  *debian*|*ubuntu*) ;;
  *) echo 'adw tea: needs a Debian or Ubuntu base image' >&2; exit 1 ;;
esac

export DEBIAN_FRONTEND=noninteractive
if ! command -v curl >/dev/null 2>&1; then
  apt-get update
  apt-get install -y --no-install-recommends ca-certificates curl
  rm -rf /var/lib/apt/lists/*
fi

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"
install -d -m 0755 "$ADW/pins"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/tea.env"

# Checked against the checksum published next to the binary. curl honours the proxy and CA environment.
workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
file="tea-${TEA_VERSION}-linux-$(dpkg --print-architecture)"
cd "$workdir"
curl -fsSLO "https://dl.gitea.com/tea/${TEA_VERSION}/${file}"
curl -fsSLO "https://dl.gitea.com/tea/${TEA_VERSION}/${file}.sha256"
sha256sum -c "${file}.sha256"
install -m 0755 "${file}" /usr/local/bin/tea

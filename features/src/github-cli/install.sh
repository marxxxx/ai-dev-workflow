#!/usr/bin/env bash
set -euo pipefail

# shellcheck disable=SC1091
. /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in
  *debian*|*ubuntu*) ;;
  *) echo 'adw github-cli: needs a Debian or Ubuntu base image' >&2; exit 1 ;;
esac

export DEBIAN_FRONTEND=noninteractive
need=()
command -v curl >/dev/null 2>&1 || need+=(curl)
if ((${#need[@]})); then
  apt-get update
  apt-get install -y --no-install-recommends ca-certificates "${need[@]}"
fi

# Honours the proxy and CA environment (curl, apt). The apt repository is mutable, as in the image.
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
  -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
  > /etc/apt/sources.list.d/github-cli.list
apt-get update
apt-get install -y --no-install-recommends gh
rm -rf /var/lib/apt/lists/*
gh --version >/dev/null

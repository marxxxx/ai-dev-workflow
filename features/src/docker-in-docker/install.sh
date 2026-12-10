#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"
# shellcheck disable=SC1091
. /etc/os-release
# The docker.com apt suite follows the pins' ~debian.<n>~<codename> suffix (e.g. 5:29.10.1-1~debian.12~bookworm).
SUITE="${DOCKER_CE_VERSION##*~}"
if [[ "${ID:-}" != debian || "${VERSION_CODENAME:-}" != "$SUITE" ]]; then
  echo "adw docker-in-docker: the pinned Docker (${DOCKER_CE_VERSION}) needs Debian (${SUITE}); found ${PRETTY_NAME:-unknown}" >&2
  exit 1
fi

command -v node >/dev/null 2>&1 || { echo 'adw docker-in-docker: needs Node 24 or newer, found none' >&2; exit 1; }
if (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  echo "adw docker-in-docker: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi

REMOTE_USER="$(cat "$ADW/remote-user" 2>/dev/null || true)"
REMOTE_USER="${REMOTE_USER:-${_REMOTE_USER:-}}"
if [[ -z "$REMOTE_USER" || "$REMOTE_USER" == root ]]; then
  echo 'adw docker-in-docker: needs a non-root remote user (install the toolstack Feature first or set remoteUser)' >&2
  exit 1
fi
id "$REMOTE_USER" >/dev/null 2>&1 || { echo "adw docker-in-docker: unknown user ${REMOTE_USER}" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
need=(iptables pigz xz-utils e2fsprogs procps)
command -v curl >/dev/null 2>&1 || need+=(curl)
command -v gpg >/dev/null 2>&1 || need+=(gnupg)
apt-get update
apt-get install -y --no-install-recommends ca-certificates "${need[@]}"

install -d -m 0755 "$ADW" "$ADW/pins" "$ADW/startup.d"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/docker-in-docker.env"

# Honours the proxy and CA environment (curl, apt). The apt repository is mutable, as in the image.
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod go+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${SUITE} stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y --no-install-recommends \
  "docker-ce=${DOCKER_CE_VERSION}" "docker-ce-cli=${DOCKER_CLI_VERSION}" "containerd.io=${CONTAINERD_VERSION}" \
  "docker-buildx-plugin=${DOCKER_BUILDX_VERSION}" "docker-compose-plugin=${DOCKER_COMPOSE_VERSION}"
rm -rf /var/lib/apt/lists/*

getent group docker >/dev/null || groupadd --system docker
usermod -aG docker "$REMOTE_USER"

install -m 0755 "$FEATURE_DIR/entrypoint.sh" "$ADW/dind-entrypoint.sh"
install -m 0644 "$FEATURE_DIR/docker-proxy-config.mjs" "$ADW/docker-proxy-config.mjs"
# Mirrors the container's proxy variables into the remote user's ~/.docker/config.json on every start.
cat > "$ADW/startup.d/30-docker-proxy" <<'HOOK'
#!/usr/bin/env bash
exec node /usr/local/share/adw/docker-proxy-config.mjs
HOOK
chmod 0755 "$ADW/startup.d/30-docker-proxy"

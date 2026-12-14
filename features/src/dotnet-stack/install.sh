#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
STATE=/var/lib/adw/state
DOTNET_ROOT=/usr/share/dotnet

# shellcheck disable=SC1091
. "$FEATURE_DIR/pins.env"
# shellcheck disable=SC1091
. /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in
  *debian*|*ubuntu*) ;;
  *) echo 'adw dotnet-stack: needs a Debian base image (apt)' >&2; exit 1 ;;
esac
# libicu72 exists only in Debian 12.
if [[ "${ID:-}" != debian || "${VERSION_CODENAME:-}" != bookworm ]]; then
  echo "adw dotnet-stack: needs Debian 12 (bookworm), which provides libicu72; found ${PRETTY_NAME:-unknown}" >&2
  exit 1
fi

REMOTE_USER="${_REMOTE_USER:-root}"
REMOTE_HOME="${_REMOTE_USER_HOME:-$(getent passwd "$REMOTE_USER" | cut -d: -f6)}"
[[ -n "$REMOTE_HOME" ]] || { echo "adw dotnet-stack: no home directory for $REMOTE_USER" >&2; exit 1; }
REMOTE_GROUP="$(id -gn "$REMOTE_USER")"

export DEBIAN_FRONTEND=noninteractive
need=(libicu72 libnss3-tools libssl3 openssl)
command -v curl >/dev/null 2>&1 || need+=(curl ca-certificates)
# libnss3-tools (certutil) and openssl let dotnet dev-certs trust its certificate on Linux.
apt-get update
apt-get install -y --no-install-recommends "${need[@]}"
rm -rf /var/lib/apt/lists/*

install -d -m 0755 "$ADW/pins" "$ADW/startup.d"
install -m 0644 "$FEATURE_DIR/pins.env" "$ADW/pins/dotnet-stack.env"

# Debian's /etc/profile resets PATH, so a login shell (bash -l) would lose the Feature's containerEnv
# prepends: put them back there, once.
cat > /etc/profile.d/adw-dotnet-path.sh <<'PROFILE'
for _adw_dir in /opt/dotnet-tools; do
  case ":$PATH:" in *":$_adw_dir:"*) ;; *) PATH="$_adw_dir:$PATH" ;; esac
done
export PATH
unset _adw_dir
PROFILE
chmod 0644 /etc/profile.d/adw-dotnet-path.sh

# Honours the proxy and CA environment (curl, dotnet-install, NuGet).
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 DOTNET_NOLOGO=1 DOTNET_ROOT
curl -fsSL https://dot.net/v1/dotnet-install.sh -o /tmp/dotnet-install.sh
chmod +x /tmp/dotnet-install.sh
/tmp/dotnet-install.sh --version "${DOTNET_SDK_VERSION}" --install-dir "$DOTNET_ROOT"
rm /tmp/dotnet-install.sh
chmod -R a+rX "$DOTNET_ROOT"
ln -sfn "$DOTNET_ROOT/dotnet" /usr/local/bin/dotnet

# dotnet-ef goes to /opt/dotnet-tools; its restore uses a throwaway cache.
NUGET_PACKAGES=/tmp/nuget-packages dotnet tool install dotnet-ef --version "${DOTNET_EF_VERSION}" --tool-path /opt/dotnet-tools
rm -rf /tmp/nuget-packages
chmod -R a+rX /opt/dotnet-tools

# The development certificate and its trust live in the state volume (the fixed SSL_CERT_DIR names it). A state
# volume that exists from before this Feature lacks the directories: the toolstack entrypoint creates every entry
# of state-dirs.
# An existing home keeps its mode; config the base image ships there moves into the state tree.
install -d -o "$REMOTE_USER" -g "$REMOTE_GROUP" -m 0755 "$STATE" "$STATE/home"
touch "$ADW/state-dirs"
[[ -d "$REMOTE_HOME" ]] || install -d -o "$REMOTE_USER" -g "$REMOTE_GROUP" -m 0755 "$REMOTE_HOME"
for rel in .aspnet .pki; do
  install -d -o "$REMOTE_USER" -g "$REMOTE_GROUP" -m 0755 "$STATE/home/$rel"
  if [[ -d "$REMOTE_HOME/$rel" && ! -L "$REMOTE_HOME/$rel" ]]; then
    cp -a "$REMOTE_HOME/$rel/." "$STATE/home/$rel/"
    chown -R "$REMOTE_USER:$REMOTE_GROUP" "$STATE/home/$rel"
  fi
  rm -rf "${REMOTE_HOME:?}/$rel"
  ln -s "$STATE/home/$rel" "$REMOTE_HOME/$rel"
  chown -h "$REMOTE_USER:$REMOTE_GROUP" "$REMOTE_HOME/$rel"
  grep -qxF "home/$rel" "$ADW/state-dirs" || echo "home/$rel" >> "$ADW/state-dirs"
done

install -m 0755 "$FEATURE_DIR/trust-dev-cert.sh" "$ADW/startup.d/10-trust-dev-cert"

# Build output and packages stay out of the bind mount (obj/project.assets.json holds absolute paths).
# A fresh volume takes owner and content from this directory; the toolstack entrypoint repairs a foreign owner.
CACHE=/var/cache/adw/dotnet
install -d -o "$REMOTE_USER" -g "$REMOTE_GROUP" -m 0755 "$CACHE" "$CACHE/artifacts" "$CACHE/nuget" "$CACHE/nuget/packages"
touch "$ADW/owned-mounts"
grep -qxF "$CACHE" "$ADW/owned-mounts" || echo "$CACHE" >> "$ADW/owned-mounts"

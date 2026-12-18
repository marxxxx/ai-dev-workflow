#!/usr/bin/env bash
set -euo pipefail

FEATURE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADW=/usr/local/share/adw
STATE=/var/lib/adw/state
TOOLS=/opt/agent-tools

# shellcheck disable=SC1091
. /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in
  *debian*|*ubuntu*) ;;
  *) echo 'adw toolstack: needs a Debian or Ubuntu base image' >&2; exit 1 ;;
esac

command -v node >/dev/null 2>&1 || { echo 'adw toolstack: needs Node 24 or newer, found none' >&2; exit 1; }
node_major="$(node -p 'process.versions.node.split(".")[0]')"
if (( node_major < 24 )); then
  echo "adw toolstack: needs Node 24 or newer, found $(node -v)" >&2
  exit 1
fi

REMOTE_USER="${_REMOTE_USER:-root}"
REMOTE_HOME="${_REMOTE_USER_HOME:-$(getent passwd "$REMOTE_USER" | cut -d: -f6)}"
[[ -n "$REMOTE_HOME" ]] || { echo "adw toolstack: no home directory for $REMOTE_USER" >&2; exit 1; }
REMOTE_GROUP="$(id -gn "$REMOTE_USER")"

# Shared layout: the contract of every other Feature and of adw-configure.
install -d -m 0755 "$ADW" "$ADW/bin" "$ADW/lib" "$ADW/features.d" "$ADW/startup.d" "$ADW/harness" "$ADW/pins"
printf '%s\n' "$REMOTE_USER" > "$ADW/remote-user"
# Other Features append to these lists, possibly before this one installs: create them, never truncate.
touch "$ADW/owned-mounts" "$ADW/state-dirs"
chmod 0644 "$ADW/remote-user" "$ADW/owned-mounts" "$ADW/state-dirs"

# The host .git and the outbox are bind mounts owned by the host user, which git refuses without safe.directory.
# System config, not ~/.gitconfig: an IDE replaces that with the host's when it connects (VS Code), dropping the
# seed's --global entries. Written directly, so git need not be installed yet.
for trusted in /var/lib/adw/host.git /var/lib/adw/outbox.git; do
  if ! grep -qxF "	directory = $trusted" /etc/gitconfig 2>/dev/null; then
    printf '[safe]\n\tdirectory = %s\n' "$trusted" >> /etc/gitconfig
  fi
done
chmod 0644 /etc/gitconfig

install -m 0755 "$FEATURE_DIR/entrypoint.sh" "$ADW/entrypoint.sh"
install -m 0755 "$FEATURE_DIR/bin/adw-configure" "$ADW/bin/adw-configure"
# Also reachable without the Feature's PATH (plain docker exec, IDE processes).
ln -sfn "$ADW/bin/adw-configure" /usr/local/bin/adw-configure
install -m 0755 "$FEATURE_DIR/bin/adw-seed-workspace" "$ADW/bin/adw-seed-workspace"
ln -sfn "$ADW/bin/adw-seed-workspace" /usr/local/bin/adw-seed-workspace
# The launcher of Vibe's MCP servers (MCP_ENV_WRAPPER in lib/configure.mjs).
install -m 0755 "$FEATURE_DIR/bin/adw-mcp-env" "$ADW/bin/adw-mcp-env"
# Debian's /etc/profile resets PATH, so a login shell (bash -l) would lose the Feature's containerEnv
# prepends: put them back there, once.
cat > /etc/profile.d/adw-path.sh <<'PROFILE'
for _adw_dir in /opt/agent-tools/node_modules/.bin /usr/local/share/adw/bin; do
  case ":$PATH:" in *":$_adw_dir:"*) ;; *) PATH="$_adw_dir:$PATH" ;; esac
done
export PATH
unset _adw_dir
PROFILE
chmod 0644 /etc/profile.d/adw-path.sh
for file in "$FEATURE_DIR"/lib/*.mjs; do
  case "$file" in *.test.mjs) continue ;; esac
  install -m 0644 "$file" "$ADW/lib/"
done

# The Feature's own npm prefix (honours HTTPS_PROXY / NODE_EXTRA_CA_CERTS from the environment).
install -d -m 0755 "$TOOLS" "$TOOLS/toolstack" "$TOOLS/node_modules/.bin"
install -m 0644 "$FEATURE_DIR/package.json" "$FEATURE_DIR/package-lock.json" "$TOOLS/toolstack/"
npm ci --prefix "$TOOLS/toolstack" --omit=dev --no-audit --no-fund --ignore-scripts
chmod 0755 "$TOOLS"/toolstack/node_modules/@ccusage/ccusage-linux-*/bin/ccusage
npm cache clean --force >/dev/null 2>&1 || true
ln -sf ../../toolstack/node_modules/.bin/ccusage "$TOOLS/node_modules/.bin/ccusage"
# Lets the scripts under $ADW import jsonc-parser and smol-toml.
ln -sfn "$TOOLS/toolstack/node_modules" "$ADW/node_modules"
chmod -R a+rX "$TOOLS" "$ADW"

# State volume layout, owned by the remote user, reached through links from the home directory. Docker copies it
# into an empty volume only; state-dirs lets the entrypoint create what an existing volume lacks.
install -d -o "$REMOTE_USER" -g "$REMOTE_GROUP" -m 0755 "$STATE" "$STATE/home"
# A directory owned by the remote user; one that exists (the base image's home among them) keeps its mode.
owned_dir() {
  if [[ -d "$1" ]]; then chown "$REMOTE_USER:$REMOTE_GROUP" "$1"
  else install -d -o "$REMOTE_USER" -g "$REMOTE_GROUP" -m 0755 "$1"; fi
}
# Creates the directory $2 below $1 and every one between them, one by one, owned by the remote user: `install -d`
# would leave the intermediate ones to root.
owned_dirs() {
  local dir="$1" part
  local -a parts
  IFS=/ read -ra parts <<< "$2"
  for part in "${parts[@]}"; do
    dir="$dir/$part"
    owned_dir "$dir"
  done
}
# Config the base image ships at a linked path moves into the state tree (and so into a fresh state volume).
keep_image_config() {
  [[ -e "$1" && ! -L "$1" ]] || return 0
  if [[ -d "$1" ]]; then cp -a "$1/." "$2/"; else cp -a "$1" "$2"; fi
  chown -R "$REMOTE_USER:$REMOTE_GROUP" "$2"
}
owned_dir "$REMOTE_HOME"
# The workspace volume's mount point: onCreateCommand seeds it as the remote user.
owned_dir /workspace
# With .claude.json below: HOME_ENTRIES in lib/runtime.mjs (runtime.test.mjs keeps the two in step).
paths=(.claude .codex .config/opencode .local/share/opencode .vibe .azure .config/gh .config/tea)
for rel in "${paths[@]}"; do
  owned_dirs "$STATE/home" "$rel"
  [[ "$(dirname "$rel")" == . ]] || owned_dirs "$REMOTE_HOME" "$(dirname "$rel")"
  keep_image_config "$REMOTE_HOME/$rel" "$STATE/home/$rel"
  rm -rf "${REMOTE_HOME:?}/$rel"
  ln -s "$STATE/home/$rel" "$REMOTE_HOME/$rel"
  chown -h "$REMOTE_USER:$REMOTE_GROUP" "$REMOTE_HOME/$rel"
  grep -qxF "home/$rel" "$ADW/state-dirs" || echo "home/$rel" >> "$ADW/state-dirs"
done
keep_image_config "$REMOTE_HOME/.claude.json" "$STATE/home/.claude.json"
rm -f "$REMOTE_HOME/.claude.json"
ln -s "$STATE/home/.claude.json" "$REMOTE_HOME/.claude.json"
chown -h "$REMOTE_USER:$REMOTE_GROUP" "$REMOTE_HOME/.claude.json"

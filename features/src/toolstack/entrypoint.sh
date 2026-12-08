#!/usr/bin/env bash
# Root entrypoint of the toolstack Feature. Keeps the state volume, the mounts the Features
# registered in owned-mounts and the volumes nested in the workspace owned by the remote user,
# then runs the given command. Never fatal: a failed repair only warns.
set -u

ADW=/usr/local/share/adw
STATE="${ADW_STATE:-/var/lib/adw/state}"
WORKSPACE="${ADW_WORKSPACE:-/workspace}"

warn() { printf 'adw entrypoint: warning: %s\n' "$*" >&2; }

# Gives a tree to the remote user without following symlinks or leaving the filesystem. Entries
# that vanish during the walk (another container deleting files) are not failures; only an entry
# that still exists with foreign ownership is.
own_tree() {
  local path owner
  find "$1" -xdev -ignore_readdir_race \( ! -uid "$OWNER_UID" -o ! -gid "$OWNER_GID" \) \
    -exec chown -h "$OWNER_UID:$OWNER_GID" {} + 2>/dev/null && return 0
  while IFS= read -r -d '' path; do
    owner="$(stat -c '%u:%g' -- "$path" 2>/dev/null)" || continue
    [[ "$owner" == "$OWNER_UID:$OWNER_GID" ]] && continue
    warn "$path is still owned by $owner"
    return 1
  done < <(find "$1" -xdev -ignore_readdir_race \( ! -uid "$OWNER_UID" -o ! -gid "$OWNER_GID" \) -print0 2>/dev/null)
}

# Repairs only when the root of the tree has foreign ownership.
repair() {
  local owner
  [[ -e "$1" ]] || return 0
  owner="$(stat -c '%u:%g' -- "$1" 2>/dev/null)" || return 0
  [[ "$owner" == "$OWNER_UID:$OWNER_GID" ]] && return 0
  own_tree "$1" || warn "could not adjust ownership of $1"
}

repair_all() {
  local user path mount
  user="$(cat "$ADW/remote-user" 2>/dev/null)" || { warn 'no remote-user file; ownership not repaired'; return 0; }
  OWNER_UID="$(id -u "$user" 2>/dev/null)" && OWNER_GID="$(id -g "$user" 2>/dev/null)" ||
    { warn "unknown user $user; ownership not repaired"; return 0; }
  [[ "$(id -u)" == 0 ]] || { warn 'not running as root; ownership not repaired'; return 0; }

  repair "$STATE"
  if [[ -r "$ADW/owned-mounts" ]]; then
    while IFS= read -r path || [[ -n "$path" ]]; do
      [[ -n "$path" ]] && repair "$path"
    done < "$ADW/owned-mounts"
  fi
  # Compose or devcontainer mounts may mask project subdirectories with fresh, root-owned volumes.
  while IFS= read -r -d '' mount; do
    repair "$mount"
  done < <(ADW_WORKSPACE="$WORKSPACE" node "$ADW/lib/workspace-mounts.mjs" 2>/dev/null)
}

repair_all || warn 'ownership repair failed'

if [[ $# -gt 0 ]]; then exec "$@"; fi

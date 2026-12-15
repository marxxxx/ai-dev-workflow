#!/usr/bin/env bash
# Root entrypoint of the toolstack Feature. Creates the state directories the Features registered
# in state-dirs that the state volume lacks (Docker copies the image's layout only into an empty
# volume, so a Feature added later would find none), keeps the state volume, the mounts the
# Features registered in owned-mounts and the volumes nested in the workspace owned by the remote
# user, then runs the given command. Never fatal: a failed repair only warns.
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

# Creates each missing directory of a state-dirs entry (a path relative to the state root) for the
# remote user. Never follows a link: an entry that meets one is skipped.
ensure_state_dirs() {
  local rel dir part parts
  [[ -r "$ADW/state-dirs" && -d "$STATE" && ! -L "$STATE" ]] || return 0
  while IFS= read -r rel || [[ -n "$rel" ]]; do
    [[ -n "$rel" ]] || continue
    case "/$rel/" in
      //*|*/../*|*/./*) warn "state-dirs: ignored $rel (not a plain relative path)"; continue ;;
    esac
    dir="$STATE"
    IFS=/ read -r -a parts <<<"$rel"
    for part in "${parts[@]}"; do
      [[ -n "$part" ]] || continue
      dir="$dir/$part"
      if [[ -L "$dir" ]]; then warn "$dir is a link; $STATE/$rel not created"; break; fi
      [[ -d "$dir" ]] && continue
      if ! mkdir -m 0755 -- "$dir" || ! chown "$OWNER_UID:$OWNER_GID" -- "$dir"; then
        warn "could not create $dir"
        break
      fi
    done
  done < "$ADW/state-dirs"
}

# A fresh workspace volume is root-owned, but the seed (onCreateCommand) runs as the remote user and may
# start before this. Only while unseeded: no .git and nothing but empty folders and mount points (Docker
# creates the folders of the mounts below the workspace). The folders, not the mounts, go to the remote user;
# a populated workspace keeps the ownership its files have.
own_unseeded_workspace() {
  local mount prune=()
  [[ -d "$WORKSPACE" && ! -e "$WORKSPACE/.git" ]] || return 0
  for mount in "${MOUNTS[@]}"; do prune+=(-path "$mount" -prune -o); done
  [[ -z "$(find "$WORKSPACE" -mindepth 1 "${prune[@]}" ! -type d -print -quit 2>/dev/null)" ]] || return 0
  find "$WORKSPACE" "${prune[@]}" -type d \( ! -uid "$OWNER_UID" -o ! -gid "$OWNER_GID" \) -exec chown -h "$OWNER_UID:$OWNER_GID" {} + 2>/dev/null ||
    warn "could not chown $WORKSPACE"
}

repair_all() {
  local user path mount
  user="$(cat "$ADW/remote-user" 2>/dev/null)" || { warn 'no remote-user file; ownership not repaired'; return 0; }
  OWNER_UID="$(id -u "$user" 2>/dev/null)" && OWNER_GID="$(id -g "$user" 2>/dev/null)" ||
    { warn "unknown user $user; ownership not repaired"; return 0; }
  [[ "$(id -u)" == 0 ]] || { warn 'not running as root; ownership not repaired'; return 0; }

  # Compose or devcontainer mounts may mask project subdirectories with fresh, root-owned volumes.
  MOUNTS=()
  while IFS= read -r -d '' mount; do
    MOUNTS+=("$mount")
  done < <(ADW_WORKSPACE="$WORKSPACE" node "$ADW/lib/workspace-mounts.mjs" 2>/dev/null)

  # First: the seed waits for it, and the state repair below can take a while.
  own_unseeded_workspace
  ensure_state_dirs
  repair "$STATE"
  if [[ -r "$ADW/owned-mounts" ]]; then
    while IFS= read -r path || [[ -n "$path" ]]; do
      [[ -n "$path" ]] && repair "$path"
    done < "$ADW/owned-mounts"
  fi
  for mount in "${MOUNTS[@]}"; do
    repair "$mount"
  done
}

repair_all || warn 'ownership repair failed'

if [[ $# -gt 0 ]]; then exec "$@"; fi

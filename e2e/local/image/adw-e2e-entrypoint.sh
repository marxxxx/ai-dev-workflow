#!/bin/sh
# Task image entrypoint: the Feature runtime that the devcontainer CLI would run, for plain `docker run`.
# Root: dev takes the host's ids (HOST_UID/HOST_GID, as the devcontainer CLI's updateRemoteUserUID does), so a
# host-owned checkout mounted at /workspace stays writable; then the toolstack entrypoint, which gives the state to
# dev's current ids, and the docker-in-docker one when that Feature is installed.
# Then dev: adw-configure registers the MCP servers and runs the startup.d hooks (the E2E seed among them).
set -e
# Under devcontainer up (compose mode keeps this entrypoint as the container's command) the CLI has run the Feature
# entrypoints and maps the uid, and its postStartCommand runs adw-configure: a second run here would race it.
[ -z "${ADW_E2E_DEVCONTAINER_UP:-}" ] || exec gosu dev "${@:-bash}"
is_id() { case "$1" in '' | 0* | *[!0-9]*) return 1 ;; esac; }
if is_id "${HOST_UID:-}" && is_id "${HOST_GID:-}"; then
  [ "$(id -g dev)" = "$HOST_GID" ] || groupmod -o -g "$HOST_GID" dev
  [ "$(id -u dev)" = "$HOST_UID" ] || usermod -o -u "$HOST_UID" dev
fi
/usr/local/share/adw/entrypoint.sh
[ -x /usr/local/share/adw/dind-entrypoint.sh ] && /usr/local/share/adw/dind-entrypoint.sh
exec gosu dev bash -c 'ADW_WORKSPACE=/workspace adw-configure >&2; exec "$@"' bash "${@:-bash}"

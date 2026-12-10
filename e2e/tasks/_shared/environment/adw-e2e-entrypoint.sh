#!/bin/sh
# Task image entrypoint: the Feature runtime that the devcontainer CLI would run, for plain `docker run`.
# Root: the toolstack entrypoint, then the docker-in-docker one when that Feature is installed.
# Then dev: adw-configure registers the MCP servers and runs the startup.d hooks (the E2E seed among them).
set -e
/usr/local/share/adw/entrypoint.sh
[ -x /usr/local/share/adw/dind-entrypoint.sh ] && /usr/local/share/adw/dind-entrypoint.sh
exec gosu dev bash -c 'ADW_WORKSPACE=/workspace adw-configure >&2; exec "$@"' bash "${@:-bash}"

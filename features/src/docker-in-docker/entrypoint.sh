#!/usr/bin/env bash
# Root entrypoint of the docker-in-docker Feature. Starts dockerd in the background and waits up to
# 30 s for it, then runs the given command. Never fatal and never blocks the container start longer
# than that: a failed start is logged and the container continues without Docker. A dockerd that exits
# (a container without privileges, for example) ends the wait at once.
set -u

LOG=/var/log/dockerd.log
SOCK=/var/run/docker.sock

log() { printf 'adw dind: %s\n' "$*" >&2; }

start_dockerd() {
  if [[ "$(id -u)" != 0 ]]; then log 'not running as root; dockerd not started'; return 1; fi
  command -v dockerd >/dev/null 2>&1 || { log 'dockerd not found'; return 1; }
  # Each probe is bounded too: a hung daemon would otherwise hold `docker info` far past the 30 s.
  local deadline=$((SECONDS + 30)) left
  if timeout 5 docker info >/dev/null 2>&1; then return 0; fi
  if ! pgrep -x dockerd >/dev/null 2>&1; then
    # A stale pid file from a previous run of this container would stop dockerd from starting.
    rm -f /var/run/docker.pid
    setsid nohup dockerd --host="unix://$SOCK" --group=docker >>"$LOG" 2>&1 </dev/null &
  fi
  while (( (left = deadline - SECONDS) > 0 )); do
    timeout "$(( left < 5 ? left : 5 ))" docker info >/dev/null 2>&1 && return 0
    sleep 1
    pgrep -x dockerd >/dev/null 2>&1 || { log "dockerd exited"; return 1; }
  done
  log 'dockerd is not ready after 30 s'
  return 1
}

start_dockerd || log "continuing without Docker (see $LOG)"

if [[ $# -gt 0 ]]; then exec "$@"; fi

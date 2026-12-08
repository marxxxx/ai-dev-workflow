#!/usr/bin/env bash
# Root entrypoint of the docker-in-docker Feature. Starts dockerd in the background and waits up to
# 30 s for it, then runs the given command. Never fatal and never blocks the container start longer
# than that: a failed start is logged and the container continues without Docker.
set -u

LOG=/var/log/dockerd.log
SOCK=/var/run/docker.sock

log() { printf 'adw dind: %s\n' "$*" >&2; }

start_dockerd() {
  if [[ "$(id -u)" != 0 ]]; then log 'not running as root; dockerd not started'; return 1; fi
  command -v dockerd >/dev/null 2>&1 || { log 'dockerd not found'; return 1; }
  if docker info >/dev/null 2>&1; then return 0; fi
  if ! pgrep -x dockerd >/dev/null 2>&1; then
    # A stale pid file from a previous run of this container would stop dockerd from starting.
    rm -f /var/run/docker.pid
    setsid nohup dockerd --host="unix://$SOCK" --group=docker >>"$LOG" 2>&1 </dev/null &
  fi
  local i
  for ((i = 0; i < 30; i++)); do
    docker info >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

start_dockerd || log "dockerd is not ready after 30 s; continuing without it (see $LOG)"

if [[ $# -gt 0 ]]; then exec "$@"; fi

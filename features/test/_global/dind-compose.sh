#!/usr/bin/env bash
# docker-in-docker in a compose-mode Dev Container (dockerComposeFile, a sidecar): the Feature's privileged
# flag, entrypoint and data volume reach the dev service, and dockerd runs there.
set -e
source dev-container-features-test-lib

for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 1; done

check "runs in the dev service of the compose project (the sidecar resolves)" getent hosts sidecar
check "docker info works inside the dev service" docker info
check "the Docker data root is a volume" grep -q " /var/lib/docker " /proc/self/mountinfo
check "the adw state is a volume" grep -q " /var/lib/adw/state " /proc/self/mountinfo

reportResults

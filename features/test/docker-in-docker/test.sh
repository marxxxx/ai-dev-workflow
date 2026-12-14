#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

# The entrypoint starts dockerd in the background; the first check waits for it.
for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 1; done

check "docker info as the remote user" docker info
check "docker daemon is the pinned version" bash -ec '. /usr/local/share/adw/pins/docker-in-docker.env; [ "$(docker info --format "{{.ServerVersion}}")" = "$(echo "${DOCKER_CE_VERSION#*:}" | cut -d- -f1)" ]'
check "docker run hello-world" docker run --rm hello-world
check "published port answers on localhost" bash -c '
  id="$(docker run -d --rm -p 18080:80 nginx)"
  trap "docker rm -f $id >/dev/null 2>&1" EXIT
  for _ in $(seq 1 30); do curl -fsS localhost:18080 >/dev/null 2>&1 && exit 0; sleep 1; done
  curl -fsS localhost:18080 >/dev/null'
check "Testcontainers host override is set" bash -c '[ "$TESTCONTAINERS_HOST_OVERRIDE" = localhost ]'
check "docker compose version" docker compose version
check "docker buildx version" docker buildx version
check "remote user is in the docker group" bash -c 'id -nG | tr " " "\n" | grep -qx docker'
check "proxy hook is installed" test -x /usr/local/share/adw/startup.d/30-docker-proxy
check "proxy hook mirrors HTTP_PROXY" bash -c 'export HOME="$(mktemp -d)" HTTP_PROXY=http://proxy.invalid:3128; /usr/local/share/adw/startup.d/30-docker-proxy && grep -q proxy.invalid "$HOME/.docker/config.json"'
check "entrypoint is installed" test -x /usr/local/share/adw/dind-entrypoint.sh
check "entrypoint passes arguments through and never fails" bash -c '/usr/local/share/adw/dind-entrypoint.sh echo ok | grep -qx ok'
reportResults

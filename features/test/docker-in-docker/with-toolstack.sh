#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 1; done

check "dockerd was started by the entrypoint" docker info
check "docker run hello-world" docker run --rm hello-world
check "toolstack was installed first (remote-user file, docker group)" bash -c '[ "$(cat /usr/local/share/adw/remote-user)" = "$(id -un)" ] && id -nG | tr " " "\n" | grep -qx docker'
check "adw-configure runs the proxy hook" bash -c 'export HTTP_PROXY=http://proxy.invalid:3128; adw-configure >/dev/null 2>&1 || true; grep -q proxy.invalid "$HOME/.docker/config.json"'
reportResults

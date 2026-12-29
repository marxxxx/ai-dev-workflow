# docker-in-docker

A pinned Docker daemon inside the dev container: `docker-ce`, `containerd.io`, the Docker CLI, `buildx` and `compose`
from the docker.com apt repository (pins in `pins.env`, derived from `docker/tools/inventory.json`).

**WARNING: this Feature reduces isolation.** It runs a privileged Docker daemon inside the container, and every
agent in the container can reach its socket. That is root-equivalent: on Linux the agent can become root on the
host; on Windows/macOS it can become root in the Docker Desktop VM, which reaches your drives. Add it only where that
is acceptable.

Why `privileged: true`: `dockerd` needs to mount filesystems, manage cgroups and network namespaces and create
devices. There is no narrower capability set that works across hosts.

Installs and does:

- Needs Debian whose release matches the pins' suffix (for example `~debian.12~bookworm`), Node 24 or newer and a
  non-root remote user (read from `/usr/local/share/adw/remote-user`, else `remoteUser`). It fails clearly otherwise.
- Adds the remote user to the `docker` group.
- Root entrypoint `/usr/local/share/adw/dind-entrypoint.sh`: starts `dockerd` in the background (log
  `/var/log/dockerd.log`, socket `/var/run/docker.sock`, group `docker`) and waits up to 30 s for `docker info`.
  A failed start is logged and never fails the container start; a `dockerd` that exits (no privileges) ends the
  wait at once. Runs its arguments when given any.
- Volume `adw-dind-${devcontainerId}` at `/var/lib/docker` keeps images and containers across rebuilds. The id differs
  per tool and checkout, so each container has its own. Do not mount a fixed name on the same target when two containers
  may run at once: two daemons on one volume can corrupt it.
- Startup hook `startup.d/30-docker-proxy` (run by `adw-configure` as the remote user) mirrors the container's proxy
  variables into `~/.docker/config.json`, so nested builds and containers get them. Behind a proxy, pass the CA and
  proxy variables as usual; nothing here bypasses TLS.

Sets `TESTCONTAINERS_HOST_OVERRIDE=localhost`, as the compose Docker overlay does: ports published by nested
containers answer on `localhost`. The overlay's `DOCKER_HOST` and `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE` point at its
sidecar's socket; here the daemon runs in the container itself on the default `/var/run/docker.sock`, which Docker
clients and Testcontainers (Ryuk) use without an override, so they are left out.

Install it after the `toolstack` Feature (`installsAfter`); it works without it but then has no startup hook runner.

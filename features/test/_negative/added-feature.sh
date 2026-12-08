#!/usr/bin/env bash
# A Feature added to a project whose state volume exists already. The container starts with toolstack only, then
# comes up again with dotnet-stack (`devcontainer up --override-config`) on the same state volume. Docker copies the
# image's state layout only into an empty volume, so the toolstack entrypoint has to create ~/.aspnet and ~/.pki
# (state-dirs); the development certificate is then trusted.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

new_workspace added-feature
config() {
  local extra="$1"
  cat <<JSON
{
  "image": "$BASE_IMAGE",
  "remoteUser": "dev",
  "features": { "./toolstack": {}$extra }
}
JSON
}
config '' > "$WS/.devcontainer/devcontainer.json"
config ', "./dotnet-stack": {}' > "$WS/.devcontainer/with-dotnet.json"

state_volume() {
  docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/adw/state"}}{{.Name}}{{end}}{{end}}' \
    "$(docker ps -q --filter "label=devcontainer.local_folder=$WS")"
}

echo "added-feature: first start, toolstack only ..."
devcontainer up --workspace-folder "$WS" >"$WS/up-1.log" 2>&1 || { tail -n 40 "$WS/up-1.log" >&2; fail "added-feature: first devcontainer up failed"; }
volume="$(state_volume)"
devcontainer exec --workspace-folder "$WS" test ! -e /var/lib/adw/state/home/.aspnet \
  || fail "added-feature: the toolstack-only state volume already has home/.aspnet"
pass "added-feature: toolstack only, the state volume $volume has no .NET directories"

echo "added-feature: second start, with dotnet-stack ..."
override=(--override-config "$WS/.devcontainer/with-dotnet.json")
devcontainer up --workspace-folder "$WS" "${override[@]}" --remove-existing-container >"$WS/up-2.log" 2>&1 \
  || { tail -n 40 "$WS/up-2.log" >&2; fail "added-feature: second devcontainer up failed"; }
[[ "$(state_volume)" == "$volume" ]] || fail "added-feature: the second start uses state volume $(state_volume), not $volume"
in_container() { devcontainer exec --workspace-folder "$WS" "${override[@]}" bash -c "$1"; }
for rel in .aspnet .pki; do
  in_container "[ -d ~/$rel ] && [ \"\$(stat -L -c %U ~/$rel)\" = dev ]" \
    || fail "added-feature: ~/$rel is not a directory of dev in the existing state volume"
done
pass "added-feature: ~/.aspnet and ~/.pki are directories of dev in the existing state volume"
in_container /usr/local/share/adw/startup.d/10-trust-dev-cert || fail "added-feature: the trust hook fails"
in_container 'cd ~ && SSL_CERT_DIR="$HOME/.aspnet/dev-certs/trust:$SSL_CERT_DIR" dotnet dev-certs https --check --trust >/dev/null' \
  || fail "added-feature: the development certificate is not trusted"
in_container 'ls /var/lib/adw/state/home/.aspnet/dev-certs/trust/*.pem >/dev/null && [ -f /var/lib/adw/state/home/.pki/nssdb/cert9.db ]' \
  || fail "added-feature: the certificate files are not in the state volume"
pass "added-feature: the development certificate is trusted and kept in the state volume"

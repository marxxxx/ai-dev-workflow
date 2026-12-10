# Shared by the standalone scripts in this folder. They drive the devcontainer CLI from the host, outside
# dev-container-features-test-lib, for what `devcontainer features test` cannot express: a build that must
# fail, or a second `devcontainer up` on the same state volume. Run one as `bash features/test/_negative/<name>.sh`.

NEGATIVE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$NEGATIVE_DIR/../../.." && pwd)"
BASE_IMAGE="${ADW_TEST_BASE_IMAGE:-ai-dev-workflow-base:test}"
WORKSPACES=()
CONTAINERS=()
NETWORKS=()

devcontainer() { npx --prefix "$REPO/docker/tools/build" devcontainer "$@"; }

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "PASS: $*"; }

# Sets WS to a new workspace whose .devcontainer/ holds every Feature of the collection, with the installsAfter
# refs pointing to the local copies (copyFeatures of features/run-tests.mjs, as the test wrapper does).
# The workspace, its containers, volumes and images are removed on exit.
new_workspace() {
  WS="$(mktemp -d "${TMPDIR:-/tmp}/adw-$1-XXXXXX")"
  WORKSPACES+=("$WS")
  ADW_FEATURES_SRC="$REPO/features/src" ADW_FEATURES_DEST="$WS/.devcontainer" ADW_RUN_TESTS="$REPO/features/run-tests.mjs" \
    node --input-type=module -e '
      const { pathToFileURL } = await import("node:url");
      const { copyFeatures } = await import(pathToFileURL(process.env.ADW_RUN_TESTS));
      copyFeatures(process.env.ADW_FEATURES_SRC, process.env.ADW_FEATURES_DEST);'
}

# Removes the helper containers and networks, then the workspaces with their containers, the volumes those
# containers used, and their images.
# ADW_KEEP_WORKSPACES=1 keeps them (and the build logs inside) for debugging.
cleanup_workspaces() {
  local ws ids volumes images
  ((${#CONTAINERS[@]} == 0)) || docker rm -f "${CONTAINERS[@]}" >/dev/null 2>&1 || true
  ((${#NETWORKS[@]} == 0)) || docker network rm "${NETWORKS[@]}" >/dev/null 2>&1 || true
  if [[ "${ADW_KEEP_WORKSPACES:-}" == 1 ]]; then printf 'kept: %s\n' "${WORKSPACES[@]}"; return; fi
  for ws in "${WORKSPACES[@]}"; do
    ids="$(docker ps -aq --filter "label=devcontainer.local_folder=$ws")"
    if [[ -n "$ids" ]]; then
      volumes="$(docker inspect --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}} {{end}}{{end}}' $ids)"
      images="$(docker inspect --format '{{.Config.Image}}' $ids | sort -u)"
      docker rm -f $ids >/dev/null
      [[ -z "${volumes// }" ]] || docker volume rm $volumes >/dev/null || true
      [[ -z "$images" ]] || docker rmi $images >/dev/null 2>&1 || true
    fi
    # Images `devcontainer up` built for an earlier container of this workspace (vsc-<folder>-<hash>...).
    images="$(docker images --format '{{.Repository}}:{{.Tag}}' | grep "^vsc-$(basename "$ws" | tr '[:upper:]' '[:lower:]')-" || true)"
    [[ -z "$images" ]] || docker rmi $images >/dev/null 2>&1 || true
    rm -rf "$ws"
  done
}
trap cleanup_workspaces EXIT

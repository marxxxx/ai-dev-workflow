#!/usr/bin/env bash
# Review Focus 5: every Feature downloads through the proxy of the build environment. Each Feature is built
# alone on the base image with an unreachable proxy passed as build args (as a project's devcontainer.json
# build.args does); its install.sh must fail at a download step whose error names the proxy. A step that
# ignored the proxy would download and the build would get further, or succeed.
# Then the later azure-cli download steps (the Microsoft apt repository, `az extension add`) run with only
# the HTTPS proxy set in a container of the built Feature: each must fail naming the proxy too.
# Usage: bash features/test/_negative/proxy-env.sh [<feature-id> ...]   (default: every Feature)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

PROXY=http://127.0.0.1:9
NAMES_PROXY='127\.0\.0\.1(:| port )9|ProxyError|[Uu]nable to connect to proxy'
ids=("$@")
if ((${#ids[@]} == 0)); then
  for dir in "$REPO"/features/src/*/; do ids+=("$(basename "$dir")"); done
fi

failures=()
for id in "${ids[@]}"; do
  new_workspace "proxy-env-$id"
  printf 'FROM %s\n' "$BASE_IMAGE" > "$WS/.devcontainer/Dockerfile"
  cat > "$WS/.devcontainer/devcontainer.json" <<JSON
{
  "build": {
    "dockerfile": "Dockerfile",
    "args": { "HTTPS_PROXY": "$PROXY", "https_proxy": "$PROXY", "HTTP_PROXY": "$PROXY", "http_proxy": "$PROXY" }
  },
  "remoteUser": "dev",
  "features": { "./$id": {} }
}
JSON
  echo "proxy-env: building $id with the proxy $PROXY ..."
  # One retry when the build fails without the error in the log: the CLI once lost the output of a step
  # that failed within a second. A Feature that ignores the proxy fails differently, or builds, both times.
  result=
  for attempt in 1 2; do
    log="$WS/build-$attempt.log"
    if devcontainer build --workspace-folder "$WS" --image-name "adw-negative-proxy-$id" >"$log" 2>&1; then
      docker rmi "adw-negative-proxy-$id" >/dev/null 2>&1 || true
      result=built
      break
    fi
    # The CLI echoes the build args; only the lines of the install steps count.
    if line="$(grep -vE -- '--build-arg|_PROXY|_proxy' "$log" | grep -m1 -E "$NAMES_PROXY")"; then
      result=named
      break
    fi
    echo "proxy-env: $id failed without naming the proxy (attempt $attempt)"
  done
  case "$result" in
    built) failures+=("$id: built although every download should have failed") ;;
    named) pass "proxy-env: $id fails at a download through the proxy: ${line#*] }" ;;
    *) tail -n 30 "$log" >&2; failures+=("$id: the build failed, but no error names the proxy") ;;
  esac
done

# The steps of azure-cli after its first download, which the run above never reaches.
if [[ " ${ids[*]} " == *" azure-cli "* ]]; then
  new_workspace proxy-env-azure-cli-steps
  cat > "$WS/.devcontainer/devcontainer.json" <<JSON
{ "image": "$BASE_IMAGE", "remoteUser": "dev", "features": { "./azure-cli": {} } }
JSON
  image=adw-negative-proxy-azure-cli-steps
  echo "proxy-env: building azure-cli without a proxy to run its later download steps ..."
  if ! devcontainer build --workspace-folder "$WS" --image-name "$image" >"$WS/build.log" 2>&1; then
    tail -n 30 "$WS/build.log" >&2
    failures+=("azure-cli steps: the Feature does not build without a proxy")
  else
    # Only the HTTPS variables: both steps download over HTTPS.
    out="$(docker run --rm -u root -e HTTPS_PROXY="$PROXY" -e https_proxy="$PROXY" "$image" bash -c '
      . /usr/local/share/adw/pins/azure-cli.env
      echo "== apt-get update"; apt-get update 2>&1 | grep -F packages.microsoft.com
      echo "== az extension add"
      AZURE_EXTENSION_DIR="$(mktemp -d)" az extension add --name azure-devops --version "$AZURE_DEVOPS_EXTENSION_VERSION" --yes --only-show-errors 2>&1 && echo "az extension add: installed"
      true' 2>&1)"
    docker rmi "$image" >/dev/null 2>&1 || true
    apt_part="$(sed -n '/^== apt-get update/,/^== az extension add/p' <<<"$out")"
    az_part="$(sed -n '/^== az extension add/,$p' <<<"$out")"
    if grep -qE "$NAMES_PROXY" <<<"$apt_part"; then pass "proxy-env: azure-cli apt (packages.microsoft.com) goes through the proxy"
    else printf '%s\n' "$apt_part" >&2; failures+=("azure-cli steps: apt-get update of packages.microsoft.com does not name the proxy"); fi
    if grep -qE "$NAMES_PROXY" <<<"$az_part" && ! grep -q 'installed$' <<<"$az_part"; then pass "proxy-env: az extension add goes through the proxy"
    else printf '%s\n' "$az_part" >&2; failures+=("azure-cli steps: az extension add does not name the proxy"); fi
  fi
fi

if ((${#failures[@]})); then
  printf 'FAIL: proxy-env: %s\n' "${failures[@]}" >&2
  exit 1
fi
pass "proxy-env: ${#ids[@]} Feature(s)"

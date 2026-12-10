#!/usr/bin/env bash
# Review Focus 5: every download step of every Feature goes through the proxy of the build environment.
# 1. Each Feature is built alone on the base image with an unreachable proxy passed as build args (as a
#    project's devcontainer.json build.args does): the proxy variables reach install.sh, and its first download
#    fails naming the proxy.
# 2. The install.sh of every Feature runs, in install order, in a container whose only way out is a forwarding
#    proxy (an internal Docker network): every Feature must install. A step that ignores the proxy cannot
#    connect, and its Feature fails.
# Usage: bash features/test/_negative/proxy-env.sh [<feature-id> ...]   (default: every Feature)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

PROXY=http://127.0.0.1:9
NAMES_PROXY='127\.0\.0\.1(:| port )9|ProxyError|[Uu]nable to connect to proxy'
all_ids=()
for dir in "$REPO"/features/src/*/; do all_ids+=("$(basename "$dir")"); done
ids=("$@")
((${#ids[@]})) || ids=("${all_ids[@]}")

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

# Every later download step: the install.sh of every Feature runs, in install order, as root in a container
# on an internal Docker network without egress. The only way out is forward-proxy.mjs on a second network,
# named by the proxy variables. A step that ignored them cannot connect and fails its Feature.
new_workspace proxy-env-egress
suffix="$(basename "$WS" | tr '[:upper:]' '[:lower:]')"
network="$suffix-internal"
proxy="$suffix-proxy"
docker network create --internal "$network" >/dev/null
NETWORKS+=("$network")
docker run -d --name "$proxy" -v "$NEGATIVE_DIR/forward-proxy.mjs:/forward-proxy.mjs:ro" "$BASE_IMAGE" node /forward-proxy.mjs >/dev/null
CONTAINERS+=("$proxy")
docker network connect "$network" "$proxy"
# Install order from installsAfter (ties by id), and each Feature's containerEnv, which the Features installed
# after it see in a real build.
node --input-type=module - "$WS/.devcontainer" "$WS/env" "${ids[@]}" > "$WS/order" <<'NODE'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const [dir, envDir, ...ids] = process.argv.slice(2);
const json = Object.fromEntries(ids.map(id => [id, JSON.parse(readFileSync(`${dir}/${id}/devcontainer-feature.json`, 'utf8'))]));
const after = id => (json[id].installsAfter ?? []).map(ref => ref.replace(/^\.\//, '')).filter(ref => ids.includes(ref));
const order = [];
while (order.length < ids.length) {
  const next = ids.filter(id => !order.includes(id)).sort().find(id => after(id).every(dep => order.includes(dep)));
  if (!next) throw new Error('installsAfter cycle');
  order.push(next);
}
mkdirSync(envDir, { recursive: true });
for (const id of order) {
  const lines = Object.entries(json[id].containerEnv ?? {}).map(([key, value]) => `export ${key}="${value}"`);
  writeFileSync(`${envDir}/${id}.sh`, `${lines.join('\n')}\n`);
}
console.log(order.join('\n'));
NODE
echo "proxy-env: installing every Feature with egress only through the proxy ($(tr '\n' ' ' < "$WS/order")) ..."
egress_proxy="http://$proxy:3128"
docker run --rm --network "$network" -u root \
  -e HTTPS_PROXY="$egress_proxy" -e https_proxy="$egress_proxy" -e HTTP_PROXY="$egress_proxy" -e http_proxy="$egress_proxy" \
  -e _REMOTE_USER=dev -e _REMOTE_USER_HOME=/home/dev \
  -v "$WS/.devcontainer:/features:ro" -v "$WS/env:/features-env:ro" -v "$WS/order:/features-order:ro" \
  "$BASE_IMAGE" bash -c '
    while read -r id; do
      echo "=== install $id"
      if (cd "/features/$id" && bash ./install.sh) </dev/null; then echo "=== result $id ok"; else echo "=== result $id failed ($?)"; fi
      . "/features-env/$id.sh"
    done < /features-order' > "$WS/egress.log" 2>&1 || true
docker logs "$proxy" > "$WS/proxy.log" 2>&1
while read -r id; do
  if grep -qx "=== result $id ok" "$WS/egress.log"; then
    pass "proxy-env: every download of $id goes through the proxy"
  else
    sed -n "/^=== install $id\$/,/^=== result $id /p" "$WS/egress.log" | tail -n 25 >&2
    failures+=("$id: an install step fails without egress except the proxy (a download that bypasses it)")
  fi
done < "$WS/order"
echo "proxy-env: the proxy forwarded $(grep -cE '^(CONNECT|GET|POST|HEAD) ' "$WS/proxy.log") requests to: $(sed -nE 's/^CONNECT ([^:]+):.*/\1/p; s#^[A-Z]+ http://([^/:]+).*#\1#p' "$WS/proxy.log" | sort -u | tr '\n' ' ')"

if ((${#failures[@]})); then
  printf 'FAIL: proxy-env: %s\n' "${failures[@]}" >&2
  exit 1
fi
pass "proxy-env: ${#ids[@]} Feature(s)"

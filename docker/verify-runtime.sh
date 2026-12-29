#!/usr/bin/env bash
# Host-side verification of the test images built by `node docker/build.mjs`. Does not log in or perform
# authenticated API calls. The tool checks run offline; the devcontainer smoke needs network.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
node --test docker/tests/*.test.mjs
npm run test:features
for variant in base node dotnet; do
  image=ai-dev-workflow
  [[ "$variant" == base ]] || image="ai-dev-workflow-$variant"
  docker run --rm --init --network none --shm-size 1g --user dev -v "$root/docker:/opt/adw-verify:ro" \
    --entrypoint bash "$image" /opt/adw-verify/verify-tools.sh "$variant"
done
node docker/tests/devcontainer-smoke.mjs
node docker/tests/dind-two-containers.mjs
node docker/tests/devcontainer-certs.mjs
# Serena C# through the entrypoint and adw-configure: offline, fresh volumes, pre-provisioned Roslyn.
AGENT_IMAGE=ai-dev-workflow-dotnet node docker/tests/semantic-csharp.mjs

#!/usr/bin/env bash
# Tool verification of a test image, run from the host with docker/ mounted read-only at /opt/adw-verify:
#   docker run --rm --init --network none --shm-size 1g --user dev -v "$root/docker:/opt/adw-verify:ro" \
#     --entrypoint bash <image> /opt/adw-verify/verify-tools.sh <base|node|dotnet>
set -euo pipefail

variant="${1:-base}"
verify=/opt/adw-verify/tools
adw=/usr/local/share/adw

fail() {
  echo "tool verification failed: $*" >&2
  exit 1
}

[[ "$(id -u)" -ne 0 ]] || fail "verification must run as the non-root runtime user"
# The image hands the whole home to the runtime user; without devcontainer's UID update nothing chowns it later.
foreign="$(find "$HOME" -xdev ! -user "$(id -un)" -print -quit)"
[[ -z "$foreign" ]] || fail "$foreign in the home directory is not owned by $(id -un)"

for command in node npm git gh rg tea az uv uvx playwright-mcp context7-mcp mcp-server-azuredevops ccusage claude codex opencode vibe vibe-acp adw-configure; do
  command -v "$command" >/dev/null || fail "$command is not on PATH"
done
[[ -x /opt/uv/bin/serena ]] || fail "serena is missing from /opt/uv/bin"

command -v ai-dev-workflow >/dev/null 2>&1 && fail "the host-side generator is present in the runtime image"

node --version
for command in claude codex opencode vibe; do
  "$command" --version || fail "$command --version failed"
done
playwright-mcp --help >/dev/null
context7-mcp --help >/dev/null
mcp-server-azuredevops --version >/dev/null
ccusage --version
az version --output none
az devops --help >/dev/null
uv --version
tea --version
/opt/uv/bin/serena --help >/dev/null

# The installed versions are the pins the Features recorded (pins/*.env) and the harness CLIs they installed
# (harness/*.json). Every pins file needs a check here, so a new pin cannot go unverified.
ADW="$adw" node - <<'NODE'
const { execFileSync } = require('node:child_process');
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const adw = process.env.ADW;
const failures = [];
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
// tea prints its version in bold even without a terminal.
const hasVersion = (output, version) => new RegExp(`(^|[^0-9A-Za-z.])v?${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^0-9A-Za-z.])`)
  .test(output.replace(/\x1b\[[0-9;]*m/g, ''));
// "5:29.9.1-1~debian.12~bookworm" -> "29.9.1"
const upstream = version => version.replace(/^\d+:/, '').split('-')[0];
function check(label, expected, actual) {
  try {
    const output = actual();
    if (!hasVersion(output, expected)) failures.push(`${label}: expected ${expected}, got "${output.trim().split('\n')[0]}"`);
  } catch (error) {
    failures.push(`${label}: ${error.message.split('\n')[0]}`);
  }
}
const readEnv = file => Object.fromEntries(readFileSync(file, 'utf8').split('\n')
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));

const harnesses = readdirSync(path.join(adw, 'harness')).filter(name => name.endsWith('.json'))
  .map(name => ({ short: path.basename(name, '.json'), ...JSON.parse(readFileSync(path.join(adw, 'harness', name), 'utf8')) }));
for (const { short, package: name, version, bin } of harnesses) {
  check(`${bin} --version`, version, () => run(bin, '--version'));
  const prefix = `/opt/agent-tools/harness/${short}`;
  // A uv tool (Vibe) has its own bin directory instead of an npm package.
  if (existsSync(`${prefix}/tools`)) check(`uv tool ${name}`, version, () => run(`${prefix}/bin/${bin}`, '--version'));
  else check(`package ${name}`, version, () => JSON.parse(readFileSync(`${prefix}/node_modules/${name}/package.json`, 'utf8')).version);
}
const PINS = {
  'claude-code': harnessPin, codex: harnessPin, opencode: harnessPin, 'mistral-vibe': harnessPin,
  tea: pins => check('tea', pins.TEA_VERSION, () => run('tea', '--version')),
  serena: pins => {
    check('uv', pins.UV_VERSION, () => run('uv', '--version'));
    check('serena revision', pins.SERENA_REVISION, () => readFileSync('/opt/uv/tools/serena-agent/uv-receipt.toml', 'utf8').match(/rev=([0-9a-f]+)/)?.[1] ?? '');
  },
  'azure-cli': pins => {
    check('az', upstream(pins.AZURE_CLI_VERSION), () => JSON.parse(run('az', 'version', '--output', 'json'))['azure-cli']);
    check('az extension azure-devops', pins.AZURE_DEVOPS_EXTENSION_VERSION,
      () => run('az', 'extension', 'show', '--name', 'azure-devops', '--query', 'version', '--output', 'tsv'));
  },
  superpowers: pins => check('superpowers revision', pins.SUPERPOWERS_REVISION,
    () => JSON.parse(readFileSync(path.join(adw, 'features.d', 'superpowers.json'), 'utf8')).plugin.revision),
  'dotnet-stack': pins => {
    check('dotnet', pins.DOTNET_SDK_VERSION, () => run('dotnet', '--version'));
    check('dotnet-ef', pins.DOTNET_EF_VERSION, () => run('dotnet-ef', '--version'));
  },
};
function harnessPin(pins, feature) {
  const installed = harnesses.find(harness => harness.package === pins.PACKAGE);
  if (!installed) failures.push(`${feature}: no harness info for ${pins.PACKAGE}`);
  else if (installed.version !== pins.VERSION) failures.push(`${feature}: pinned ${pins.VERSION}, installed ${installed.version}`);
}
let checked = 0;
for (const file of readdirSync(path.join(adw, 'pins')).filter(name => name.endsWith('.env')).sort()) {
  const feature = path.basename(file, '.env');
  if (!PINS[feature]) { failures.push(`pins/${file}: no version check for this Feature`); continue; }
  PINS[feature](readEnv(path.join(adw, 'pins', file)), feature);
  checked++;
}
if (failures.length) {
  for (const failure of failures) console.error(`version mismatch: ${failure}`);
  process.exit(1);
}
console.log(`Version verification: ${checked} pins files, ${harnesses.length} harnesses ok`);
NODE

node "$verify/verify-browser.mjs"
node "$verify/verify-mcp.mjs"

case "$variant" in
  base)
    ;;
  node)
    for command in gcc g++ make java pnpm yarn tsc typescript-language-server; do
      command -v "$command" >/dev/null || fail "$command is not on PATH in the Node image"
    done
    java -version
    pnpm --version
    yarn --version
    tsc --version
    typescript-language-server --version
    node "$verify/verify-semantic.mjs"
    ;;
  dotnet)
    for command in dotnet dotnet-ef; do
      command -v "$command" >/dev/null || fail "$command is not on PATH in the .NET image"
    done
    dotnet --version
    dotnet-ef --version
    "$adw/startup.d/10-trust-dev-cert"
    node "$verify/verify-dev-cert.mjs"
    ;;
  *)
    fail "unknown image variant: $variant"
    ;;
esac

echo "Tool runtime verification ($variant): ok"

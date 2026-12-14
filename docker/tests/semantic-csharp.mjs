// Serena C# acceptance for the .NET image: offline, as the runtime user, on fresh volumes. Each
// container starts the way the e2e harness starts one: the toolstack entrypoint as root, then
// adw-configure as dev (MCP registration, startup hooks), then the check. The first container
// restores the fixture offline and checks semantics; the second reuses the volumes to prove the
// start is repeatable and that the restore assets persist.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const image = process.env.AGENT_IMAGE || 'ai-dev-workflow-dotnet';
const fixture = fileURLToPath(new URL('./fixtures/csharp-semantic', import.meta.url));
const verify = fileURLToPath(new URL('..', import.meta.url));
const temporary = mkdtempSync(path.join(tmpdir(), 'agent-semantic-csharp-'));
const project = path.join(temporary, 'project');
const id = `agent-semantic-csharp-${process.pid}-${Date.now()}`;
// The volumes of the toolstack (state) and dotnet-stack (build output, NuGet cache) Features.
const volumes = { [`${id}-state`]: '/var/lib/adw/state', [`${id}-dotnet`]: '/var/cache/adw/dotnet' };
const START = 'ADW_WORKSPACE=/workspace adw-configure >&2; exec "$@"';

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 600_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) throw result.error;
  return result;
}

// Same isolation as the old Compose template, plus no network at all.
function run(entrypoint, args) {
  return docker([
    'run', '--rm', '--init', '--network', 'none',
    '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER', '--cap-add', 'KILL',
    '--cap-add', 'SETUID', '--cap-add', 'SETGID', '--security-opt', 'no-new-privileges:true',
    '--mount', `type=bind,source=${project},target=/workspace`,
    '--mount', `type=bind,source=${verify},target=/opt/adw-verify,readonly`,
    ...Object.entries(volumes).flatMap(([name, target]) => ['--mount', `type=volume,source=${name},target=${target}`]),
    '--entrypoint', entrypoint, image, ...args,
  ]);
}

cpSync(fixture, project, { recursive: true });
// A bind mount keeps host ownership and the image's dev need not have this user's uid: let dev write .serena.
for (const directory of [project, ...readdirSync(project, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => path.join(entry.parentPath, entry.name))]) {
  chmodSync(directory, 0o777);
}
try {
  for (const name of Object.keys(volumes)) assert.equal(docker(['volume', 'create', name]).status, 0);
  for (const options of [['--restore'], []]) {
    const result = run('/usr/local/share/adw/entrypoint.sh', ['gosu', 'dev', 'bash', '-c', START, 'bash',
      'node', '/opt/adw-verify/tools/verify-semantic.mjs', 'csharp', ...options]);
    process.stdout.write(result.stdout);
    assert.equal(result.status, 0, `C# semantic check ${options.join(' ') || '(reused volumes)'} failed:\n${result.stderr.slice(-6000)}`);
  }
  console.log('Serena C# acceptance passed: offline, fresh volumes, startup link, restore, cross-project references, reuse.');
} finally {
  // What dev wrote into the copy (.serena) belongs to its uid; hand it back so the cleanup can remove it.
  if (process.getuid?.() > 0) run('chown', ['-R', `${process.getuid()}:${process.getgid()}`, '/workspace']);
  for (const name of Object.keys(volumes)) docker(['volume', 'rm', '--force', name]);
  rmSync(temporary, { recursive: true, force: true });
}

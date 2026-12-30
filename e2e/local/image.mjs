// The agent under test runs on the project's own Dev Container image (built by `devcontainer build`) plus a thin layer
// with acpx and the ACP adapters (e2e/local/image). Built once per adw e2e call when its tag is missing; the project's
// older layers are pruned.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devcontainerCli, launchEnv, readDevcontainer, syncProjectCerts, workspaceMounts } from './devcontainer.mjs';

export const IMAGE_DIR = fileURLToPath(new URL('./image', import.meta.url));
// On every layer: the project it was built for.
export const ROOT_LABEL = 'adw.e2e.root';
// Passed to the build by name, so their values (which may hold credentials) never reach argv.
const PROXY_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'];

// Every file the layer is built from (LAYER_FILES) goes into the tag, so a change to any of them rebuilds.
const LAYER_FILES = ['Dockerfile', 'package-lock.json', 'pr-cli.mjs', 'adw-e2e-entrypoint.sh'];

export function layerTag(baseId, ...files) {
  const hash = createHash('sha256').update([baseId, ...files].join('\n')).digest('hex');
  return `adw-e2e:${hash.slice(0, 12)}`;
}

export const projectImageTag = (root) => `adw-e2e-project:${createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 12)}`;

// `env` is the process env; .adw/.env goes under it, like the launcher does.
export function ensureE2eImage({ root, env: processEnv, exec, log, imageDir = IMAGE_DIR }) {
  const project = readDevcontainer(root);
  const env = launchEnv(root, processEnv);
  // Streamed steps (stdio inherit) have no stderr to quote: their output is already on the terminal.
  const run = (cmd, args, opts = {}) => {
    const r = exec(cmd, args, opts);
    if (r.error) throw r.error;
    if (r.status !== 0) {
      const detail = String(r.stderr ?? '').trim().slice(-500) || 'see the output above';
      throw new Error(`${cmd} ${args[0] === '--yes' ? args[2] : args[0]} failed (exit ${r.status}): ${detail}`);
    }
    return String(r.stdout ?? '');
  };
  const docker = (args, opts) => run('docker', args, opts);
  syncProjectCerts({ root, env, log });
  const image = projectImageTag(root);
  const cli = devcontainerCli();
  // Like adw.sh: the CLI builds on the cached layers. In compose mode it writes a compose file with the build args into
  // its user data folder (by default a shared /tmp folder, never removed): a private one (mkdtemp: 700) goes with the build.
  const data = mkdtempSync(path.join(tmpdir(), 'adw-e2e-build-'));
  try {
    run(cli.command, [...cli.prefix, 'build', '--workspace-folder', root, '--image-name', image, '--user-data-folder', data],
      { env, stdio: 'inherit' });
  } finally { rmSync(data, { recursive: true, force: true }); }
  const imageId = docker(['image', 'inspect', '--format', '{{.Id}}', image]).trim();
  const tag = layerTag(imageId, ...LAYER_FILES.map((f) => readFileSync(path.join(imageDir, f), 'utf8')));
  if (exec('docker', ['image', 'inspect', '--format', '{{.Id}}', tag]).status !== 0) {
    log(`building the e2e layer on ${image}`);
    // BuildKit reads `FROM sha256:…` as a Docker Hub repository: the base goes in by its local name, its ID only into the tag.
    docker(['build', '--build-arg', `BASE_IMAGE=${image}`,
      ...PROXY_ENV.filter((n) => env[n]).flatMap((n) => ['--build-arg', n]),
      '--label', `${ROOT_LABEL}=${root}`, '-t', tag, imageDir], { env, stdio: 'inherit' });
    const old = docker(['image', 'ls', '--filter', `label=${ROOT_LABEL}=${root}`, '--format', '{{.Repository}}:{{.Tag}}']);
    // An image still in use stays; the next build tries again.
    for (const ref of old.split('\n').map((s) => s.trim()).filter((s) => s && s !== tag)) exec('docker', ['image', 'rm', ref]);
  }
  // One `docker compose config` call gives the mount points and the compose services (overrideConfig needs them).
  const { mountPoints, services } = workspaceMounts({ devcontainer: project, env, exec });
  return { image, imageId, tag, devcontainer: services ? { ...project, services } : project, mountPoints };
}

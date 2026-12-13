// The project's Dev Container as `adw e2e` uses it: the pinned CLI, the config, the certificate step of the launcher,
// the per-trial config override and the workspace mount points. Node builtins plus agent-src modules only.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { loadFeaturesConfig } from '../../agent-src/lib/container.mjs';
import { parseJsonc } from '../../agent-src/lib/jsonc.mjs';
import { DEVCONTAINER_FILE } from '../../agent-src/lib/constants.mjs';
import { buildsWithCerts, isUsableCaDir, loadEnv, syncCerts } from '../../agent-src/container/launch.mjs';

export const devcontainerCli = (features = loadFeaturesConfig()) =>
  ({ command: 'npx', prefix: ['--yes', `@devcontainers/cli@${features.devcontainerCli}`] });

export function readDevcontainer(root) {
  const file = path.join(root, DEVCONTAINER_FILE);
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') throw new Error('no .devcontainer/devcontainer.json: run adw init (an old compose setup: adw upgrade)');
    throw err;
  }
  const config = parseJsonc(text, file);
  return { config, file, dir: path.dirname(file), composeMode: Boolean(config.dockerComposeFile) };
}

// `.adw/.env` under the process env, never overriding a set variable (what the launcher passes to the CLI).
export const launchEnv = (root, env) => loadEnv(root, env);

// The launcher's certificate step: AGENT_CA_DIR into .devcontainer/certs while the Dockerfile copies certs/.
export function syncProjectCerts({ root, env, log }) {
  if (!env.AGENT_CA_DIR) return;
  if (!buildsWithCerts(root)) {
    log('AGENT_CA_DIR is set, but the Dev Container does not build from the certificates .devcontainer/Dockerfile; certificates are not copied. To switch them on, see .adw/README.md section 4.');
  } else if (isUsableCaDir(env.AGENT_CA_DIR)) syncCerts(env.AGENT_CA_DIR, path.join(root, '.devcontainer', 'certs'));
  else log(`AGENT_CA_DIR=${env.AGENT_CA_DIR} is not an existing absolute directory; certificates are not copied.`);
}

const PUBLISH = new Set(['-p', '--publish']);
function withoutPublished(runArgs) {
  const out = [];
  for (let i = 0; i < runArgs.length; i++) {
    const a = runArgs[i];
    if (PUBLISH.has(a)) i++;
    else if (!/^(-p|--publish)=/.test(a)) out.push(a);
  }
  return out;
}

/**
 * The devcontainer.json (and in compose mode the compose override text) of one trial container: the e2e image
 * instead of the project's build, no published ports, `mounts` extra mount strings. In compose mode
 * `devcontainer.services` (every service of the project's compose config, set by workspaceMounts) is required: the
 * sidecars lose their published ports too.
 */
export function overrideConfig({ config: base, dir, composeMode, services }, { tag, checkout, mounts = [], composeFile }) {
  const config = { ...base };
  if (mounts.length) config.mounts = [...(base.mounts ?? []), ...mounts];
  if (!composeMode) {
    for (const k of ['build', 'dockerFile', 'features', 'appPort']) delete config[k];
    config.image = tag;
    if (config.runArgs) config.runArgs = withoutPublished(config.runArgs);
    return { config };
  }
  if (!services) throw new Error('overrideConfig: a compose devcontainer needs its services (workspaceMounts)');
  const files = [].concat(base.dockerComposeFile).map((f) => path.resolve(dir, f));
  config.dockerComposeFile = [...files, composeFile];
  delete config.features;
  const target = base.workspaceFolder ?? '/workspace';
  const compose = ['services:', `  ${base.service}:`, `    image: ${tag}`, '    pull_policy: never', '    build: !reset null',
    '    ports: !reset []', '    volumes:', `      - ${checkout}:${target}`,
    ...services.filter((s) => s !== base.service).flatMap((s) => [`  ${s}:`, '    ports: !reset []']), ''].join('\n');
  return { config, compose };
}

const isHostFile = (p) => statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;

function parseMount(m) {
  if (typeof m !== 'string') return { type: m.type, source: m.source, target: m.target };
  const kv = Object.fromEntries(m.split(',').map((p) => { const i = p.indexOf('='); return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)]; }));
  return { type: kv.type, source: kv.source ?? kv.src, target: kv.target ?? kv.destination ?? kv.dst };
}

/**
 * The mount targets below the workspace, relative to it: a judge's fresh checkout must have them (postverify.mjs).
 * A bind of a host file needs a file as its mount point, everything else a directory. Image mode reads `mounts`,
 * compose mode the dev service's volumes of `docker compose config`. Returns `{ mountPoints, services }`; `services`
 * (compose mode only) are all service names of that one config call.
 */
export function workspaceMounts({ devcontainer, env, exec, isFile = isHostFile }) {
  const { config, dir, composeMode } = devcontainer;
  const root = path.dirname(dir);
  const workspace = config.workspaceFolder ?? '/workspace';
  let mounts; let services;
  if (composeMode) {
    const files = [].concat(config.dockerComposeFile).flatMap((f) => ['-f', path.resolve(dir, f)]);
    const r = exec('docker', ['compose', ...files, 'config', '--format', 'json'], { env });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`docker compose config failed (exit ${r.status}): ${String(r.stderr ?? '').trim().slice(-500)}`);
    const all = JSON.parse(String(r.stdout ?? '')).services ?? {};
    services = Object.keys(all);
    const service = all[config.service];
    if (!service) throw new Error(`${config.service}: no such service in the project's compose files`);
    mounts = service.volumes ?? [];
  } else mounts = (config.mounts ?? []).map(parseMount);
  const points = mounts.flatMap((v) => {
    const rel = path.posix.relative(workspace, v.target ?? '');
    if (!rel || rel.startsWith('..') || path.posix.isAbsolute(rel)) return [];
    const source = String(v.source ?? '').replaceAll('${localWorkspaceFolder}', root);
    return [{ path: rel, file: v.type === 'bind' && isFile(source) }];
  });
  return { mountPoints: points, services };
}

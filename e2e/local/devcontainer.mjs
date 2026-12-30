// The project's Dev Container as `adw e2e` uses it: the pinned CLI, the config, the certificate step of the launcher,
// the per-trial config override, the workspace mount points, the lifecycle of a trial's dev container (up, exec,
// remove) and commands in the project's own dev container (the setup). Node builtins plus agent-src and e2e/lib modules only.
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadFeaturesConfig } from '../../agent-src/lib/container.mjs';
import { parseJsonc } from '../../agent-src/lib/jsonc.mjs';
import { localFolderLabel } from '../../agent-src/lib/old-volumes.mjs';
import { DEVCONTAINER_FILE, HOST_GIT_TARGET, LEGACY_HOME, OUTBOX_TARGET } from '../../agent-src/lib/constants.mjs';
import { buildsWithCerts, isUsableCaDir, loadEnv, syncCerts } from '../../agent-src/container/launch.mjs';
import { exitText, interruptSignal, throwIfInterrupted } from '../lib/llm.mjs';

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

const DEVCONTAINER_ID = '${devcontainerId}';
const GIT_TARGETS = [HOST_GIT_TARGET, OUTBOX_TARGET];
const isGitMount = (m) => GIT_TARGETS.includes(path.posix.normalize(parseMount(m).target ?? ''));
const isLegacyHome = (m) => path.posix.normalize(`${parseMount(m).target ?? ''}/`) === `${LEGACY_HOME}/`;

// A named volume of the project's, as one of this container only: the source gets the CLI's `${devcontainerId}`, which
// removeDevcontainer removes by. Bind mounts, anonymous volumes and the Features' own per-container volumes stay as they are.
function ownVolume(m) {
  const { type, source } = parseMount(m);
  if ((type ?? 'volume') !== 'volume' || !source || source.includes(DEVCONTAINER_ID)) return m;
  if (typeof m !== 'string') return { ...m, source: `${source}-${DEVCONTAINER_ID}` };
  return m.split(',').map((p) => (/^(source|src)=/.test(p) ? `${p}-${DEVCONTAINER_ID}` : p)).join(',');
}

/**
 * The devcontainer.json (and in compose mode the compose override text) of one trial container: the e2e image
 * instead of the project's build, no published ports, `mounts` extra mount strings. In compose mode
 * `devcontainer.services` (every service of the project's compose config, set by workspaceMounts) is required: the
 * sidecars lose their published ports too.
 * A trial shares no state with the user's dev container: a migrated project's old home (LEGACY_HOME, whose logins and
 * sessions adw-configure would import into every fresh state volume) is masked by an empty tmpfs (image mode: in `mounts`,
 * as the image's label still mounts it; compose mode: in the compose file, as Compose merges a service's volumes by
 * target), and in image mode every named volume becomes the container's own.
 * The trial binds its throwaway checkout at the workspace (image mode: in `mounts` with an empty `workspaceMount`, as the
 * image's label carries the workspace volume of a v0.46 to v0.48 project on that target; compose mode: the first volume),
 * as it writes into it from the host; the project's host-git and outbox mounts (HOST_GIT_TARGET, OUTBOX_TARGET) are dropped (image mode)
 * or masked by tmpfs (compose mode, where the project's compose file may carry them).
 * Compose mode keeps the e2e layer's ENTRYPOINT as the container's command; ADW_E2E_DEVCONTAINER_UP makes it step aside
 * (image/adw-e2e-entrypoint.sh).
 */
export function overrideConfig({ config: base, dir, composeMode, services }, { tag, checkout, mounts = [], composeFile }) {
  const config = { ...base };
  const workspace = base.workspaceFolder ?? '/workspace';
  const isWorkspace = (m) => path.posix.normalize(parseMount(m).target ?? '') === workspace;
  const own = (base.mounts ?? []).filter((m) => !isLegacyHome(m) && !isGitMount(m) && !(!composeMode && isWorkspace(m)));
  // Image mode: the image's devcontainer.metadata label still has the project's mounts, and `up` merges mounts by their
  // target as written, this config last. An empty tmpfs on each old-home and host-git/outbox target replaces the label's entry.
  const masks = composeMode ? [] : [...new Set((base.mounts ?? []).filter((m) => isLegacyHome(m) || isGitMount(m)).map((m) => parseMount(m).target))]
    .map((t) => `type=tmpfs,target=${t}`);
  if (composeMode && (base.mounts || mounts.length)) config.mounts = [...own, ...mounts];
  if (!composeMode) {
    for (const k of ['build', 'dockerFile', 'features', 'appPort']) delete config[k];
    config.image = tag;
    // The trial writes into the checkout from the host side (.acpxrc.json): a bind, not the project's workspace volume. It goes
    // in mounts, where it replaces the volume a v0.46 to v0.48 project has in the label on the same target (workspaceMount
    // would mount /workspace twice). Newer projects have the volume in workspaceMount, which the label does not carry.
    config.mounts = [`source=${checkout},target=${workspace},type=bind`, ...own.map(ownVolume), ...masks, ...mounts];
    config.workspaceMount = '';
    if (config.runArgs) config.runArgs = withoutPublished(config.runArgs);
    return { config };
  }
  if (!services) throw new Error('overrideConfig: a compose devcontainer needs its services (workspaceMounts)');
  const files = [].concat(base.dockerComposeFile).map((f) => path.resolve(dir, f));
  config.dockerComposeFile = [...files, composeFile];
  delete config.features;
  const target = base.workspaceFolder ?? '/workspace';
  const compose = ['services:', `  ${base.service}:`, `    image: ${tag}`, '    pull_policy: never', '    build: !reset null',
    '    ports: !reset []', '    environment:', "      ADW_E2E_DEVCONTAINER_UP: '1'",
    '    volumes:', `      - ${checkout}:${target}`, '      - type: tmpfs', `        target: ${LEGACY_HOME}`,
    ...GIT_TARGETS.flatMap((t) => ['      - type: tmpfs', `        target: ${t}`]),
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

// The `--id-label` of a trial's (or judge's) dev container, `project` its compose project name.
export const trialIdLabel = (project) => `adw.e2e.trial=${project}`;

// The CLI's `${devcontainerId}` for `--id-label <name=value>` (CLI 0.92.0): sha256 of the label object's JSON, base 32,
// 52 digits. The Features name their volumes with it (adw-state-…, adw-nm-…-…, adw-dind-…).
export function devcontainerId(idLabel) {
  const i = idLabel.indexOf('=');
  const labels = { [idLabel.slice(0, i)]: idLabel.slice(i + 1) };
  const hash = createHash('sha256').update(Buffer.from(JSON.stringify(labels, Object.keys(labels).sort()), 'utf8')).digest('hex');
  return BigInt(`0x${hash}`).toString(32).padStart(52, '0');
}

// The image `up` builds for the host uid on `--workspace-folder <checkout>` (CLI 0.92.0: vsc-<basename>-<sha256 of the
// folder>, sanitized as an image name, plus -uid). It exists before the container does.
export function uidImageName(checkout) {
  const folder = path.resolve(checkout);
  const name = `vsc-${path.basename(folder)}-${createHash('sha256').update(folder).digest('hex')}`.toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '').replace(/(\.[._-]|_[.-]|__[._-]|-+[._])[._-]*/g, (m, p) => p.slice(0, -1));
  return `${name}-uid`;
}

// The CLI's user data folder of the container in `dir`, private (700): in compose mode the CLI writes a compose file with
// the resolved containerEnv there (by default in a shared /tmp folder, group-writable, never removed). removeDevcontainer
// removes it.
export const cliDataFolder = (dir) => path.join(dir, 'cli-data');

/**
 * Starts the dev container of one trial (or judge) on `checkout`: the override config (and in compose mode the compose
 * file) goes into `dir`, one directory per container, and so does the CLI's own folder (cliDataFolder).
 * `devcontainer` is ensureE2eImage's (compose mode: with services).
 * `env` is launchEnv; login names never go into the config: the CLI would resolve them into argv or a compose file.
 * The CLI logs on stderr, which streams to the user; its result is the last JSON line of stdout.
 */
export function upDevcontainer({ dir, checkout, devcontainer, tag, idLabel, composeProject, mounts = [], env, exec }) {
  const data = cliDataFolder(dir);
  mkdirSync(data, { recursive: true, mode: 0o700 });
  chmodSync(data, 0o700);
  const configFile = path.join(dir, 'devcontainer.json');
  const composeFile = path.join(dir, 'compose.adw-e2e.yml');
  const { config, compose } = overrideConfig(devcontainer, { tag, checkout, mounts, composeFile });
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
  if (compose) writeFileSync(composeFile, compose);
  const cli = devcontainerCli();
  const r = exec(cli.command, [...cli.prefix, 'up', '--workspace-folder', checkout, '--override-config', configFile, '--id-label', idLabel,
    '--user-data-folder', data],
    { env: devcontainer.composeMode ? { ...env, COMPOSE_PROJECT_NAME: composeProject } : env, stdio: ['ignore', 'pipe', 'inherit'] });
  return upResult(r);
}

// The container of a finished `up`: its result is the last JSON line of stdout; an outcome other than success throws,
// Ctrl-C or SIGTERM as an InterruptError.
function upResult(r) {
  if (r.error) throw r.error;
  throwIfInterrupted(r);
  const last = String(r.stdout ?? '').trim().split('\n').reverse().find((l) => l.trim().startsWith('{'));
  let result = null;
  try { result = last ? JSON.parse(last) : null; } catch { /* not the result line */ }
  if (!result) {
    const detail = String(r.stderr ?? '').trim().slice(-500) || 'see the output above';
    throw new Error(`devcontainer up failed (${exitText(r)}): ${detail}`);
  }
  if (result.outcome !== 'success') throw new Error(`devcontainer up: ${result.message ?? result.outcome}`);
  return { containerId: result.containerId, remoteUser: result.remoteUser, remoteWorkspaceFolder: result.remoteWorkspaceFolder };
}

// Whether the project's own dev container exists (running or stopped: `up` starts it). Without it, `up` would build
// and start one just to look inside. `env` is the process env; a failing docker counts as none.
export function projectContainerExists({ root, env, exec }) {
  const r = exec('docker', ['ps', '-aq', '--filter', `label=${localFolderLabel(root)}`], { env: launchEnv(root, env), encoding: 'utf8' });
  return !r.error && r.status === 0 && String(r.stdout ?? '').trim() !== '';
}

/**
 * `argv` in the project's own dev container, the one ./adw.sh starts: the launcher's certificate step, `up` on the
 * project's config (starts it, or finds it running; it stays running), then `docker exec` as its remote user. Not
 * through .adw/launch.mjs: the setup may have just written devcontainer.json without the launchers. Nothing goes in
 * by env: a login the command needs is the container's own (its state volume, the project's containerEnv).
 * `env` is the process env; returns the spawnSync result of the exec. Ctrl-C during `up` is an InterruptError.
 */
export function projectExec({ root, env, exec, argv, stdio = 'pipe', tty = false, log = (m) => console.log(m) }) {
  const lenv = launchEnv(root, env);
  syncProjectCerts({ root, env: lenv, log });
  const cli = devcontainerCli();
  const r = exec(cli.command, [...cli.prefix, 'up', '--workspace-folder', root], { cwd: root, env: lenv, stdio: ['ignore', 'pipe', 'inherit'] });
  const { containerId, remoteUser, remoteWorkspaceFolder } = upResult(r);
  return exec('docker', ['exec', ...(tty ? ['-i', '-t'] : []), '-u', remoteUser, '-w', remoteWorkspaceFolder, containerId, ...argv],
    { env: lenv, encoding: 'utf8', stdio });
}

// Another Ctrl-C during a cleanup ends the docker client of the current step, which is then repeated: nobody else does it.
// Twice at most, so that a client that always ends like this cannot hold up the exit.
export function untilDone(step, cut = interruptSignal) {
  let r = step();
  for (let i = 0; i < 2 && cut(r); i++) r = step();
  return r;
}

const gone = (r) => /no such/i.test(String(r.stderr ?? ''));

/**
 * Removes a trial's dev container and everything `up` created for it, best effort (failures warn, "No such …" is
 * fine): `containerId` and every container of `idLabel` (one a failed or interrupted `up` left behind), their named
 * volumes of this devcontainerId (overrideConfig gives every named volume of an image-mode container one; compose mode's
 * belong to the compose project), the compose project `composeProject` (a no-op
 * for an image-mode container), the CLI's `vsc-…-uid` image of the containers and of `checkout` (built before the
 * container: a failed or interrupted `up` may leave it alone) and the CLI's folder in `dir` (upDevcontainer's).
 */
export function removeDevcontainer({ containerId, composeProject, idLabel, checkout, dir, exec, warn = (m) => console.warn(m) }) {
  const step = (args, cut) => {
    let r;
    try { r = untilDone(() => exec('docker', args), cut); } catch (e) { r = { error: e }; }
    if (r.error) warn(`! docker ${args[0]} failed: ${r.error.message}`);
    else if (r.status !== 0 && !gone(r)) warn(`! docker ${args[0]} failed: ${String(r.stderr ?? '').trim().slice(-500) || `exit ${r.status}`}`);
    return r;
  };
  const ids = new Set(containerId ? [containerId] : []);
  if (idLabel) {
    const r = step(['ps', '-aq', '--no-trunc', '--filter', `label=${idLabel}`]);
    if (r.status === 0) for (const id of String(r.stdout ?? '').split('\n').map((s) => s.trim()).filter(Boolean)) ids.add(id);
  }
  const id = idLabel ? devcontainerId(idLabel) : null;
  const volumes = new Set(); const images = new Set();
  for (const c of ids) {
    // Cut off, it ends with 1 and `error during connect`; without its answer the volumes would stay.
    const r = step(['inspect', c], (x) => x.status !== 0 && !gone(x));
    let info = [];
    try { info = r.status === 0 ? JSON.parse(String(r.stdout ?? '') || '[]') : []; } catch { /* nothing to collect */ }
    for (const i of info) {
      for (const m of i.Mounts ?? []) if (m.Type === 'volume' && id && m.Name?.includes(id)) volumes.add(m.Name);
      if (/^vsc-.+-uid(:latest)?$/.test(i.Config?.Image ?? '')) images.add(i.Config.Image);
    }
  }
  for (const c of ids) step(['rm', '-f', '-v', c]);
  // Compose finds the project by its label: no files needed.
  // Cut off while docker looks for its plugins, it ends with 125 or 255 like a failure: so any failure is repeated.
  if (composeProject) step(['compose', '-p', composeProject, 'down', '-v'], (r) => r.status !== 0);
  for (const v of volumes) step(['volume', 'rm', v]);
  if (checkout) images.add(uidImageName(checkout));
  for (const image of images) step(['image', 'rm', image]);
  if (dir) {
    try { rmSync(cliDataFolder(dir), { recursive: true, force: true }); } catch (e) { warn(`! removing ${cliDataFolder(dir)} failed: ${e.message}`); }
  }
}

// The argv of a docker exec into a dev container. Logins and e2e.env go in by name (docker copies the values from its
// own env, which the caller sets to launchEnv); `env` holds only non-secret settings.
export const dockerExecArgs = ({ containerId, user, workspace, envNames = [] }) => (argv, { interactive = false, env = {} } = {}) =>
  ['exec', ...(interactive ? ['-i'] : []), '-u', user, '-w', workspace, ...envNames.flatMap((n) => ['-e', n]),
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), containerId, ...argv];

// Content by stdin (never argv) into a file in the container, owned by `user`, mode 600.
export function writeInContainer({ exec, containerId, user, to, input }) {
  const r = exec('docker', ['exec', '-i', '-u', user, containerId, 'sh', '-c', 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"', 'sh', to], { input });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`docker exec failed (exit ${r.status}): ${String(r.stderr ?? '').trim().slice(-500)}`);
}

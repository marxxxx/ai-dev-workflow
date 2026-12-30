// Dev-container setup written by `init`: stack detection and the rendering of the project-owned
// Dev Container files (devcontainer.json, the certificates Dockerfile, the README) from
// agent-src/container/. These files are written once and then belong to the project; the generator
// pipeline never renders or checks them.
//
// Templates use `@@KEY@@` placeholders (plain string replacement, separate from `{{token}}`).

import fs from 'node:fs';
import path from 'node:path';
import {
  SRC_DIR, ADW_DIR, ENV_FILE, README_FILE, LAUNCHERS, DEVCONTAINER_DIR, DEVCONTAINER_FILE, DEVCONTAINER_DOCKERFILE,
  CERTS_DIR, CONFIG_HASH_FILE, OUTBOX_DIR, adwMounts, workspaceVolumeMount,
} from './constants.mjs';
import { volumeSlug } from './identity.mjs';
import { HARNESS_TABLE, HARNESS_IDS, DEFAULT_HARNESSES } from './harnesses.mjs';
import { syncCerts, isUsableCaDir, ensureOutbox, ensureHostRemote } from '../container/launch.mjs';

const TEMPLATE_DIR = path.join(SRC_DIR, 'container');
const FEATURES_CONFIG = path.join(SRC_DIR, 'config', 'features.json');

export const STACKS = ['node', 'dotnet', 'generic'];
/** The harnesses that have a Dev Container Feature. */
export const HARNESSES = HARNESS_IDS.filter((h) => HARNESS_TABLE[h].feature);
export const HARNESS_FEATURE = Object.fromEntries(HARNESSES.map((h) => [h, HARNESS_TABLE[h].feature]));
export const BACKEND_FEATURE = { github: 'github-cli', gitea: 'tea', 'azure-devops': 'azure-cli', file: null };
export const STACK_FEATURE = { node: 'node-stack', dotnet: 'dotnet-stack', generic: null };

export const PROXY_VARS = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'];
const HARDENING = [
  '--cap-drop=ALL',
  ...['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'KILL', 'SETUID', 'SETGID'].map((c) => `--cap-add=${c}`),
  '--security-opt=no-new-privileges',
];

/** The .gitignore lines of a Dev Container project besides .adw/.env: the certificates, the launcher's config hash and the outbox repo. */
export const DEVCONTAINER_IGNORES = [
  `${CERTS_DIR}/*`, `!${CERTS_DIR}/.gitkeep`, CONFIG_HASH_FILE, `${OUTBOX_DIR}/*`, `!${OUTBOX_DIR}/.gitkeep`,
];

/**
 * Default stack for the project root. .NET wins when both are present: its image is what makes
 * the C# language server work, and it still builds a JS frontend.
 */
export function detectStack(projectRoot) {
  const entries = fs.readdirSync(projectRoot);
  if (entries.some((e) => /\.(sln|slnx|csproj)$/i.test(e))) return 'dotnet';
  if (entries.includes('package.json')) return 'node';
  return 'generic';
}

/** The published Feature pins of agent-src/config/features.json; throws when no base image is pinned. */
export function loadFeaturesConfig(file = FEATURES_CONFIG) {
  const { registry, base, devcontainerCli, features, harnesses } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!base) throw new Error('agent-src/config/features.json pins no published base image');
  return { registry, base, devcontainerCli, features, harnesses };
}

/** Feature ids of a setup, in devcontainer.json order. */
export function featureIds({ stack, harnesses = DEFAULT_HARNESSES, backend, dind }) {
  if (!(backend in BACKEND_FEATURE)) throw new Error(`Unknown ticketing backend '${backend}' (${Object.keys(BACKEND_FEATURE).join(', ')})`);
  if (!(stack in STACK_FEATURE)) throw new Error(`Unknown container stack '${stack}' (${STACKS.join(', ')})`);
  return [
    'toolstack',
    ...HARNESSES.filter((h) => harnesses.includes(h)).map((h) => HARNESS_FEATURE[h]),
    'superpowers', 'serena', 'playwright', 'context7',
    BACKEND_FEATURE[backend],
    STACK_FEATURE[stack],
    dind ? 'docker-in-docker' : null,
  ].filter(Boolean);
}

/** The devcontainer.json content of a setup as an object. `volumeName` is the project's part of the volume names. */
export function devcontainerConfig({
  name, volumeName = volumeSlug(name), stack, harnesses = DEFAULT_HARNESSES, backend, dind = false, certs = false, features = loadFeaturesConfig(),
}) {
  const ids = featureIds({ stack, harnesses, backend, dind });
  const proxy = Object.fromEntries(PROXY_VARS.map((v) => [v, `\${localEnv:${v}}`]));
  const config = { name };
  if (certs) config.build = { dockerfile: 'Dockerfile', args: { BASE_IMAGE: features.base, ...proxy } };
  else config.image = features.base;
  config.features = Object.fromEntries(ids.map((id) => {
    if (!features.features[id]) throw new Error(`agent-src/config/features.json pins no version for the Feature '${id}'`);
    return [`${features.registry}/${id}:${features.features[id]}`, {}];
  }));
  Object.assign(config, {
    remoteUser: 'dev',
    init: true,
    workspaceMount: workspaceVolumeMount(volumeName),
    workspaceFolder: '/workspace',
    containerEnv: {
      CONTEXT7_API_KEY: '\${localEnv:CONTEXT7_API_KEY}',
      AZURE_TENANT_ID: '\${localEnv:AZURE_TENANT_ID}',
      ...proxy,
    },
    runArgs: [...(dind ? [] : HARDENING), '--shm-size=1g'],
    mounts: adwMounts(volumeName, ids),
  });
  return config;
}

/** Where a devcontainer.json came from, for its header comment (`@@ORIGIN@@`). */
export const INIT_ORIGIN = 'Written once by `adw init`';
export const UPGRADE_ORIGIN = 'Written by `adw upgrade` from the old compose setup';

const readTemplate = (rel) => fs.readFileSync(path.join(TEMPLATE_DIR, rel), 'utf8');

/** Replace `@@KEY@@` placeholders; a placeholder alone on its line is dropped with the line when empty. */
function fill(text, values) {
  return text
    .replace(/^@@([A-Z_]+)@@\n/gm, (m, key) => (key in values ? (values[key] ? `${values[key]}\n` : '') : m))
    .replace(/@@([A-Z_]+)@@/g, (m, key) => (key in values ? values[key] : m));
}

/**
 * One container template (`devcontainer.json`, `Dockerfile`, …) with its `@@KEY@@` placeholders filled;
 * throws when one is left.
 */
export function renderContainerTemplate(rel, values = {}) {
  const content = fill(readTemplate(rel), values);
  const left = content.match(/@@[A-Z_]+@@/);
  if (left) throw new Error(`container template: unresolved placeholder ${left[0]} in ${rel}`);
  return content;
}

/**
 * The Dev Container files for a project, relative to its root, in write order: devcontainer.json,
 * the Dockerfile (only with `certs`) and the README. Throws when a template still carries a
 * placeholder after rendering.
 */
export function renderDevcontainerFiles({
  name, volumeName = volumeSlug(name), stack, harnesses = DEFAULT_HARNESSES, backend, dind = false, certs = false, giteaLogin = '',
  features = loadFeaturesConfig(),
}) {
  const config = devcontainerConfig({ name, volumeName, stack, harnesses, backend, dind, certs, features });
  const values = {
    CONFIG: JSON.stringify(config, null, 2), GITEA_LOGIN: giteaLogin, ORIGIN: INIT_ORIGIN,
    CERTS_DOCKERFILE: readTemplate('Dockerfile').trimEnd().replace(/^(?=.)/gm, '   '), // for the README
  };
  values.TICKETING = fill(readTemplate(`ticketing/${backend}.md`), values).trimEnd();

  const files = [
    { path: DEVCONTAINER_FILE, template: 'devcontainer.json' },
    ...(certs ? [{ path: DEVCONTAINER_DOCKERFILE, template: 'Dockerfile' }] : []),
    { path: README_FILE, template: 'README.md' },
  ].map(({ template, ...f }) => ({ ...f, content: renderContainerTemplate(template, values) }));
  return files;
}

/**
 * Append `line` to `file` unless a (trimmed) line already equals it; creates the file when
 * missing. Returns whether the file changed.
 */
export function ensureLine(file, line) {
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (current.split(/\r?\n/).some((l) => l.trim() === line)) return false;
  const sep = current && !current.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(file, `${current}${sep}${line}\n`);
  return true;
}

/**
 * Append `KEY=value` to the env file `file` unless it already assigns KEY (a value set by hand
 * always wins); creates the file when missing. Returns whether the file changed.
 */
export function setEnvVar(file, key, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const assigns = new RegExp(`^\\s*(export\\s+)?${key}\\s*=`);
  if (current.split(/\r?\n/).some((l) => assigns.test(l))) return false;
  const sep = current && !current.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(file, `${current}${sep}${key}=${value}\n`);
  return true;
}

/**
 * Replace the (trimmed) line `oldLine` of `file` with `newLine`, keeping the other lines and the
 * line endings. Returns false when the file is missing or has no such line.
 */
export function replaceLine(file, oldLine, newLine) {
  if (!fs.existsSync(file)) return false;
  const parts = fs.readFileSync(file, 'utf8').split(/(\r?\n)/); // content, separator, content, …
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    if (!changed && parts[i].trim() === oldLine) { parts[i] = newLine; changed = true; }
  }
  if (changed) fs.writeFileSync(file, parts.join(''));
  return changed;
}

/** Printed by `init` when the Docker daemon overlay is enabled. */
export const DIND_WARNING = [
  'WARNING: the docker-in-docker Feature in .devcontainer/devcontainer.json reduces isolation.',
  '  It runs a privileged Docker daemon next to the agent, and every agent in the container can',
  '  reach its socket. That is root-equivalent: on Linux the agent can become root on the host; on',
  '  Windows/macOS it can become root in the Docker Desktop VM, which reaches your drives.',
  '  Enable it only where that is acceptable. Remove the Feature from .devcontainer/devcontainer.json to turn it off.',
].join('\n');

/**
 * Write the Dev Container files into `projectRoot`, each only when missing, then make sure
 * `.adw/.env`, the certificates in `.devcontainer/certs/`, the launcher's config hash and the outbox are git-ignored and `adw.sh` keeps LF
 * endings, create `.adw/outbox/` and the host remote `adw` pointing at it. `opts.env` settings are added to `.adw/.env` unless it already assigns them. With `certs`
 * the folder always holds a `.gitkeep` (the Dockerfile's `COPY certs/` needs the folder), and a set
 * `env.AGENT_CA_DIR` is copied into it; an unusable directory is skipped (init warns about it).
 * Returns the relative paths written, those left untouched, the setting keys kept as they were and
 * the certificate sync result (null when none ran) and the state of the git remote `adw` ('added', 'present' or 'skipped').
 */
export function writeContainerFiles(projectRoot, { env = {}, ...opts }) {
  const written = [];
  const skipped = [];
  const kept = [];
  let synced = null;
  fs.mkdirSync(path.join(projectRoot, ADW_DIR), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, DEVCONTAINER_DIR), { recursive: true });
  for (const f of renderDevcontainerFiles({ volumeName: volumeSlug(opts.name, path.basename(projectRoot)), ...opts })) {
    const dest = path.join(projectRoot, f.path);
    if (fs.existsSync(dest)) { skipped.push(f.path); continue; }
    fs.writeFileSync(dest, f.content);
    if (f.mode) fs.chmodSync(dest, f.mode);
    written.push(f.path);
  }
  if (opts.certs) {
    const dest = path.join(projectRoot, CERTS_DIR);
    fs.mkdirSync(dest, { recursive: true });
    // An unusable directory is skipped (init warns); any other failure (permissions, copy) propagates.
    if (isUsableCaDir(env.AGENT_CA_DIR)) synced = syncCerts(env.AGENT_CA_DIR, dest);
    const keep = path.join(dest, '.gitkeep');
    if (!fs.existsSync(keep)) fs.writeFileSync(keep, '');
  }
  if (ensureOutbox(projectRoot)) written.push(`${OUTBOX_DIR}/.gitkeep`);
  const remote = ensureHostRemote(projectRoot);
  const ignored = [ENV_FILE, ...DEVCONTAINER_IGNORES].map((line) => ensureLine(path.join(projectRoot, '.gitignore'), line));
  if (ignored.some(Boolean)) written.push('.gitignore');
  if (ensureLine(path.join(projectRoot, '.gitattributes'), `${LAUNCHERS.sh} text eol=lf`)) written.push('.gitattributes');
  let envChanged = false;
  for (const [key, value] of Object.entries(env)) {
    if (setEnvVar(path.join(projectRoot, ENV_FILE), key, value)) envChanged = true;
    else kept.push(key);
  }
  if (envChanged) written.push(ENV_FILE);
  return { written, skipped, kept, synced, remote };
}

// One-line ticketing login per backend for the next-steps printout; `file` has none.
const TICKETING_LOGIN = {
  github: './adw.sh gh auth login && ./adw.sh gh auth setup-git',
  gitea: './adw.sh tea login add  (flags: .adw/README.md, section 3)',
  'azure-devops': './adw.sh az login --use-device-code --allow-no-subscriptions',
};

// Per harness, for the next-steps printout: the login command, the command that starts a session, how it writes
// AGENTS.md (Vibe has no /init) and the dir `generate` writes for it (Vibe only with azure-devops, for its ado server).
const HARNESS_COMMANDS = {
  'claude-code': { login: './adw.sh claude', start: './adw.sh claude --dangerously-skip-permissions', agentsMd: './adw.sh claude, then /init', dir: '.claude' },
  codex: { login: './adw.sh codex login --device-auth', start: './adw.sh codex', agentsMd: './adw.sh codex, then /init', dir: '.codex' },
  opencode: { login: './adw.sh opencode auth login', start: './adw.sh opencode', agentsMd: './adw.sh opencode, then /init', dir: '.opencode' },
  vibe: { login: './adw.sh vibe --setup', start: './adw.sh vibe', agentsMd: './adw.sh vibe, then ask it to write AGENTS.md for this project', dir: null },
};

/** The numbered next steps printed by `init` after a container setup, specific to `backend` and the selected `harnesses`. */
export function nextSteps({ backend, version, harnesses = DEFAULT_HARNESSES }) {
  const dirs = [...harnesses.map((h) => HARNESS_COMMANDS[h].dir).filter(Boolean), '.agents'];
  if (harnesses.includes('vibe') && backend === 'azure-devops') dirs.push('.vibe');
  const writer = harnesses.find((h) => HARNESS_COMMANDS[h].agentsMd.endsWith('/init')) ?? harnesses[0];
  const steps = [
    `npx @strobl_dev/adw@${version} generate  (renders ${dirs.join('/')})`,
    'Commit .devcontainer/, .adw/, adw.sh, adw.ps1 and the generated dirs. The first start clones /workspace from your committed state.',
    `Log in once: ${harnesses.map((h) => HARNESS_COMMANDS[h].login).join(' / ')}`,
    TICKETING_LOGIN[backend],
    `Create AGENTS.md: ${HARNESS_COMMANDS[writer].agentsMd} (add an "End-to-end testing" section for the adw skill's e2e check). `
      + 'Commit it in the container and run git push host <branch> there; on the host: git fetch adw && git merge adw/<branch>',
    `Start working: ${HARNESS_COMMANDS[harnesses[0]].start}, then ask for the adw skill on a ticket.`,
    'VS Code: run "Dev Containers: Reopen in Container" to work in the same container.',
  ].filter(Boolean);
  return [
    'Next steps:',
    ...steps.map((s, i) => `  ${i + 1}. ${s}`),
    '  Details: .adw/README.md  (PowerShell: .\\adw.ps1 instead of ./adw.sh)',
  ].join('\n');
}

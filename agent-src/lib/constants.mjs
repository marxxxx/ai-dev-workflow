// Shared constants + tiny CLI-arg primitive. Leaf module — imports only the leaf harnesses.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HARNESS_TABLE } from './harnesses.mjs';

// SRC_DIR is the package payload root (agent-src/): it holds the unit sources (agents/,
// skills/, includes/) and the config/ dir. This module lives in agent-src/lib/, so resolve
// one level up to reach the payload root.
export const SRC_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const PACKAGE = JSON.parse(fs.readFileSync(path.join(SRC_DIR, '..', 'package.json'), 'utf8'));
export const PACKAGE_NAME = PACKAGE.name;
// What every generated file is stamped with, e.g. `@strobl_dev/adw@0.44.0`.
export const PACKAGE_SPEC = `${PACKAGE.name}@${PACKAGE.version}`;
export const BANNER_PREFIX = 'DO NOT EDIT — generated from ';

/** One-line banner text; `customSource` names a project's .adw/custom/ input when it has one. */
export function bannerText(customSource) {
  return `${BANNER_PREFIX}${PACKAGE_SPEC}${customSource ? ` + ${customSource}` : ''}`;
}
export const KNOWN_PLATFORMS = Object.values(HARNESS_TABLE).map((h) => h.platform);

// Project-owned, committed files and dirs under the project root. All forward-slash relative paths,
// used as path.join(root, X). Everything adw keeps in a consuming project lives in ADW_DIR.
export const ADW_DIR = '.adw';
export const PROJECT_FILE = '.adw/project.json';
// Mirrors the agent-src/{agents,skills}/<name>/ layout and lets a project override or extend the body
// of any shipped unit. See lib/units.mjs.
export const CUSTOM_DIR = '.adw/custom';
export const ENV_FILE = '.adw/.env';
export const README_FILE = '.adw/README.md';
// Legacy Compose file names, read by the migration only.
export const COMPOSE_FILES = {
  base: '.adw/compose.yml',
  certs: '.adw/compose.certs.yml',
  dind: '.adw/compose.dind.yml',
  dindCerts: '.adw/compose.dind-certs.yml',
};
export const DEVCONTAINER_DIR = '.devcontainer';
export const DEVCONTAINER_FILE = '.devcontainer/devcontainer.json';
export const DEVCONTAINER_DOCKERFILE = '.devcontainer/Dockerfile';
export const DEVCONTAINER_COMPOSE = '.devcontainer/compose.yml';
export const CERTS_DIR = '.devcontainer/certs';
// /workspace lives in a named volume; the host's .git is mounted read-only and the outbox (a bare repo the
// container pushes to, the host remote `adw` points at it) is the only writable path back to the host.
// agent-src/container/launch.mjs is copied into projects and repeats OUTBOX_DIR and HOST_REMOTE (a test pins them).
// The volume goes in "mounts", the only place the Dev Container CLI resolves ${devcontainerId}. The host .git mount
// is the "workspaceMount": JetBrains IDEs refuse an empty one, and without the key the CLI binds the project at /workspace.
export const WORKSPACE_TARGET = '/workspace';
export const WORKSPACE_VOLUME_MOUNT = `source=adw-workspace-\${devcontainerId},target=${WORKSPACE_TARGET},type=volume`;
export const OLD_WORKSPACE_MOUNT = 'source=${localWorkspaceFolder},target=/workspace,type=bind';
export const HOST_GIT_TARGET = '/var/lib/adw/host.git';
export const OUTBOX_TARGET = '/var/lib/adw/outbox.git';
export const OUTBOX_DIR = '.adw/outbox';
export const HOST_REMOTE = 'adw';
export const HOST_GIT_MOUNT = `source=\${localWorkspaceFolder}/.git,target=${HOST_GIT_TARGET},type=bind,readonly`;
export const OUTBOX_MOUNT = `source=\${localWorkspaceFolder}/${OUTBOX_DIR},target=${OUTBOX_TARGET},type=bind`;
export const LAUNCHERS = { sh: 'adw.sh', ps1: 'adw.ps1', mjs: '.adw/launch.mjs' };
// Where the launcher keeps the hash of .devcontainer/ it last started (git-ignored, per machine).
export const CONFIG_HASH_FILE = '.adw/.devcontainer.sha256';
// Where a migrated project mounts its old home volume read-only; adw-configure imports logins and sessions from it.
// The toolstack Feature cannot import this package: features/src/toolstack/lib/runtime.mjs has its own LEGACY_HOME.
export const LEGACY_HOME = '/var/lib/adw/legacy-home';

// The npx spec for the azure-devops MCP server, used by both the .mcp.json and the Codex
// config.toml renderers. Pinned to a major: v2 renamed every v1 tool (wit_get_work_item →
// wit_work_item(action: "get"), …), and a floating `latest` silently breaks the tool names
// documented in includes/ticketing-azure-devops.md. Bump this deliberately, together with that include.
export const ADO_MCP_PACKAGE = '@azure-devops/mcp@2';

/** Value that follows `flag` in argv, or '' when the flag (or its value) is absent. */
export function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i !== -1 && argv[i + 1] ? argv[i + 1] : '';
}

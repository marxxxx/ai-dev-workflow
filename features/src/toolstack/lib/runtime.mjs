// The runtime setup adw-configure took over from the old image's launcher and entrypoint: the
// Codex base config, the workspace, the one-time import of the old home volume, startup hooks
// and the Git check.
import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export const LEGACY_HOME = '/var/lib/adw/legacy-home';
// The harness and CLI homes the toolstack Feature links into the state volume.
export const HOME_ENTRIES = ['.claude', '.claude.json', '.codex', '.config/opencode', '.local/share/opencode', '.azure', '.config/gh', '.config/tea'];

// Logins live in a file (the container has no keyring), the workspace is trusted, and Codex never
// updates itself: the version comes from the Feature. The same object comes back when nothing changes.
export function codexBaseConfig(config, { workspace }) {
  const project = config.projects?.[workspace] ?? {};
  if (config.cli_auth_credentials_store === 'file' && config.check_for_update_on_startup === false
    && project.trust_level === 'trusted') return config;
  return {
    ...config,
    cli_auth_credentials_store: 'file',
    check_for_update_on_startup: false,
    projects: { ...config.projects, [workspace]: { ...project, trust_level: 'trusted' } },
  };
}

export function resolveWorkspace({ env, run, cwd }) {
  if (env.ADW_WORKSPACE) return env.ADW_WORKSPACE;
  try {
    const result = run(['git', 'rev-parse', '--show-toplevel']);
    const top = result.status === 0 ? result.stdout.trim() : '';
    if (top) return top;
  } catch { /* no git: the working directory */ }
  return cwd;
}

function missingOrEmpty(file) {
  let stats;
  try { stats = lstatSync(file); } catch { return true; }
  if (stats.isDirectory()) return readdirSync(file).length === 0;
  return stats.isFile() && stats.size === 0;
}

// A migrated project mounts the old home volume read-only at `legacy`. Its logins and settings
// arrive once; whatever the new container already has wins.
export function importLegacyHome({ legacy = LEGACY_HOME, stateHome, managed, warn = () => {} }) {
  if (!existsSync(legacy) || managed.legacyHomeImported) return [];
  const copied = [];
  for (const entry of HOME_ENTRIES) {
    const source = path.join(legacy, entry);
    const target = path.join(stateHome, entry);
    if (!existsSync(source) || !missingOrEmpty(target)) continue;
    try {
      cpSync(source, target, { recursive: true, verbatimSymlinks: true });
      copied.push(entry);
    } catch (error) {
      warn(`could not import ${entry} from the old home (${error.message}); log in once more`);
    }
  }
  managed.legacyHomeImported = true;
  return copied;
}

// Hooks other Features drop into startup.d (dev-certificate trust, Docker proxy, Serena home).
export function runStartupHooks(dir, run, log) {
  let names;
  try { names = readdirSync(dir).sort(); } catch { return; }
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const stats = statSync(file);
      if (!stats.isFile() || !(stats.mode & 0o111)) continue;
    } catch { continue; }
    try {
      const result = run([file]);
      if (result.status !== 0) {
        log(`startup hook ${name} failed: ${(result.stderr || result.stdout || '').trim() || `exit ${result.status}`}`);
      }
    } catch (error) {
      log(`startup hook ${name} failed: ${error.message}`);
    }
  }
}

// Ported from the old image's validate-workspace.mjs, now a warning: a worktree or a checkout
// whose Git directory sits outside the mounted project has no working Git in the container.
export function gitDirOutside(workspace) {
  if (!existsSync(path.join(workspace, '.git'))) return null;
  const root = realpathSync(workspace);
  const marker = path.join(root, '.git');
  const inside = candidate => {
    const relative = path.relative(root, candidate);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  const problem = `Git directory is outside ${workspace} or missing, so Git does not work in the container. `
    + 'Use a standalone checkout or keep the complete Git directory inside the project.';
  const resolve = candidate => (inside(path.resolve(candidate)) && existsSync(candidate) && inside(realpathSync(candidate))
    ? realpathSync(candidate) : null);
  let git = resolve(marker);
  if (!git) return problem;
  if (statSync(git).isFile()) {
    const match = /^gitdir: (.+)\s*$/m.exec(readFileSync(git, 'utf8'));
    if (!match) return `${path.join(workspace, '.git')} is not a valid .git file: expected a gitdir reference.`;
    git = resolve(path.resolve(root, match[1].trim()));
    if (!git) return problem;
  }
  const common = path.join(git, 'commondir');
  if (existsSync(common) && !resolve(path.resolve(git, readFileSync(common, 'utf8').trim()))) return problem;
  return null;
}

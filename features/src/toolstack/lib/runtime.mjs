// The runtime setup adw-configure took over from the old image's launcher and entrypoint: the
// Codex base config, the workspace, the one-time import of the old home volume, startup hooks
// and the Git check.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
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

function lexists(file) {
  try { lstatSync(file); return true; } catch { return false; }
}

// A zero-byte file holds nothing to protect (the state volume may start with an empty placeholder).
function missing(file) {
  let stats;
  try { stats = lstatSync(file); } catch { return true; }
  return stats.isFile() && stats.size === 0;
}

// A migrated project mounts the old home volume read-only at `legacy`. Its logins and settings
// arrive once, file by file: a file is copied only when the new home lacks it, so a directory the
// new container already started (the VS Code Claude extension writes ~/.claude before postStart)
// still receives the login next to it. Symlinks are copied verbatim. The import counts as done only
// when nothing failed; otherwise the next start tries again.
export function importLegacyHome({ legacy = LEGACY_HOME, stateHome, managed, warn = () => {} }) {
  if (!existsSync(legacy) || managed.legacyHomeImported) return [];
  const copied = [];
  let failed = false;
  const visit = relative => {
    const source = path.join(legacy, relative);
    const target = path.join(stateHome, relative);
    try {
      const stats = lstatSync(source);
      if (stats.isDirectory()) {
        for (const name of readdirSync(source).sort()) visit(path.join(relative, name));
        return;
      }
      if (!missing(target)) return;
      mkdirSync(path.dirname(target), { recursive: true });
      rmSync(target, { force: true });
      if (stats.isSymbolicLink()) symlinkSync(readlinkSync(source), target);
      else cpSync(source, target);
      copied.push(relative.split(path.sep).join('/'));
    } catch (error) {
      failed = true;
      warn(`could not import ${relative.split(path.sep).join('/')} from the old home (${error.message}); log in once more`);
    }
  };
  for (const entry of HOME_ENTRIES) if (lexists(path.join(legacy, entry))) visit(entry);
  if (!failed) managed.legacyHomeImported = true;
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

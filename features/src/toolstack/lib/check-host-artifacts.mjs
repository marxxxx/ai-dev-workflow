// Warns when the mounted project carries build artifacts of the host platform that no
// container volume masks, and when in-tree .NET output is shared without a redirect.
// Advisory only: host and container installs overwrite each other, but the agents still
// start. Read-only, and it never descends into a dependency tree.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspaceMounts } from './workspace-mounts.mjs';

const MAX_DEPTH = 5;
const SKIP = new Set(['.git', '.vs', '.hg', '.svn']);
const HOST_PACKAGE = /(^|-)(win32|windows|darwin)(-|$)|msvc/i;
const HOST_SHIM = /\.(cmd|ps1)$/i;
const PROJECT_FILE = /\.(csproj|fsproj)$/i;
const OUTPUT = new Set(['bin', 'obj']);

const slashes = target => target.split(path.sep).join('/');

function entries(directory) {
  try { return readdirSync(directory, { withFileTypes: true }); } catch { return []; }
}

function masked(directory, mounts) {
  const target = slashes(directory);
  return mounts.some(mount => target === slashes(mount) || target.startsWith(`${slashes(mount)}/`));
}

// apps/web/node_modules -> adw-nm-${devcontainerId}-apps-web; a root node_modules -> ...-root. The
// devcontainer CLI fills in ${devcontainerId}, so every project gets its own volume.
function volumeName(relative) {
  const parent = path.posix.dirname(slashes(relative));
  const slug = parent === '.' ? 'root' : parent.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `adw-nm-\${devcontainerId}-${slug || 'root'}`;
}

// pnpm materialises packages as symlinks into its store, so a directory check alone misses
// them — a symlinked entry is just as much a candidate as a real directory here.
const isPackageLike = entry => entry.isDirectory() || entry.isSymbolicLink();

function hostTrace(nodeModules) {
  for (const entry of entries(path.join(nodeModules, '.bin'))) {
    if (!entry.isDirectory() && HOST_SHIM.test(entry.name)) return path.join('.bin', entry.name);
  }
  for (const entry of entries(nodeModules)) {
    if (!isPackageLike(entry)) continue;
    if (HOST_PACKAGE.test(entry.name)) return entry.name;
    if (!entry.name.startsWith('@')) continue;
    for (const scoped of entries(path.join(nodeModules, entry.name))) {
      if (isPackageLike(scoped) && HOST_PACKAGE.test(scoped.name)) return `${entry.name}/${scoped.name}`;
    }
  }
  return null;
}

const MAX_TRACE_WARNINGS = 3;

// workspace: the project's path in the container, for the mask target of the recipe.
export function findHostArtifacts({ root, workspace = '/workspace', mounts = [], artifactsPath = '' }) {
  const warnings = [];
  const traced = [];
  const output = [];
  const queue = [{ directory: root, depth: 0 }];
  while (queue.length) {
    const { directory, depth } = queue.shift();
    const list = entries(directory);
    // MSBuild writes bin/obj into the same directory as the project file, so only a bin/obj
    // that sits next to one is .NET output — a csproj elsewhere in the tree proves nothing
    // about an unrelated bin/ (a plain Node CLI's own bin/, for example).
    const hasProjectFile = list.some(entry => entry.isFile() && PROJECT_FILE.test(entry.name));
    for (const entry of list) {
      const full = path.join(directory, entry.name);
      if (entry.name === 'node_modules') {
        // A symlinked node_modules (moved onto a faster disk, say) is just as much a
        // candidate as a real directory — but either way it is inspected here, never
        // descended into by the BFS below.
        if (!isPackageLike(entry)) continue;
        if (masked(full, mounts)) continue;
        const trace = hostTrace(full);
        if (trace) traced.push({ relative: path.relative(root, full), trace });
        continue;
      }
      if (!entry.isDirectory()) continue;
      if (OUTPUT.has(entry.name)) {
        if (hasProjectFile && !masked(full, mounts)) output.push(path.relative(root, full));
        continue;
      }
      if (SKIP.has(entry.name)) continue;
      if (depth + 1 < MAX_DEPTH) queue.push({ directory: full, depth: depth + 1 });
    }
  }
  for (const { relative, trace } of traced.slice(0, MAX_TRACE_WARNINGS)) {
    const source = JSON.stringify(volumeName(relative));
    const mount = path.posix.join(slashes(workspace), slashes(relative));
    const target = JSON.stringify(mount);
    const volume = source.slice(1, -1).replace(/^adw-nm-\$\{devcontainerId\}-/, 'deps-');
    warnings.push([
      `agent runtime: warning: ${slashes(relative)} holds host-platform files (${slashes(trace)})`,
      '  and no container volume masks it, so host and container installs overwrite each other.',
      '  Add this volume to "mounts" in .devcontainer/devcontainer.json, then rebuild the container:',
      `      { "source": ${source}, "target": ${target}, "type": "volume" }`,
      "  or, if .devcontainer/compose.yml defines the container, under the dev service's volumes:",
      `      - ${volume}:${mount}`,
      `  and declare ${volume} under the top-level volumes: of that file.`,
    ].join('\n'));
  }
  if (traced.length > MAX_TRACE_WARNINGS) {
    const further = traced.length - MAX_TRACE_WARNINGS;
    warnings.push(`agent runtime: warning: ${further} more unmasked dependency tree(s) found; the same recipe applies.`);
  }
  if (!artifactsPath && output.length) {
    const listed = output.slice(0, 3).map(slashes).join(', ');
    warnings.push([
      `agent runtime: warning: in-tree .NET build output (${listed}${output.length > 3 ? ', …' : ''}) is shared with the host`,
      '  and ArtifactsPath is not set, so host and container builds overwrite each other, including',
      '  obj/project.assets.json and its package paths. Add the dotnet-stack Feature, or set ArtifactsPath',
      '  in "containerEnv" of .devcontainer/devcontainer.json.',
    ].join('\n'));
  }
  return warnings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const workspace = process.env.ADW_WORKSPACE || '/workspace';
    const warnings = findHostArtifacts({
      root: workspace,
      workspace,
      mounts: workspaceMounts(workspace),
      artifactsPath: process.env.ArtifactsPath ?? '',
    });
    for (const warning of warnings) console.warn(warning);
  } catch (error) {
    // Advisory check: a failure here must never keep the agents from starting.
    console.warn(`agent runtime: warning: could not inspect the project for host build artifacts (${error.message})`);
  }
}

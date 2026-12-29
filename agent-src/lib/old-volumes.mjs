// The volumes a project leaves behind when `upgrade` gives it fixed names, and the note on how to remove them. The old
// names hold only an id, so a name filter would also match the logins of every other project: the exact names come from
// the containers of this project, read before anything is recreated. Nothing is removed here.

import path from 'node:path';
import { spawnSync } from 'node:child_process';

// `${devcontainerId}` as the Dev Container CLI writes it: 52 base-32 digits. Not adw-dind-…: docker-in-docker still names
// its volume that way, so it is the one in use.
const OLD_VOLUME = /^adw-(workspace|state|dotnet)-[0-9a-v]{52}$/;

/**
 * The label the Dev Container CLI (./adw.sh, VS Code) gives the project's container and finds it again by: the
 * workspace folder, its drive letter lower-cased on Windows.
 */
export function localFolderLabel(root) {
  const folder = path.resolve(root);
  return `devcontainer.local_folder=${process.platform === 'win32' && folder[1] === ':' ? folder[0].toLowerCase() + folder.slice(1) : folder}`;
}

/** Runs docker (ADW_DOCKER replaces it; a .cmd needs a shell on Windows), at most 10 s: a stopped engine may hang. */
function runDocker(args) {
  const docker = process.env.ADW_DOCKER || 'docker';
  return spawnSync(docker, args, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32' && docker.endsWith('.cmd') });
}

/** The per-container volumes that the containers of the project at `root` mount, sorted; none when docker cannot tell. */
export function oldVolumeNames(root, { run = runDocker } = {}) {
  try {
    const listed = run(['ps', '-aq', '--filter', `label=${localFolderLabel(root)}`]);
    const ids = listed.status === 0 ? listed.stdout.split(/\s+/).filter(Boolean) : [];
    if (!ids.length) return [];
    const inspected = run(['inspect', '--type', 'container', ...ids]);
    if (inspected.status !== 0) return [];
    const names = JSON.parse(inspected.stdout).flatMap((c) => c.Mounts ?? []).filter((m) => m.Type === 'volume').map((m) => m.Name);
    return [...new Set(names)].filter((name) => OLD_VOLUME.test(name)).sort();
  } catch {
    return [];
  }
}

const DOCKER_IN_USE = 'Keep the adw-dind-… volumes: Docker in the container uses them.';

/** What to do with the old volumes: the command for `names`, or how to recognize them when there are none. */
export function cleanupNote(names) {
  return names.length
    ? 'After the next ./adw.sh the old volumes of this project are unused. They still hold container work you did not push, and the sessions and settings of your coding agents. '
      + `To delete all of that for good: docker volume rm ${names.join(' ')}. `
      + 'A JetBrains IDE had its own: docker volume ls --filter name=adw- shows them with 32 hex digits at the end. '
      + DOCKER_IN_USE
    : "This project's old volumes stay until you remove them. docker volume ls --filter name=adw- lists the volumes of all your projects; "
      + 'the old ones end in a long id instead of a project name. They hold unpushed container work and agent sessions and settings, so remove only those you recognize. '
      + DOCKER_IN_USE;
}

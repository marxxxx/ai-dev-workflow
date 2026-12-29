// What a self-test needs before it builds or starts anything. The core (adw e2e) checks the rest, models included.
import { execFileSync } from 'node:child_process';

const defaultExec = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// `loginProblem(harness)` says what is missing of the logins of `harness` and the judges, or null.
export function runPreflight({ config, harnesses, loginProblem, exec = defaultExec, platform = process.platform, root = config.root }) {
  if (platform === 'win32') {
    return { ok: false, problems: ['native Windows is not supported: run the E2E self-test inside WSL2 (see docs/adw-e2e/README.md)'], warnings: [] };
  }
  const problems = [];
  const warnings = [];
  const drive = root.match(/^\/mnt\/[a-z](\/|$)/i)?.[0];
  if (drive) warnings.push(`repo lives on a Windows drive (${drive.replace(/\/$/, '')}): clone it inside the WSL filesystem — file modes and CRLF line endings break the task`);
  const failure = (cmd, args) => { try { exec(cmd, args); return null; } catch (e) { return e.message.split('\n')[0]; } };
  const docker = failure('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (docker) problems.push(`docker not found or not running: ${docker}`);
  else if (failure('docker', ['image', 'inspect', '--format', '{{.Id}}', config.baseImage])) {
    problems.push(`base image ${config.baseImage} is missing: run node docker/build.mjs base`);
  }
  // A missing Claude login is the same problem for every harness.
  problems.push(...new Set(harnesses.map(loginProblem).filter(Boolean)));
  return { ok: problems.length === 0, problems, warnings };
}

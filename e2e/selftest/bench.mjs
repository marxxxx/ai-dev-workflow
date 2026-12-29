// The test bench of one task and harness: staged logins, the demo project and its images, and their removal on every way
// out. Whatever a command starts on it gets the staged environment, never the caller's.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { redactSecrets, removeOpenCodeDbCredentials, scrubSecretsInTree } from '../lib/secrets.mjs';
import { postVerify } from '../lib/postverify.mjs';
import { runE2e } from '../local/cli.mjs';
import { untilDone } from '../local/devcontainer.mjs';
import { ROOT_LABEL, ensureE2eImage, projectImageTag } from '../local/image.mjs';
import { stageLogins } from './logins.mjs';
import { buildProject } from './project.mjs';

// To the minute, as the result folders are named; they sort by time.
const timestamp = () => new Date().toISOString().replace(/:\d\d\.\d+Z$/, 'Z').replace(/:/g, '');

export const DEFAULT_DEPS = {
  exec: (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts }),
  runE2e, buildProject, ensureE2eImage, postVerify, now: timestamp,
  uid: process.getuid?.() ?? 1000, gid: process.getgid?.() ?? 1000,
  log: (s) => console.log(s), error: (s) => console.error(s),
};

// Ctrl-C and SIGTERM end the self-test, one turn of the event loop late: during a run the core's own handler first removes
// its containers and exits itself. What else has to go hangs on the process's 'exit'.
export function exitOnSignal() {
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => setImmediate(() => process.exit(130)));
}

// spawnSync blocks the event loop. After it, a pending signal needs one turn to be seen and one for exitOnSignal's exit; the
// first may already be past the point where signals are polled.
export async function settle() {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
}

// The `run` of a one-shot `docker run --name …`, whose client gets `env` and nothing of the caller's. A timeout kills only that
// client; the container would keep running.
export const dockerRunner = ({ exec, env }) => (cmd, args, opts) => {
  const r = exec(cmd, args, { ...opts, env });
  if (r.error) exec('docker', ['rm', '-f', args[args.indexOf('--name') + 1]]);
  return r;
};

// Removes the images built for the demo project `root`: its own, and every one labelled with its path (the layer with acpx,
// and what the devcontainer CLI derived from it). The path is new in every run, so an image that was already there under the
// layer's tag names another project and stays. Returns whether all are gone.
export function removeImages({ root, exec, warn }) {
  const ls = untilDone(() => exec('docker', ['image', 'ls', '--filter', `label=${ROOT_LABEL}=${root}`, '--format', '{{.Repository}}:{{.Tag}}']));
  const built = String(ls.stdout ?? '').split('\n').map((s) => s.trim()).filter((s) => s && !s.includes('<none>'));
  if (ls.error || ls.status !== 0) warn(`! the images of ${root} could not be listed: ${ls.error?.message ?? String(ls.stderr ?? '').trim()}`);
  const removed = [...built, projectImageTag(root)].map((ref) => {
    const rm = untilDone(() => exec('docker', ['image', 'rm', ref]));
    if (!rm.error && (rm.status === 0 || /no such image/i.test(String(rm.stderr ?? '')))) return true;
    warn(`! image ${ref} was not removed: ${rm.error?.message ?? (String(rm.stderr ?? '').trim() || rm.signal)}`);
    return false;
  });
  return !ls.error && ls.status === 0 && removed.every(Boolean);
}

/**
 * `open` stages the logins, builds the demo project below `jobsDir` and its image, and returns { root, ticketFile, layer,
 * env, home }; `secrets` are the values to redact from then on. `close` undoes it: `teardown` (the caller's containers), the
 * logins, secrets in the project's folder, which stays for tracing a failure, and the images. It also runs when the process
 * exits before; what is done is not repeated, an image that could not be removed is tried again at the exit.
 */
export function createBench({ config, task, harness, jobsDir, deps, teardown = () => {} }) {
  const { exec, error } = deps;
  const root = path.join(jobsDir, harness, task);
  let cleanup = null; let images = false;
  const attempt = (what, fn) => { try { return fn(); } catch (e) { error(`! ${what} failed: ${redact(e.message)}`); return undefined; } };
  const secrets = [];
  const redact = (text) => redactSecrets(text, secrets);

  const scrub = () => {
    attempt('opencode.db credential removal', () => removeOpenCodeDbCredentials(root));
    attempt('jobs secret scan', () => {
      const { redacted, skippedWithSecret } = scrubSecretsInTree(root, secrets);
      if (redacted.length) error(`! redacted secrets in:\n${redacted.join('\n')}`);
      if (skippedWithSecret.length) error(`! secrets in binary/db files left untouched (remove manually):\n${skippedWithSecret.join('\n')}`);
    });
  };
  const close = () => {
    attempt('container removal', teardown);
    if (cleanup) {
      attempt('removal of the staged logins', cleanup);
      cleanup = null;
      scrub();
    }
    if (images) images = !attempt('image removal', () => removeImages({ root, exec, warn: error }));
    if (!images) process.off('exit', close);
  };
  const open = async () => {
    process.on('exit', close);
    const staged = stageLogins({ config, harness, dir: path.join(jobsDir, harness) });
    ({ cleanup } = staged);
    secrets.push(...staged.values);
    const project = deps.buildProject({ config, task, harness, dir: root });
    await settle();
    images = true;
    const layer = deps.ensureE2eImage({ root, env: staged.env, exec, log: deps.log });
    await settle();
    return { ...project, layer, env: staged.env, home: staged.home };
  };
  return { open, close, redact, secrets };
}

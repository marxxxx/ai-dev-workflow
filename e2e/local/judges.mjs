// The judge side of one trial (or of a stored bundle, judged without a trial): the argv builders of its calls, its dev
// containers, and the E2E verifier and review on one PR head.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { dockerRunArgs } from '../lib/llm.mjs';
import { dockerExecArgs, trialIdLabel, upDevcontainer, writeInContainer } from './devcontainer.mjs';
import { authMounts } from './session.mjs';

// `projectOf(n)` names the n-th dev container. `layer` is ensureE2eImage's. `exec` runs the devcontainer CLI, `run` the
// docker client. `active` and `down` are the caller's: every container is in `active` until `down(project)` removed it.
export function createJudges({ projectOf, containerDir, layer, env, envNames, uid, gid, exec, run, creds, active, down, postVerify }) {
  const byCheckout = new Map(); const projects = [];

  // The dev container of `checkout`, started at first use, with the logins `harnesses` need. Logins go in by stdin, never as
  // mounts: `~/.codex` links into the container's fresh state volume, and `up --mount` has no readonly. Each is in `active`
  // before its `up`, so a failed or interrupted `up` is torn down too.
  const get = (checkout, harnesses) => {
    let c = byCheckout.get(checkout);
    if (!c) {
      const p = projectOf(projects.length + 1);
      const idLabel = trialIdLabel(p);
      const dir = path.join(containerDir, p);
      projects.push(p);
      active.set(p, { containerId: null, composeProject: p, idLabel, checkout, dir });
      const up = upDevcontainer({ dir, checkout, devcontainer: layer.devcontainer, tag: layer.tag, idLabel,
        composeProject: p, env, exec });
      active.get(p).containerId = up.containerId;
      c = { containerId: up.containerId, user: up.remoteUser, workspace: up.remoteWorkspaceFolder, logins: new Set() };
      byCheckout.set(checkout, c);
    }
    for (const f of creds.authFiles.filter((a) => harnesses.includes(a.harness) && !c.logins.has(a.to))) {
      writeInContainer({ exec: run, containerId: c.containerId, user: c.user, to: f.to, input: readFileSync(f.from) });
      c.logins.add(f.to);
    }
    return c;
  };

  // The argv builder of the judge-side calls, for the logins `harnesses` need. A read-only call (answerer, acceptance draft,
  // review, model probes) or one with extra mounts is a `docker run` of the layer image; the verifier, which runs the
  // project, execs into a dev container on its own checkout.
  const buildArgs = (harnesses) => {
    const runArgs = dockerRunArgs({ image: layer.tag, uid, gid, envNames, authMounts: authMounts(creds, harnesses) });
    return (a) => {
      const { checkout, readOnly = false, mounts = [], argv, env: callEnv = {} } = a;
      if (readOnly || mounts.length) return runArgs(a);
      const c = get(checkout, harnesses);
      return dockerExecArgs({ containerId: c.containerId, user: c.user, workspace: c.workspace, envNames })(argv, { interactive: true, env: callEnv });
    };
  };

  // Removes the containers of `which`, except the one of the checkout `keep`.
  const drop = (which, keep = null) => {
    for (const p of which) {
      const checkout = active.get(p)?.checkout;
      if (checkout === undefined || checkout === keep) continue;
      byCheckout.delete(checkout);
      down(p);
    }
  };
  const remove = (keep = null) => drop(projects, keep);

  // postVerify on `bundle`. The verifier's container goes right away: postVerify has removed its checkout already, and the
  // CLI's uid update gave the container's files to the host user.
  const judge = async ({ config, bundle, criteria, spec, summary, skipVerifier, onTranscript }) => {
    const started = projects.length;
    try {
      return await postVerify({ config, bundle, criteria, spec, summary, env, skipVerifier, mountPoints: layer.mountPoints,
        buildArgs: buildArgs([...(skipVerifier ? [] : [config.verifier.harness]), config.review.harness]), onTranscript });
    } finally {
      drop(projects.slice(started));
    }
  };

  return { buildArgs, get, judge, remove };
}

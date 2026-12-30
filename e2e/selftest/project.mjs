// The demo project of a self-test run: a task's seed files set up with `adw init`, like a customer's, and what
// `adw e2e` reads from it. Its image comes from this checkout: the local base image and the Features in features/src.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PROJECT_FILE } from '../../agent-src/lib/constants.mjs';
import { readJson } from '../../agent-src/lib/config.mjs';
import { skillWarnings } from '../../agent-src/lib/skills.mjs';
import { localizeFeatures } from '../../docker/devcontainer-fixture.mjs';
import { copyFeatures } from '../../features/run-tests.mjs';
import { COMMIT, ISOLATE, copyTracked } from '../lib/bundle.mjs';
import { SHARED, seedRepo, tasksRoot } from '../lib/tasks.mjs';
import { readDevcontainer } from '../local/devcontainer.mjs';
import { writeProjectE2e } from '../local/setup.mjs';
import { ticketDir } from '../local/store.mjs';

export const TICKET = 1;
// The simulated user and the judges run on Claude, whatever the harness under test.
export const JUDGE = 'claude-code';
const defaultExec = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

// Every role runs in the project's image, so the judges' harness is selected too.
export const selectedFor = (harness) => [...new Set([harness, JUDGE])];

// The `e2e` block of the demo project's .adw/project.json, from e2e/config.json.
export function e2eBlock({ config, task, harness }) {
  const { model, subagentModel } = config.harnesses[harness];
  const role = (settings) => ({ harness: JUDGE, ...settings });
  return {
    language: 'de',
    agent: { harness, model },
    answerer: role(config.answerer),
    verifier: role(config.verifier),
    review: role(config.review),
    testCommand: config.tasks[task].testCommand,
    env: subagentModel ? ['CLAUDE_CODE_SUBAGENT_MODEL'] : [],
    mcpServers: config.mcpServers,
    thresholds: config.thresholds,
    ccusage: config.ccusage,
  };
}

/**
 * Builds the project in `dir` (new or empty): one commit with what a customer has. Uncommitted on top, so the agent's
 * clone never holds it: the devcontainer.json that builds from this checkout, the stored answers and the acceptance criteria.
 * `ticketFile` is for `--ticket-file`. init's version lookups may fail (it keeps the release's pins); show-me may not.
 */
export function buildProject({ config, task, harness, dir, exec = defaultExec }) {
  const root = path.resolve(dir);
  const shared = path.join(tasksRoot(config), SHARED);
  const run = (cmd, args) => {
    const r = exec(cmd, args, { input: '' });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status}): ${String(r.stderr ?? '').trim().slice(-500)}`);
    return String(r.stderr ?? '').trim();
  };
  const git = (...args) => run('git', [...ISOLATE, ...args]);
  const adw = (...args) => run(process.execPath, [path.join(config.root, 'agent-src', 'generate.mjs'), ...args, '--root', root]);

  mkdirSync(root, { recursive: true });
  copyTracked({ root: config.root, from: seedRepo(config, task), to: root });
  const { reasoningEffort } = config.harnesses[harness];
  if (harness === 'codex' && reasoningEffort) {
    mkdirSync(path.join(root, '.codex'), { recursive: true });
    writeFileSync(path.join(root, '.codex', 'config.toml'), `model_reasoning_effort = "${reasoningEffort}"\n`);
  }

  git('init', '-q', '--template=', '-b', 'main', root);
  let warnings;
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-answers-'));
  try {
    const answers = path.join(tmp, 'answers.json');
    writeFileSync(answers, JSON.stringify({ name: task, repoSlug: `adw/${task}`, backend: 'file', prTarget: 'main', harnesses: selectedFor(harness),
      skills: { 'show-me': true }, container: { enabled: true, stack: config.tasks[task].stack } }));
    warnings = adw('init', '--answers', answers);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  adw('generate');
  // init only warns about a failed install; the trial would then fail show_me_read for a reason that is not the agent's.
  const [missing] = skillWarnings(root, readJson(path.join(root, PROJECT_FILE), PROJECT_FILE, true));
  if (missing) throw new Error(`demo project ${root}: ${missing}\n${warnings}`);

  writeProjectE2e(root, e2eBlock({ config, task, harness }));
  git('-C', root, 'add', '-A');
  git(...COMMIT, '-C', root, 'commit', '-q', '-m', `Initial ${task}`);

  localizeDevcontainer({ config, root });
  const store = ticketDir(root, TICKET);
  mkdirSync(store, { recursive: true });
  cpSync(path.join(shared, 'answers.json'), path.join(store, 'answers.json'));
  cpSync(path.join(shared, 'acceptance-criteria.md'), path.join(store, 'acceptance.md'));
  return { root, ticketFile: path.join(shared, 'ticket.md') };
}

// `adw e2e` builds the image from the working tree: this checkout's Features on config.baseImage. Without the `version`
// init may have looked up, each Feature installs its own pin.
function localizeDevcontainer({ config, root }) {
  const { config: committed, file, dir } = readDevcontainer(root);
  const local = localizeFeatures(committed, { baseImage: config.baseImage });
  for (const [id, options] of Object.entries(local.features)) if (id.startsWith('./')) delete options.version;
  copyFeatures(path.join(config.root, 'features', 'src'), dir);
  writeFileSync(file, `${JSON.stringify(local, null, 2)}\n`);
}

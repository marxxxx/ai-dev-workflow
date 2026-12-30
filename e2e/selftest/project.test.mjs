import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FAKE_DOCKER, FAKE_NPM, FAKE_NPX, FAKE_PYPI_URL } from '../../agent-src/test-helpers.mjs';
import { DEVCONTAINER_FILE, PROJECT_FILE } from '../../agent-src/lib/constants.mjs';
import { parseJsonc } from '../../agent-src/lib/jsonc.mjs';
import { setFeatureOption } from '../../agent-src/lib/pins.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadCriteria } from '../lib/criteria.mjs';
import { walk } from '../lib/fsutil.mjs';
import { seedRepo, SHARED, taskNames, tasksRoot } from '../lib/tasks.mjs';
import { loadLocalConfig } from '../local/config.mjs';
import { textsFor } from '../local/language.mjs';
import { createSandbox } from '../local/sandbox.mjs';
import { readAnswers, ticketDir } from '../local/store.mjs';
import { importTicket } from '../local/ticket-import.mjs';
import { harnessesInTree } from './checks.mjs';
import { buildProject, e2eBlock, selectedFor } from './project.mjs';

const config = loadConfig();
const shared = (file) => path.join(tasksRoot(config), SHARED, file);

function withTmp(fn) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'adw-selftest-'));
  try { return fn(tmp); } finally { rmSync(tmp, { recursive: true, force: true }); }
}
const git = (root, ...args) => {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

// The real git and generate.mjs without a network: init's npx, docker, npm and PyPI calls hit the fakes.
const offline = (env = {}) => (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts,
  env: { ...process.env, ADW_NPX: FAKE_NPX, ADW_DOCKER: FAKE_DOCKER, ADW_NPM: FAKE_NPM, ADW_PYPI_URL: FAKE_PYPI_URL, ...env } });
// Like an init that found a newer Codex release: it pins it as the Feature's `version` option.
const withNewerCodex = (exec) => (cmd, args, opts) => {
  const r = exec(cmd, args, opts);
  if (args.includes('init') && args.includes('--answers')) {
    const file = path.join(args[args.indexOf('--root') + 1], DEVCONTAINER_FILE);
    const text = readFileSync(file, 'utf8');
    writeFileSync(file, setFeatureOption(text, /"(ghcr\.io\/[^"]*\/codex:[^"]+)"/.exec(text)[1], 'version', '0.999.0'));
  }
  return r;
};

test('selectedFor adds the judges\' harness once', () => {
  assert.deepEqual(selectedFor('codex'), ['codex', 'claude-code']);
  assert.deepEqual(selectedFor('claude-code'), ['claude-code']);
});

test('e2eBlock is accepted by loadLocalConfig for every harness and task', () => withTmp((root) => {
  mkdirSync(path.join(root, '.adw'));
  for (const harness of Object.keys(config.harnesses)) {
    for (const task of taskNames(config)) {
      writeFileSync(path.join(root, PROJECT_FILE), JSON.stringify({ harnesses: selectedFor(harness), e2e: e2eBlock({ config, task, harness }) }));
      const local = loadLocalConfig(root, { harness });
      assert.deepEqual(local.agent, { harness, model: config.harnesses[harness].model });
      for (const role of ['answerer', 'verifier', 'review']) {
        assert.equal(local[role].harness, 'claude-code', role);
        for (const [key, value] of Object.entries(config[role])) assert.deepEqual(local[role][key], value, `${role}.${key}`);
      }
      assert.equal(local.testCommand, config.tasks[task].testCommand);
      assert.equal(local.language, 'de');
      assert.deepEqual(local.env, harness === 'claude-code' ? ['CLAUDE_CODE_SUBAGENT_MODEL'] : []);
    }
  }
}));

test('the shared answers are valid: unique ids, one Spec approval, the five defaults first', () => {
  const answers = JSON.parse(readFileSync(shared('answers.json'), 'utf8'));
  assert.deepEqual(answers.map((a) => a.id), answers.map((_, i) => `A${i + 1}`));
  assert.deepEqual(answers.slice(0, 5), textsFor('de').defaultAnswers);
  assert.ok(answers.slice(5).every((a) => a.source === 'briefing' && a.question && a.answer));
  assert.equal(answers.filter((a) => a.question.startsWith('Spec approval')).length, 1);
});

test('buildProject commits what a customer has; answers, criteria and local Features stay out of the commit', () => withTmp((tmp) => {
  const dir = path.join(tmp, 'codex', 'demo-todo');
  const { root, ticketFile } = buildProject({ config, task: 'demo-todo', harness: 'codex', dir, exec: withNewerCodex(offline()) });
  assert.equal(root, dir);
  assert.equal(git(root, 'rev-list', '--all', '--count').trim(), '1');
  const tracked = git(root, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').filter(Boolean);
  assert.equal(tracked.some((f) => f.startsWith('.adw/e2e/')), false);
  assert.deepEqual(harnessesInTree(tracked).sort(), ['claude-code', 'codex']);
  for (const f of ['adw.sh', '.adw/launch.mjs', '.claude/skills/show-me/SKILL.md', '.agents/skills/show-me/SKILL.md']) assert.ok(tracked.includes(f), f);
  assert.equal(git(root, 'show', 'HEAD:.codex/config.toml'), 'model_reasoning_effort = "high"\n');
  const seed = git(config.root, 'ls-files', '--', seedRepo(config, 'demo-todo')).split('\n').filter(Boolean)
    .map((f) => path.relative(seedRepo(config, 'demo-todo'), path.join(config.root, f)).split(path.sep).join('/'));
  assert.deepEqual(seed.filter((f) => !tracked.includes(f)), []);

  const committedDevcontainer = git(root, 'show', `HEAD:${DEVCONTAINER_FILE}`);
  assert.match(committedDevcontainer, /ghcr\.io\/marxxxx\/ai-dev-workflow\/codex:/);
  assert.match(committedDevcontainer, /"version": "0\.999\.0"/);
  assert.equal(tracked.some((f) => f.startsWith('.devcontainer/codex/')), false);
  const worktreeDevcontainer = parseJsonc(readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), DEVCONTAINER_FILE);
  assert.equal(worktreeDevcontainer.image, config.baseImage);
  assert.ok(Object.keys(worktreeDevcontainer.features).includes('./codex'));
  assert.ok(Object.keys(worktreeDevcontainer.features).includes('./node-stack'));
  assert.equal(worktreeDevcontainer.features['./codex'].version, undefined);
  for (const id of Object.keys(worktreeDevcontainer.features)) {
    assert.ok(existsSync(path.join(root, '.devcontainer', id, 'devcontainer-feature.json')), id);
  }

  // As runE2e reads it.
  const project = JSON.parse(readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
  assert.deepEqual(JSON.parse(git(root, 'show', `HEAD:${PROJECT_FILE}`)), project);
  assert.equal(loadLocalConfig(root, { harness: 'codex' }).verifier.model, config.verifier.model);
  assert.equal(readAnswers(ticketDir(root, 1)).length, JSON.parse(readFileSync(shared('answers.json'), 'utf8')).length);
  assert.ok(loadCriteria(path.join(ticketDir(root, 1), 'acceptance.md')).length);
  const ticketText = importTicket({ root, ticket: 1, project, ticketFile: readFileSync(ticketFile, 'utf8') });
  assert.equal(ticketText.title, 'Fälligkeitsdatum für Todos');

  // The checkout the agent gets: none of the simulated user's or the judges' texts, in the tree or the history.
  const { work } = createSandbox({ root, baseCommit: git(root, 'rev-parse', 'HEAD').trim(), ticket: 1, ticketText, trialDir: path.join(tmp, 'trial'), agentHarness: 'codex' });
  assert.equal(existsSync(path.join(work, '.adw', 'e2e')), false);
  const secret = { 'nur überfällige': 'acceptance-criteria.md', 'Freigegeben, wenn': 'answers.json', 'What you actually want': 'briefing.md', 'You are Petra': 'persona.md' };
  const texts = walk(work).filter((f) => !f.includes(`${path.sep}.git${path.sep}`)).map((f) => readFileSync(f, 'utf8'));
  const history = git(work, 'log', '--all', '-p', '--format=');
  for (const [s, source] of Object.entries(secret)) {
    assert.ok(readFileSync(shared(source), 'utf8').includes(s), `${source} no longer says "${s}": look for a text it has`);
    assert.equal([...texts, history].some((t) => t.includes(s)), false, s);
  }
}));

test('buildProject stops when show-me could not be installed: the trial would fail for a reason that is not the agent\'s', () => withTmp((tmp) => {
  assert.throws(() => buildProject({ config, task: 'demo-todo', harness: 'codex', dir: path.join(tmp, 'p'), exec: offline({ FAKE_NPX_FAIL: '1' }) }),
    /show-me is not installed[\s\S]*fake npx failure/);
}));

// Onboarding: prompters (readline / scripted), the single reusable interview, the scaffold
// fallback, and cmdInit — which resolves a prompter and writes .adw/project.json.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { SRC_DIR, PROJECT_FILE, ADW_DIR, CERTS_DIR, DEVCONTAINER_FILE, HOST_REMOTE, argValue } from './constants.mjs';
import { detectRepoSlug } from './identity.mjs';
import { readJson, buildProjectConfig } from './config.mjs';
import { STACKS, DIND_WARNING, detectStack, loadFeaturesConfig, writeContainerFiles, nextSteps } from './container.mjs';
import { isUsableCaDir } from '../container/launch.mjs';
import { assertCurrentLayout } from './layout.mjs';
import { HARNESS_IDS, DEFAULT_HARNESSES, selectedHarnesses, syncHarnessFeatures, validateHarnesses } from './harnesses.mjs';
import { loadSkillPins, installSkills, reportSkills } from './skills.mjs';
import { majorHint, refresh } from './refresh.mjs';

/**
 * The next-step guidance printed after onboarding: create AGENTS.md with the coding agent's native
 * `/init`. Shared by both entry points.
 */
const AGENTS_MD_GUIDANCE =
  'Create AGENTS.md with your coding agent\'s native `/init` command. The adw skill reads it first, so\n' +
  'keep build/test commands and project conventions there. For end-to-end checks, add an\n' +
  '"End-to-end testing" section describing how to start the app:\n' +
  'https://github.com/marxxxx/ai-dev-workflow/blob/main/docs/workflow.md#end-to-end-testing';

/**
 * The tooling the agents expect, printed after onboarding. Deliberately names and links each
 * project without explaining how to install it: install steps differ per harness, go stale, and
 * are already documented upstream. Installing these is the user's job.
 */
const DEPENDENCIES =
  'Tooling — install for whichever coding agent you use. These are not installed for you.\n' +
  '\n' +
  'Required:\n' +
  '  superpowers  Skill library: the brainstorm -> plan -> implement workflow the adw skill runs\n' +
  '               https://github.com/obra/superpowers\n' +
  '\n' +
  'Recommended:\n' +
  '  serena       MCP server: semantic, symbol-level code navigation and editing\n' +
  '               https://github.com/oraios/serena\n' +
  '\n' +
  '  playwright   MCP server: drives a real browser for the adw skill\'s optional end-to-end check\n' +
  '               https://github.com/microsoft/playwright-mcp\n' +
  '\n' +
  '  context7     MCP server: up-to-date library and framework documentation\n' +
  '               https://github.com/upstash/context7\n' +
  '\n' +
  '  ccusage      CLI: token/cost reporting used for the adw skill\'s cost summary\n' +
  '               https://ccusage.com\n' +
  '\n' +
  '  show-me      Skill: compact views of a spec or plan for the adw skill\'s reviews; `init` and\n' +
  '               `upgrade` install it into the project unless you opt out\n' +
  '               https://github.com/humanlayer/skills';

/** Template-copy scaffold — the non-interactive fallback. Never overwrites. */
export function cmdScaffold(projectRoot) {
  const template = path.join(SRC_DIR, 'config', 'ai-project.template.json');
  if (!fs.existsSync(template)) throw new Error(`scaffold template missing at ${template}`);
  const dest = path.join(projectRoot, PROJECT_FILE);
  if (fs.existsSync(dest)) {
    console.log(`.adw/project.json already exists at ${dest} — left untouched.`);
    return 0;
  }
  fs.mkdirSync(path.join(projectRoot, ADW_DIR), { recursive: true });
  fs.copyFileSync(template, dest);
  console.log(`Created ${dest}.\nEdit project identity + ticketing.backend, then run \`adw generate\`.`);
  console.log(`\n${DEPENDENCIES}`);
  console.log(`\n${AGENTS_MD_GUIDANCE}`);
  return 0;
}

/**
 * A prompter answers the onboarding questions. Two implementations share one interface:
 *   ask(label, key, def)         → resolved answer (def when blank)
 *   askRequired(label, key, def) → like ask but never returns empty
 *   askChoice(label, key, opts, def) → constrained to `opts`
 *   askSecret(label, key)        → an answer read without echo, trimmed ('' when absent)
 *   suspend() / resume()         → free the terminal for a child process and take it back
 *   close()                      → release any resources
 *   scripted                     → true for the --answers prompter (absent answers mean "no" to opt-ins)
 * `key` is a stable identifier per question (readline ignores it; scripted looks answers up by it).
 */
export function createReadlinePrompter({ input = process.stdin, output = process.stdout, terminal } = {}) {
  const rl = readline.createInterface({ input, output, ...(terminal === undefined ? {} : { terminal }) });
  // Ctrl-C at a question rejects it (`interrupted`, like e2e's InterruptError) instead of closing rl and leaving the
  // question pending forever; a Ctrl-C between questions rejects the next one.
  const interrupt = () => Object.assign(new Error('interrupted (SIGINT)'), { interrupted: true, signal: 'SIGINT' });
  let pending = null;
  let interrupted = false;
  rl.on('SIGINT', () => { if (pending) pending(interrupt()); else interrupted = true; });
  const question = (text, onAnswer, onSettle = () => {}) => new Promise((res, rej) => {
    if (interrupted) { interrupted = false; onSettle(); rej(interrupt()); return; }
    // The abort drops rl's question callback, so a later question is not answered into this one.
    const ac = new AbortController();
    pending = (err) => { pending = null; ac.abort(); onSettle(); rej(err); };
    rl.question(text, { signal: ac.signal }, (a) => { pending = null; onSettle(); res(onAnswer(a)); });
  });
  const ask = (q, _key, def) => question(`${q}${def ? ` [${def}]` : ''}: `, (a) => a.trim() || def || '');
  const askRequired = async (q, key, def) => {
    for (;;) { const v = await ask(q, key, def); if (v) return v; console.log('  (required)'); }
  };
  const askChoice = async (q, key, choices, def) => {
    for (;;) {
      const v = await ask(`${q} (${choices.join('/')})`, key, def);
      if (choices.includes(v)) return v;
      console.log(`  (choose one of: ${choices.join(', ')})`);
    }
  };
  // The prompt is printed, then rl's echo is switched off until the line is read.
  const askSecret = (q) => {
    output.write(`${q}: `);
    const write = rl._writeToOutput;
    rl._writeToOutput = () => {};
    return question('', (a) => a.trim(), () => { rl._writeToOutput = write; output.write('\n'); });
  };
  // Hands the terminal to a child process (raw mode off, so Ctrl-C is a real SIGINT; readline paused) and takes it back.
  const suspend = () => { rl.pause(); input.setRawMode?.(false); };
  const resume = () => { input.setRawMode?.(true); rl.resume(); };
  return { ask, askRequired, askChoice, askSecret, suspend, resume, close: () => rl.close(), scripted: false };
}

/**
 * Non-interactive prompter backed by a `values` object. Dotted keys (e.g. `file.dir`) are
 * resolved by nested-path lookup so the answers file mirrors the natural interview shape.
 * Missing/blank values fall back to `def`; required/choice questions throw on an unusable value.
 */
export function createScriptedPrompter(values) {
  const lookup = (key) => {
    let cur = values;
    for (const part of key.split('.')) {
      if (cur == null || typeof cur !== 'object') return undefined;
      cur = cur[part];
    }
    return cur;
  };
  const resolve = (key, def) => {
    const v = lookup(key);
    if (v == null || v === '') return def || '';
    return String(v).trim();
  };
  const ask = async (_q, key, def) => resolve(key, def);
  const askRequired = async (_q, key, def) => {
    const v = resolve(key, def);
    if (!v) throw new Error(`init: required answer "${key}" is missing`);
    return v;
  };
  const askChoice = async (_q, key, choices, def) => {
    const v = resolve(key, def);
    if (!choices.includes(v)) {
      throw new Error(`init: answer "${key}" must be one of ${choices.join(', ')} (got "${v}")`);
    }
    return v;
  };
  const askSecret = async (_q, key) => resolve(key, '');
  return { ask, askRequired, askChoice, askSecret, suspend() {}, resume() {}, close: () => {}, scripted: true };
}

/**
 * The single ordered onboarding interview. Drives the given prompter and returns the flat
 * answers object consumed by buildProjectConfig. Backend selection gates the file/azure asks.
 */
export async function runInterview(prompter, { detectRepoSlug, projectRoot }) {
  const name = await prompter.askRequired('Project name', 'name');
  const repoSlug = await prompter.ask('Repository slug (owner/repo)', 'repoSlug', detectRepoSlug(projectRoot));
  const backend = await prompter.askChoice('Ticketing backend', 'backend', ['file', 'github', 'gitea', 'azure-devops'], 'file');

  const answers = { name, repoSlug, backend };
  if (backend === 'file') {
    answers.file = {
      dir: await prompter.ask('Tickets dir', 'file.dir', '.tickets/issues'),
      metadataFile: await prompter.ask('Metadata file', 'file.metadataFile', '.tickets/metadata.json'),
    };
  } else if (backend === 'gitea') {
    answers.gitea = {
      login: await prompter.askRequired('Gitea login profile (from `tea login add`)', 'gitea.login'),
    };
  } else if (backend === 'azure-devops') {
    answers.azure = {
      organization: await prompter.askRequired('Azure DevOps organization', 'azure.organization'),
      project: await prompter.askRequired('Azure DevOps project', 'azure.project'),
      processTemplate: await prompter.askChoice('Process template', 'azure.processTemplate', ['basic', 'scrum'], 'basic'),
    };
  }
  answers.prTarget = await prompter.ask('PR target branch', 'prTarget', 'main');
  answers.harnesses = await askHarnesses(prompter, DEFAULT_HARNESSES);
  return answers;
}

/**
 * The dev-container questions. Interactive runs default to yes; an answers file without
 * `container.enabled` means no, so existing automation keeps getting only .adw/project.json.
 */
export async function askContainer(prompter, projectRoot) {
  const enabled = await prompter.ask('Set up the dev container? (Y/n)', 'container.enabled', prompter.scripted ? 'n' : 'y');
  if (!yes(enabled)) return { enabled: false };
  const stack = await prompter.askChoice('Container stack', 'container.stack', STACKS, detectStack(projectRoot));

  // Settings for the git-ignored .adw/.env; both opt-ins default to no.
  const env = {};
  const dind = yes(await prompter.ask('Give the agent a Docker daemon (docker-in-docker Feature)? (y/N)', 'container.dind', 'n'));
  if (dind) console.log(DIND_WARNING);
  const certs = yes(await prompter.ask('Trust company root certificates (TLS-inspecting proxy)? (y/N)', 'container.certs', 'n'));
  if (certs) {
    env.AGENT_CA_DIR = await prompter.ask('Absolute directory holding the certificates (blank: set it later)', 'container.caDir', '');
  }
  return { enabled: true, stack, dind, certs, env };
}

/** `claude-code,codex` (or a list) -> ['claude-code', 'codex']; the legacy `claude` means `claude-code`; anything else throws. */
export function parseHarnesses(answer) {
  const items = (Array.isArray(answer) ? answer : String(answer).split(','))
    .map((h) => String(h).trim()).filter(Boolean)
    .map((h) => (h === 'claude' ? 'claude-code' : h));
  const ids = [...new Set(items)];
  try {
    return validateHarnesses(ids);
  } catch {
    throw new Error(`init: answer "harnesses" must be a comma list of ${HARNESS_IDS.join(', ')} (got ${JSON.stringify(Array.isArray(answer) ? answer.join(',') : String(answer))})`);
  }
}

/**
 * Which harnesses the project runs. The scripted prompter also reads the former `container.harnesses`
 * answer when `harnesses` is absent.
 */
export async function askHarnesses(prompter, def) {
  const question = `Harnesses (${HARNESS_IDS.join(',')})`;
  if (!prompter.scripted) return parseHarnesses(await prompter.ask(question, 'harnesses', def.join(',')));
  const answer = (await prompter.ask(question, 'harnesses', '')) || (await prompter.ask(question, 'container.harnesses', def.join(',')));
  return parseHarnesses(answer);
}

/**
 * One question per pinned third-party skill (config/skills.json). Interactive runs default to
 * yes; an answers file without `skills.<name>` means no.
 */
export async function askSkills(prompter, pins = loadSkillPins()) {
  const choices = {};
  for (const [name, { purpose, repository }] of Object.entries(pins.skills)) {
    const answer = await prompter.ask(`Install the ${name} skill (${purpose}, from ${repository})? (Y/n)`, `skills.${name}`, prompter.scripted ? 'n' : 'y');
    choices[name] = yes(answer);
  }
  return choices;
}

const yes = (answer) => /^(y|yes|true)$/i.test(answer);

/** The ai-dev-workflow version, for the `npx @strobl_dev/adw@<version>` line of the next steps. */
function packageVersion() {
  return readJson(path.join(SRC_DIR, '..', 'package.json'), 'package.json', true).version;
}

/** Move the freshly written devcontainer.json to the newest allowed versions. Only ever a warning: init still succeeds. */
async function refreshNewContainer(projectRoot, runRefresh) {
  const warn = (reason) => console.warn(`Warning: ${reason} — the release's pins stay; ./adw.sh rebuild retries.`);
  try {
    const { changes, problems, majors } = await runRefresh(projectRoot);
    for (const line of changes) console.log(`Moved ${line}`);
    for (const line of majors) console.log(majorHint(line));
    for (const line of problems) warn(line);
  } catch (err) {
    warn(`could not look up the newest versions (${err.message})`);
  }
}

/**
 * Bring the harness Features of an existing devcontainer.json in line with `harnesses` and print each change.
 * Returns the files it edited.
 */
function syncContainerHarnesses(projectRoot, harnesses) {
  const { added, removed } = syncHarnessFeatures(projectRoot, harnesses, loadFeaturesConfig());
  for (const f of added) console.log(`Added the ${f} Feature to ${DEVCONTAINER_FILE}.`);
  for (const f of removed) console.log(`Removed the ${f} Feature from ${DEVCONTAINER_FILE}.`);
  if (!added.length && !removed.length) return [];
  console.log('./adw.sh recreates the container with the changed Features on its next start.');
  return [DEVCONTAINER_FILE];
}

/** Write the container files for `config` and print what happened plus the next steps. Files in `edited` are not reported as untouched. */
export async function setUpContainer(projectRoot, { stack, dind, certs, env }, config, { runRefresh = refresh, edited = [] } = {}) {
  const backend = config.ticketing?.backend || 'file';
  const { written, skipped, kept, synced, remote } = writeContainerFiles(projectRoot, {
    name: config.project?.name || path.basename(projectRoot),
    stack,
    harnesses: selectedHarnesses(config),
    backend,
    giteaLogin: config.ticketing?.gitea?.login || '',
    dind,
    certs,
    env,
  });
  for (const f of written) console.log(`Wrote ${f}`);
  for (const f of skipped.filter((p) => !edited.includes(p))) console.log(`${f} exists — left untouched.`);
  if (written.includes(DEVCONTAINER_FILE)) await refreshNewContainer(projectRoot, runRefresh);
  if (remote === 'added') console.log(`Added the git remote ${HOST_REMOTE}: the work the container pushes arrives with git fetch ${HOST_REMOTE}.`);
  if (!fs.existsSync(path.join(projectRoot, '.git'))) {
    console.log('\nWarning: this folder is not a git repository. The Dev Container mounts its .git: run git init and commit before ./adw.sh.');
  }
  if (synced) console.log(`Certificates in ${CERTS_DIR}/: ${synced.copied.length} copied, ${synced.removed.length} removed.`);
  for (const k of kept) console.log(`${k} is already set in .adw/.env — left untouched.`);
  if (env.AGENT_CA_DIR === '' && !kept.includes('AGENT_CA_DIR')) {
    console.log(
      '\nAGENT_CA_DIR is empty in .adw/.env, so no company certificates are copied into the build yet.\n' +
      'Set it to the absolute directory holding them (*.crt, *.pem, *.cer, *.cert), e.g.\n' +
      'AGENT_CA_DIR=/etc/company-certs, then run ./adw.sh rebuild. See .adw/README.md, section 4.');
  } else if (env.AGENT_CA_DIR && !kept.includes('AGENT_CA_DIR') &&
             !isUsableCaDir(env.AGENT_CA_DIR)) {
    console.log(`\nWarning: AGENT_CA_DIR=${env.AGENT_CA_DIR} is not an existing absolute directory, so the certificates are not copied and the build lacks them. Fix it in .adw/.env (see .adw/README.md, section 4).`);
  }
  console.log(`\n${nextSteps({ backend, version: packageVersion(), harnesses: selectedHarnesses(config) })}`);
}

/**
 * Onboarding. Prompter resolution order:
 *   1. injected `prompter` (tests) — run the interview with it.
 *   2. `--answers <file>` on argv — scripted prompter fed by that JSON (no TTY needed).
 *   3. interactive TTY — readline prompter.
 *   4. otherwise (no TTY, no answers) — cmdScaffold fallback.
 * The `--answers` path is a scripted prompter, so interactive and non-interactive init share
 * exactly one interview code path.
 */
export async function cmdInit(projectRoot, { prompter, runSkill, runRefresh } = {}) {
  assertCurrentLayout(projectRoot);
  const dest = path.join(projectRoot, PROJECT_FILE);
  let active = prompter;
  if (!active) {
    const answersPath = argValue(process.argv, '--answers');
    if (answersPath) {
      active = createScriptedPrompter(readJson(path.resolve(answersPath), '--answers file', true));
    } else if (!process.stdin.isTTY) {
      console.log('Non-interactive stdin — scaffolding .adw/project.json from template instead.');
      return cmdScaffold(projectRoot);
    } else {
      active = createReadlinePrompter();
    }
  }

  try {
    if (fs.existsSync(dest)) {
      const ow = await active.ask('.adw/project.json exists — overwrite? (y/N)', 'overwrite', 'N');
      if (!/^y(es)?$/i.test(ow)) {
        const existing = readExistingConfig(dest);
        const before = selectedHarnesses(existing);
        const harnesses = await askHarnesses(active, before);
        if (saveHarnesses(dest, existing, harnesses)) {
          console.log(`Saved "harnesses": [${harnesses.map((id) => `"${id}"`).join(', ')}] in .adw/project.json; run \`adw generate\` to write the selected harnesses' files (it deletes the generated files of harnesses no longer selected).`);
          if (existing.skills?.['show-me'] !== false && harnesses.some((id) => !before.includes(id))) {
            console.log('`adw upgrade` installs show-me for a newly selected harness.');
          }
        } else {
          console.log('.adw/project.json kept as it is; only the harness selection was asked again.');
        }
        const edited = syncContainerHarnesses(projectRoot, harnesses);
        const container = await askContainer(active, projectRoot);
        if (container.enabled) await setUpContainer(projectRoot, container, { ...existing, harnesses }, { runRefresh, edited });
        return 0;
      }
    }

    const answers = await runInterview(active, { detectRepoSlug, projectRoot });
    const config = { ...buildProjectConfig(answers), skills: await askSkills(active) };
    const container = await askContainer(active, projectRoot);
    if (container.enabled) config.container = { updates: 'latest' };
    fs.mkdirSync(path.join(projectRoot, ADW_DIR), { recursive: true });
    fs.writeFileSync(dest, JSON.stringify(config, null, 2) + '\n');

    console.log(`\nCreated ${dest}`);
    const edited = syncContainerHarnesses(projectRoot, selectedHarnesses(config));
    const wanted = Object.keys(config.skills).filter((name) => config.skills[name]);
    reportSkills(installSkills(projectRoot, wanted, { harnesses: selectedHarnesses(config), ...(runSkill ? { run: runSkill } : {}) }));
    if (container.enabled) {
      await setUpContainer(projectRoot, container, config, { runRefresh, edited });
      return 0;
    }

    console.log(`\n${DEPENDENCIES}`);
    console.log(`\n${AGENTS_MD_GUIDANCE}`);
    console.log('Next: run `adw generate`, then commit .adw/project.json and the generated dirs.');
    return 0;
  } finally {
    active.close();
  }
}

/**
 * Write only `harnesses` back into the existing project file, keeping its other keys and their order.
 * Nothing is written when the selection is what the file already means (a missing key is all three). Returns whether it wrote.
 */
function saveHarnesses(file, existing, harnesses) {
  if (JSON.stringify(harnesses) === JSON.stringify(selectedHarnesses(existing))) return false;
  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    obj = null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    console.warn(`Warning: ${file} is not readable JSON — "harnesses" was not saved; fix the file and add it.`);
    return false;
  }
  obj.harnesses = harnesses;
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  return true;
}

/** An existing .adw/project.json, read leniently: anything unreadable counts as empty. */
function readExistingConfig(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

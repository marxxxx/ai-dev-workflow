// In-process onboarding tests: drive cmdInit with a scripted prompter (no TTY, no subprocess)
// and assert the written config matches buildProjectConfig of the same answers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PROJECT_FILE } from './constants.mjs';
import { PassThrough } from 'node:stream';
import { cmdInit, createScriptedPrompter, buildProjectConfig } from '../generate.mjs';
import { createReadlinePrompter, parseHarnesses } from './onboard.mjs';
import { refresh } from './refresh.mjs';
import { loadFeaturesConfig } from './container.mjs';
import { makeTmpRoot, FAKE_NPM, FAKE_PYPI_URL } from '../test-helpers.mjs';

// In-process init runs the real refresh unless a test injects one: every lookup tool fails, none reaches the network.
process.env.ADW_NPX = process.env.ADW_DOCKER = process.env.ADW_NPM = FAKE_NPM;
process.env.ADW_PYPI_URL = FAKE_PYPI_URL;

/** Collect console.log output until restore(). */
function captureLog() {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  return { text: () => lines.join('\n'), restore: () => { console.log = orig; } };
}

const FILE_ANSWERS = {
  name: 'File Demo',
  repoSlug: 'me/file-demo', backend: 'file',
  file: { dir: '.tickets/issues', metadataFile: '.tickets/metadata.json' },
  prTarget: 'main',
};

const GITHUB_ANSWERS = {
  name: 'GH Demo',
  repoSlug: 'me/gh-demo', backend: 'github',
  prTarget: 'main',
};

const AZURE_ANSWERS = {
  name: 'ADO Demo',
  repoSlug: 'ado-demo', backend: 'azure-devops',
  azure: { organization: 'acme', project: 'widgets', processTemplate: 'scrum' },
  prTarget: 'main',
};

const GITEA_ANSWERS = {
  name: 'Gitea Demo',
  repoSlug: 'me/gitea-demo', backend: 'gitea',
  gitea: { login: 'myserver' },
  prTarget: 'main',
};

for (const answers of [FILE_ANSWERS, GITHUB_ANSWERS, AZURE_ANSWERS, GITEA_ANSWERS]) {
  test(`cmdInit (${answers.backend}) writes buildProjectConfig(answers) and nothing else`, async () => {
    const { root, cleanup } = makeTmpRoot();
    try {
      const code = await cmdInit(root, { prompter: createScriptedPrompter(answers) });
      assert.equal(code, 0);

      const written = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
      // An answers file without skills.show-me declines it, like container.enabled.
      assert.deepEqual(written, { ...buildProjectConfig({ ...answers, harnesses: ['claude-code', 'codex', 'opencode'] }), skills: { 'show-me': false } });

      assert.deepEqual(fs.readdirSync(root), ['.adw'], 'init wrote files beyond .adw/');
      assert.deepEqual(fs.readdirSync(path.join(root, '.adw')), ['project.json'], 'init wrote files beyond .adw/project.json');
    } finally {
      cleanup();
    }
  });
}

test('cmdInit writes no e2e block, no scripts, and no AGENTS.md, and never spawns', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    let spawned = false;
    const spawn = () => { spawned = true; return { status: 0 }; };
    const code = await cmdInit(root, { prompter: createScriptedPrompter(FILE_ANSWERS), spawn });
    assert.equal(code, 0);
    assert.equal(spawned, false, 'onboarding no longer hands off to a coding agent');

    const written = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.ok(!('e2e' in written), 'no e2e block is written');

    assert.equal(fs.existsSync(path.join(root, 'scripts', 'e2e-up')), false, 'no e2e-up scaffolded');
    assert.equal(fs.existsSync(path.join(root, 'scripts', 'e2e-down')), false, 'no e2e-down scaffolded');
    assert.equal(fs.existsSync(path.join(root, 'AGENTS.md')), false, 'AGENTS.md is user-owned via native /init');
  } finally {
    cleanup();
  }
});

test('cmdInit leaves an existing .adw/project.json untouched when overwrite is declined', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, '{"keep":true}');
    // No `overwrite` key → scripted prompter falls back to the 'N' default → declined.
    const code = await cmdInit(root, { prompter: createScriptedPrompter(FILE_ANSWERS) });
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(dest, 'utf8')), { keep: true });
  } finally {
    cleanup();
  }
});

test('cmdInit overwrites an existing .adw/project.json when overwrite is accepted', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, '{"keep":true}');
    const code = await cmdInit(root, { prompter: createScriptedPrompter({ ...FILE_ANSWERS, overwrite: 'y' }) });
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(dest, 'utf8')), { ...buildProjectConfig({ ...FILE_ANSWERS, harnesses: ['claude-code', 'codex', 'opencode'] }), skills: { 'show-me': false } });
  } finally {
    cleanup();
  }
});

test('cmdInit asks only for name and repository slug as identity; the PR target defaults to main', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { name: 'Min', repoSlug: 'me/min', backend: 'github' };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    const written = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.deepEqual(written.project, { name: 'Min' });
    assert.deepEqual(written.repository, { slug: 'me/min' });
    assert.deepEqual(written.git, { prTarget: 'main' });
  } finally {
    cleanup();
  }
});

test('cmdInit with container.enabled y writes the container files for the chosen stack', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'dotnet' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')), { ...buildProjectConfig({ ...GITHUB_ANSWERS, harnesses: ['claude-code', 'codex', 'opencode'] }), skills: { 'show-me': false }, container: { updates: 'latest' } },
      'only the update mode is stored in .adw/project.json, not the container answers');
    assert.ok(fs.readFileSync(path.join(root, '.devcontainer/devcontainer.json'), 'utf8').includes('/dotnet-stack:'));
    assert.ok(fs.readFileSync(path.join(root, '.adw/README.md'), 'utf8').includes('gh auth setup-git'));
    for (const f of ['.devcontainer/devcontainer.json', '.gitignore', '.gitattributes']) {
      assert.ok(fs.existsSync(path.join(root, f)), f);
    }
  } finally {
    cleanup();
  }
});

test('cmdInit container without dind or certs answers writes no .adw/.env', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.ok(!fs.existsSync(path.join(root, '.adw/.env')));
  } finally {
    cleanup();
  }
});

const readDevcontainer = (root) => fs.readFileSync(path.join(root, '.devcontainer/devcontainer.json'), 'utf8');
const harnessFeatures = (text) => ['claude-code', 'codex', 'opencode'].filter((id) => text.includes(`/${id}:`));

test('cmdInit with container.dind y adds the docker-in-docker Feature, prints the warning, writes no .adw/.env', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic', dind: 'y' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.ok(readDevcontainer(root).includes('/docker-in-docker:'));
    assert.ok(!fs.existsSync(path.join(root, '.adw/.env')));
    assert.match(out.text(), /root-equivalent/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit container.harnesses selects the harness Features; a node stack has no node_modules mask, only the outbox', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'node', dind: 'n', certs: 'n' }, harnesses: 'claude-code,opencode' };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    const text = readDevcontainer(root);
    assert.deepEqual(harnessFeatures(text), ['claude-code', 'opencode']);
    const { mounts } = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));
    assert.ok(!mounts.some((m) => m.target === '/workspace/node_modules'));
    assert.ok(mounts.includes('source=${localWorkspaceFolder}/.adw/outbox,target=/var/lib/adw/outbox.git,type=bind'));
  } finally {
    cleanup();
  }
});

test('cmdInit adds the adw remote in a git repository', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    execFileSync('git', ['init', '-q', root]);
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    const url = execFileSync('git', ['-C', root, 'remote', 'get-url', 'adw'], { encoding: 'utf8' }).trim();
    assert.ok(url.endsWith('/.adw/outbox'), url);
    assert.match(out.text(), /Added the git remote adw/);
    assert.doesNotMatch(out.text(), /not a git repository/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit warns when the folder is not a git repository', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.match(out.text(), /not a git repository.*git init/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit container.harnesses defaults to all three', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.deepEqual(harnessFeatures(readDevcontainer(root)), ['claude-code', 'codex', 'opencode']);
  } finally {
    cleanup();
  }
});

test('cmdInit harnesses none is rejected', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, harnesses: 'none' };
    await assert.rejects(cmdInit(root, { prompter: createScriptedPrompter(answers) }),
      (e) => /^init: answer "harnesses" must be a comma list of claude-code, codex, opencode, vibe \(got "none"\)/.test(e.message) && !/project\.json/.test(e.message));
  } finally {
    cleanup();
  }
});

test('cmdInit harnesses with an unknown harness throws', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, harnesses: 'claude-code,vim' };
    await assert.rejects(cmdInit(root, { prompter: createScriptedPrompter(answers) }), /claude-code, codex, opencode/);
  } finally {
    cleanup();
  }
});

const savedProject = (root) => JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));

test('cmdInit saves the harness selection; no answer means all three', async () => {
  for (const [answer, expected] of [['claude-code', ['claude-code']], [undefined, ['claude-code', 'codex', 'opencode']]]) {
    const { root, cleanup } = makeTmpRoot();
    try {
      const answers = { ...GITHUB_ANSWERS, ...(answer ? { harnesses: answer } : {}) };
      assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
      assert.deepEqual(savedProject(root).harnesses, expected);
    } finally {
      cleanup();
    }
  }
});

test('cmdInit still reads the former container.harnesses answer and maps claude to claude-code', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { harnesses: 'claude,codex' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.deepEqual(savedProject(root).harnesses, ['claude-code', 'codex']);
  } finally {
    cleanup();
  }
});

test('parseHarnesses accepts a list, dedupes and maps claude', () => {
  assert.deepEqual(parseHarnesses(['claude', 'codex', 'codex']), ['claude-code', 'codex']);
  assert.throws(() => parseHarnesses('none'), /claude-code, codex, opencode/);
});

test('cmdInit with declined overwrite says the selection was saved, not that the file is untouched', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, JSON.stringify({ ...buildProjectConfig(GITEA_ANSWERS), harnesses: ['claude-code'] }, null, 2) + '\n');
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter({ overwrite: 'N', harnesses: 'claude-code,codex' }) }), 0);
    out.restore();
    assert.doesNotMatch(out.text(), /project\.json left untouched/);
    assert.match(out.text(), /Saved "harnesses": \["claude-code", "codex"\] in \.adw\/project\.json; run `adw generate`/);
    assert.match(out.text(), /deletes the generated files of harnesses no longer selected/);
    assert.match(out.text(), /`adw upgrade` installs show-me/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit with declined overwrite and an unchanged selection saves nothing and says so', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, '{"keep":true}');
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter({ overwrite: 'N' }) }), 0);
    out.restore();
    assert.doesNotMatch(out.text(), /Saved "harnesses"/);
    assert.match(out.text(), /project\.json kept as it is/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit with declined overwrite writes only harnesses back, appended when new', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const old = { zzz: 1, ...buildProjectConfig(GITEA_ANSWERS) };
    fs.writeFileSync(dest, JSON.stringify(old, null, 2) + '\n');
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter({ overwrite: 'N', harnesses: 'codex' }) }), 0);
    assert.equal(fs.readFileSync(dest, 'utf8'), JSON.stringify({ ...old, harnesses: ['codex'] }, null, 2) + '\n');
    // an existing key keeps its place
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter({ harnesses: 'opencode' }) }), 0);
    assert.deepEqual(Object.keys(savedProject(root)).at(-1), 'harnesses');
    assert.deepEqual(savedProject(root).harnesses, ['opencode']);
  } finally {
    cleanup();
  }
});

test('cmdInit container with harnesses codex writes only the codex Feature', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const answers = { ...GITHUB_ANSWERS, harnesses: ['codex'], container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.deepEqual(harnessFeatures(readDevcontainer(root)), ['codex']);
  } finally {
    cleanup();
  }
});

test('cmdInit container with harnesses codex and vibe writes the codex and mistral-vibe Features', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const answers = { ...GITHUB_ANSWERS, harnesses: 'codex,vibe', container: { enabled: 'y', stack: 'generic' } };
    const runRefresh = () => ({ changes: [], problems: [], majors: [] });
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers), runRefresh }), 0);
    const text = readDevcontainer(root);
    assert.deepEqual(harnessFeatures(text), ['codex']);
    assert.match(text, /\/mistral-vibe:\d+\.\d+\.\d+"/);
    assert.doesNotMatch(text, /\/null:/);
    assert.match(out.text(), /Log in once: \.\/adw\.sh codex login --device-auth \/ \.\/adw\.sh vibe --setup/);
    assert.doesNotMatch(out.text(), /not in the Dev Container|vibe on the host/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit with an existing devcontainer.json reports it untouched', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    fs.mkdirSync(path.join(root, '.devcontainer'));
    fs.writeFileSync(path.join(root, '.devcontainer/devcontainer.json'), '{ "mine": true }\n');
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.equal(readDevcontainer(root), '{ "mine": true }\n');
    assert.match(out.text(), /\.devcontainer\/devcontainer\.json exists .* left untouched/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit with container.certs y and a directory sets AGENT_CA_DIR, copies the certificates and builds from the Dockerfile', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const caDir = path.join(root, 'ca');
    fs.mkdirSync(caDir);
    fs.writeFileSync(path.join(caDir, 'root.crt'), 'CERT');
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic', certs: 'y', caDir } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.equal(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), `AGENT_CA_DIR=${caDir}\n`);
    assert.equal(fs.readFileSync(path.join(root, '.devcontainer/certs/root.crt'), 'utf8'), 'CERT');
    assert.ok(fs.existsSync(path.join(root, '.devcontainer/Dockerfile')));
  } finally {
    cleanup();
  }
});

test('cmdInit with container.certs y and no directory keeps certs on, writes an empty AGENT_CA_DIR and a hint', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic', certs: 'y' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.equal(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), 'AGENT_CA_DIR=\n');
    assert.ok(fs.existsSync(path.join(root, '.devcontainer/certs/.gitkeep')));
    assert.match(out.text(), /AGENT_CA_DIR is empty/);
    assert.match(out.text(), /section 4/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit with an unusable AGENT_CA_DIR warns that the certificates are not copied', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'generic', certs: 'y', caDir: 'relative/dir' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.match(out.text(), /not an existing absolute directory/);
    assert.match(out.text(), /certificates are not copied/);
    assert.doesNotMatch(out.text(), /will not start/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit container stack defaults to the detected one', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    const answers = { ...FILE_ANSWERS, container: { enabled: 'y' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.ok(fs.readFileSync(path.join(root, '.devcontainer/devcontainer.json'), 'utf8').includes('/node-stack:'));
  } finally {
    cleanup();
  }
});

test('cmdInit with declined overwrite still writes container files from the existing config', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const existing = JSON.stringify(buildProjectConfig(GITEA_ANSWERS), null, 2) + '\n';
    fs.writeFileSync(dest, existing);
    const answers = { container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.equal(fs.readFileSync(dest, 'utf8'), existing);
    assert.match(fs.readFileSync(path.join(root, '.devcontainer/devcontainer.json'), 'utf8'), /"name": "Gitea Demo"/);
    assert.ok(fs.readFileSync(path.join(root, '.adw/README.md'), 'utf8').includes('myserver'));
  } finally {
    cleanup();
  }
});

test('cmdInit with declined overwrite and an incomplete .adw/project.json falls back to dir name and file backend', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
    fs.writeFileSync(path.join(root, PROJECT_FILE), '{"keep":true}');
    const answers = { container: { enabled: 'y', stack: 'generic' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.ok(fs.readFileSync(path.join(root, '.devcontainer/devcontainer.json'), 'utf8').includes(`"name": ${JSON.stringify(path.basename(root))}`));
    assert.ok(!fs.readFileSync(path.join(root, '.adw/README.md'), 'utf8').includes('gh auth'));
  } finally {
    cleanup();
  }
});

test('cmdInit declining both overwrite and container writes nothing', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
    fs.writeFileSync(path.join(root, PROJECT_FILE), '{"keep":true}');
    const answers = { container: { enabled: 'n' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    assert.deepEqual(fs.readdirSync(path.join(root, '.adw')), ['project.json']);
  } finally {
    cleanup();
  }
});

/** A fake `npx skills add` runner that records its calls. */
function fakeSkillRun({ fail = false } = {}) {
  const calls = [];
  return { calls, run: (args, cwd) => { calls.push({ args, cwd }); return fail ? { ok: false, message: 'offline' } : { ok: true }; } };
}

test('cmdInit with skills.show-me y records the opt-in and installs the pinned skill', async () => {
  const { root, cleanup } = makeTmpRoot();
  const log = captureLog();
  try {
    const { run, calls } = fakeSkillRun();
    const prompter = createScriptedPrompter({ ...FILE_ANSWERS, skills: { 'show-me': 'y' } });
    assert.equal(await cmdInit(root, { prompter, runSkill: run }), 0);
    const written = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.deepEqual(written.skills, { 'show-me': true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cwd, root);
    assert.ok(calls[0].args.some((a) => a.includes('humanlayer/skills/tree/')), calls[0].args.join(' '));
    assert.match(log.text(), /Installed show-me/);
  } finally {
    log.restore();
    cleanup();
  }
});

test('cmdInit without a show-me answer in scripted mode installs nothing', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { run, calls } = fakeSkillRun();
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(FILE_ANSWERS), runSkill: run }), 0);
    assert.equal(calls.length, 0);
  } finally {
    cleanup();
  }
});

test('cmdInit still succeeds when the show-me install fails, and prints the manual command', async () => {
  const { root, cleanup } = makeTmpRoot();
  const warnings = [];
  const orig = console.warn;
  console.warn = (...a) => warnings.push(a.join(' '));
  try {
    const { run } = fakeSkillRun({ fail: true });
    const prompter = createScriptedPrompter({ ...FILE_ANSWERS, skills: { 'show-me': 'y' } });
    assert.equal(await cmdInit(root, { prompter, runSkill: run }), 0);
    assert.match(warnings.join('\n'), /show-me could not be installed: offline[\s\S]*npx --yes skills@/);
    assert.ok(fs.existsSync(path.join(root, PROJECT_FILE)));
  } finally {
    console.warn = orig;
    cleanup();
  }
});

test('scripted askSecret: trimmed value, empty when absent', async () => {
  const p = createScriptedPrompter({ a: { b: ' t ' } });
  assert.equal(await p.askSecret('x', 'a.b'), 't');
  assert.equal(await p.askSecret('x', 'a.c'), '');
});

// A terminal-like input: readline turns the Ctrl-C byte into its 'SIGINT' event.
function fakeTerminal() {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  return { input, output: new PassThrough(), terminal: true };
}

test('readline prompter: Ctrl-C at a question rejects it as a SIGINT interrupt', async () => {
  const t = fakeTerminal();
  const p = createReadlinePrompter(t);
  try {
    const question = p.ask('Continue', 'k', 'y');
    t.input.write('\x03');
    await assert.rejects(question, (e) => e.interrupted === true && e.signal === 'SIGINT');
    const secret = p.askSecret('Token', 'k');
    t.input.write('\x03');
    await assert.rejects(secret, (e) => e.interrupted === true);
    // A rejected question leaves nothing behind: the next one gets its own answer.
    const next = p.ask('Again', 'k', 'd');
    t.input.write('yes\n');
    assert.equal(await next, 'yes');
  } finally { p.close(); }
});

test('readline prompter: a Ctrl-C between questions rejects the next one', async () => {
  const t = fakeTerminal();
  const p = createReadlinePrompter(t);
  try {
    t.input.write('\x03');
    await assert.rejects(p.ask('Continue', 'k', 'y'), (e) => e.interrupted === true);
  } finally { p.close(); }
});

/** The release's claude-code pin, which init writes, and one patch above it: the newest release the fake npm reports. */
const PINNED_CLAUDE = JSON.parse(fs.readFileSync(new URL('../config/features.json', import.meta.url), 'utf8')).harnesses['claude-code'].version;
const NEWER_CLAUDE = PINNED_CLAUDE.replace(/\d+$/, (patch) => String(Number(patch) + 1));

/** A `run` for refresh: only the claude-code harness lookup answers, with NEWER_CLAUDE as newest. */
function harnessRun(cmd, args) {
  if (cmd === 'npm') {
    return { status: 0, stderr: '', stdout: JSON.stringify({ time: { [NEWER_CLAUDE]: '2026-01-01' }, 'dist-tags': { latest: NEWER_CLAUDE }, versions: [NEWER_CLAUDE] }) };
  }
  return { status: 1, stdout: '', stderr: `${cmd} unavailable` };
}

test('init with a container writes container.updates latest and refreshes the new devcontainer.json', async () => {
  const { root, cleanup } = makeTmpRoot();
  const log = captureLog();
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'node' }, harnesses: 'claude-code' };
    const runRefresh = (r) => refresh(r, { run: harnessRun, log: () => {} });
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers), runRefresh }), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')).container, { updates: 'latest' });
    assert.ok(fs.readFileSync(path.join(root, '.devcontainer/devcontainer.json'), 'utf8').includes(`"version": "${NEWER_CLAUDE}"`));
    assert.ok(log.text().includes(`claude-code version ${PINNED_CLAUDE} → ${NEWER_CLAUDE}`));
  } finally {
    log.restore();
    cleanup();
  }
});

test('init: a failed refresh is a warning, init exits 0', async () => {
  const { root, cleanup } = makeTmpRoot();
  const orig = console.warn;
  const warned = [];
  console.warn = (...a) => warned.push(a.join(' '));
  try {
    const answers = { ...GITHUB_ANSWERS, container: { enabled: 'y', stack: 'node' } };
    const runRefresh = () => { throw new Error('boom'); };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers), runRefresh }), 0);
    assert.ok(fs.existsSync(path.join(root, '.devcontainer/devcontainer.json')));
    assert.match(warned.join('\n'), /Warning: .*boom.* — the release's pins stay; \.\/adw\.sh rebuild retries\./);
  } finally {
    console.warn = orig;
    cleanup();
  }
});

test('init without a container, or declining the overwrite, writes no container.updates', async () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(FILE_ANSWERS) }), 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')).container, undefined);
    const answers = { ...FILE_ANSWERS, container: { enabled: 'y', stack: 'node' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers), runRefresh: () => ({ changes: [], problems: [], majors: [] }) }), 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')).container, undefined);
  } finally {
    cleanup();
  }
});

/** A devcontainer.json with the three default harness Features, as `upgrade` writes it. */
function writeDefaultDevcontainer(root) {
  const R = loadFeaturesConfig().registry;
  fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
  fs.writeFileSync(path.join(root, '.devcontainer/devcontainer.json'), `// mine
{
  "name": "demo",
  "features": {
    "${R}/toolstack:1.0.20": {},
    "${R}/claude-code:1.0.2": {},
    "${R}/codex:1.0.2": {},
    "${R}/opencode:1.0.2": {},
    "${R}/serena:1.0.5": {}
  }
}
`);
}
const hasFeature = (text, feature) => text.includes(`/${feature}:`);

test('cmdInit with declined overwrite syncs the harness Features even without the container step', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, JSON.stringify({ ...buildProjectConfig(GITHUB_ANSWERS), harnesses: ['claude-code', 'codex', 'opencode'] }, null, 2) + '\n');
    writeDefaultDevcontainer(root);
    const answers = { overwrite: 'N', harnesses: 'claude-code,opencode,vibe', container: { enabled: 'n' } };
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers) }), 0);
    out.restore();
    const text = readDevcontainer(root);
    assert.deepEqual(['claude-code', 'codex', 'opencode', 'mistral-vibe'].map((f) => hasFeature(text, f)), [true, false, true, true]);
    assert.match(text, /^\/\/ mine\n/);
    assert.match(out.text(), /Added the mistral-vibe Feature to \.devcontainer\/devcontainer\.json\./);
    assert.match(out.text(), /Removed the codex Feature from \.devcontainer\/devcontainer\.json\./);
    assert.match(out.text(), /\.\/adw\.sh recreates the container with the changed Features on its next start\./);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit with declined overwrite and the container step does not call a synced devcontainer.json untouched', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    const dest = path.join(root, PROJECT_FILE);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, JSON.stringify(buildProjectConfig(GITHUB_ANSWERS), null, 2) + '\n');
    writeDefaultDevcontainer(root);
    const answers = { overwrite: 'N', harnesses: 'claude-code', container: { enabled: 'y', stack: 'generic' } };
    const runRefresh = () => ({ changes: [], problems: [], majors: [] });
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter(answers), runRefresh }), 0);
    out.restore();
    assert.match(out.text(), /Removed the codex Feature/);
    assert.doesNotMatch(out.text(), /devcontainer\.json exists .* left untouched/);
  } finally {
    out.restore();
    cleanup();
  }
});

test('cmdInit interview syncs an existing devcontainer.json', async () => {
  const { root, cleanup } = makeTmpRoot();
  const out = captureLog();
  try {
    writeDefaultDevcontainer(root);
    assert.equal(await cmdInit(root, { prompter: createScriptedPrompter({ ...GITHUB_ANSWERS, harnesses: 'codex' }) }), 0);
    out.restore();
    assert.deepEqual(harnessFeatures(readDevcontainer(root)), ['codex']);
    assert.match(out.text(), /Removed the claude-code Feature/);
    assert.match(out.text(), /Removed the opencode Feature/);
  } finally {
    out.restore();
    cleanup();
  }
});

// Black-box CLI end-to-end tests. These drive the real `node generate.mjs …` process, so they
// are the primary "the refactor didn't break anything" proof — they pass identically before and
// after generate.mjs is split into modules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HOST_GIT_MOUNT, PROJECT_FILE, workspaceVolumeMount } from './lib/constants.mjs';
import { volumeSlug } from './lib/identity.mjs';
import { parseJsonc } from './lib/jsonc.mjs';
import { runCli, runCliViaSymlink, canSymlink, tmpProject, makeTmpRoot, MINIMAL_PROJECT, COMPOSE_TEMPLATE_CONFIG } from './test-helpers.mjs';

// A representative sample of the files each backend/platform emits.
const SPOT_CHECK = [
  path.posix.join('.claude', 'skills', 'adw', 'SKILL.md'),
  path.posix.join('.agents', 'skills', 'adw', 'SKILL.md'),
  path.posix.join('.opencode', 'skills', 'adw', 'SKILL.md'),
  path.posix.join('.agents', 'includes', 'cost.md'),
  path.posix.join('.agents', 'includes', 'ticketing.md'),
];

test('generate writes all platform files with no leftover placeholders', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { status, stdout } = runCli(['generate', '--root', root]);
    assert.equal(status, 0, stdout);
    for (const rel of SPOT_CHECK) {
      assert.ok(fs.existsSync(path.join(root, rel)), `missing ${rel}`);
    }
    const sample = fs.readFileSync(path.join(root, '.claude', 'skills', 'adw', 'SKILL.md'), 'utf8');
    assert.doesNotMatch(sample, /\{\{.*?\}\}/, 'unresolved placeholder leaked into output');
  } finally {
    cleanup();
  }
});

test('check passes right after generate, fails after a file is mutated', () => {
  const { root, cleanup } = tmpProject();
  try {
    assert.equal(runCli(['generate', '--root', root]).status, 0);
    assert.equal(runCli(['check', '--root', root]).status, 0);

    const target = path.join(root, '.claude', 'skills', 'adw', 'SKILL.md');
    fs.writeFileSync(target, 'tampered\n');
    const { status, stderr } = runCli(['check', '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /stale/);
  } finally {
    cleanup();
  }
});

test('unknown command exits 1 with the usage message', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { status, stderr } = runCli(['frobnicate', '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /Unknown command/);
    assert.match(stderr, /generate \| check \| init \| upgrade/);
  } finally {
    cleanup();
  }
});

// Skipped where the process lacks symlink privilege — Windows grants it only under Developer Mode
// or an elevated shell.
test('init --answers works when invoked through a symlink, as npm-installed bins are', {
  skip: canSymlink ? false : 'no symlink privilege on this platform',
}, () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({ name: 'Symlink Demo', backend: 'file' }));
    const { status, stdout } = runCliViaSymlink(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.equal(status, 0, stdout);
    assert.ok(fs.existsSync(path.join(root, PROJECT_FILE)), 'init produced no output/files when run through a symlink');
  } finally {
    cleanup();
  }
});

test('init --answers scaffolds a file-backend project non-interactively', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({ name: 'File Demo', backend: 'file' }));
    const { status } = runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.equal(status, 0);
    const cfg = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.equal(cfg.project.name, 'File Demo');
    assert.equal(cfg.ticketing.backend, 'file');
    assert.equal(cfg.ticketing.file.dir, '.tickets/issues'); // default applied
    assert.equal(fs.existsSync(path.join(root, 'docs')), false, 'init generates no docs — dependencies are printed');
  } finally {
    cleanup();
  }
});

test('init prints the dependencies with links and no install instructions', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({ name: 'File Demo', backend: 'file' }));
    const { status, stdout } = runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.equal(status, 0, stdout);

    assert.match(stdout, /https:\/\/github\.com\/obra\/superpowers/);
    assert.match(stdout, /https:\/\/github\.com\/oraios\/serena/);
    assert.match(stdout, /https:\/\/github\.com\/microsoft\/playwright-mcp/);
    assert.match(stdout, /Required:\n\s+superpowers/, 'adw cannot run without superpowers');
    assert.match(stdout, /https:\/\/github\.com\/upstash\/context7/);

    // Installing is the user's job — the old setup doc's per-harness recipes must not come back.
    assert.doesNotMatch(stdout, /claude mcp add/, 'no install instructions');
    assert.doesNotMatch(stdout, /uv tool install/, 'no install instructions');
    assert.doesNotMatch(stdout, /plugin install/, 'no install instructions');
    assert.doesNotMatch(stdout, /ai-workflow-setup\.md/, 'the setup doc is gone');
  } finally {
    cleanup();
  }
});

test('init --answers scaffolds a github-backend project', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'),
      JSON.stringify({ name: 'GH Demo', repoSlug: 'me/gh-demo', backend: 'github' }));
    const { status } = runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.equal(status, 0);
    const cfg = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.equal(cfg.ticketing.backend, 'github');
    assert.ok(!('file' in cfg.ticketing) && !('azureDevOps' in cfg.ticketing));
  } finally {
    cleanup();
  }
});

test('init writes no e2e block or scripts, and generate emits no e2e include', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({ name: 'E2E Demo', backend: 'file' }));
    assert.equal(runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]).status, 0);

    const cfg = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.ok(!('e2e' in cfg), 'no e2e block is written');
    assert.equal(fs.existsSync(path.join(root, 'scripts', 'e2e-up')), false, 'no stub scripts scaffolded');
    assert.equal(fs.existsSync(path.join(root, 'scripts', 'e2e-down')), false, 'no stub scripts scaffolded');
    assert.equal(fs.existsSync(path.join(root, 'AGENTS.md')), false, 'AGENTS.md is user-owned via native /init');

    assert.equal(runCli(['generate', '--root', root]).status, 0);
    assert.equal(fs.existsSync(path.join(root, '.agents', 'includes', 'e2e-runtime.md')), false, 'the e2e include is retired');
  } finally {
    cleanup();
  }
});

test('init --answers scaffolds an azure-devops project, and generate emits MCP config for shared and Codex consumers', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({
      name: 'ADO Demo', backend: 'azure-devops',
      azure: { organization: 'acme', project: 'widgets', processTemplate: 'basic' },
    }));
    assert.equal(runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]).status, 0);
    const cfg = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.equal(cfg.ticketing.azureDevOps.organization, 'acme');
    assert.equal(cfg.ticketing.azureDevOps.featureType, 'Issue'); // basic template

    assert.equal(runCli(['generate', '--root', root]).status, 0);
    const mcp = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
    assert.ok(mcp.mcpServers.ado, '.mcp.json should carry the ado server entry');
    assert.ok(mcp.mcpServers.ado.args.includes('acme'));
    assert.ok(mcp.mcpServers.ado.args.includes('@azure-devops/mcp@2'), 'the ADO MCP server must be pinned to a major');
    const codexConfig = fs.readFileSync(path.join(root, '.codex', 'config.toml'), 'utf8');
    assert.match(codexConfig, /\[mcp_servers\.ado\]/);
    assert.match(codexConfig, /command = "npx"/);
    assert.match(codexConfig, /@azure-devops\/mcp@2/);
    assert.match(codexConfig, /"acme"/);
  } finally {
    cleanup();
  }
});

test('init --answers scaffolds a gitea project, and generate emits the tea-driven ticketing include', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({
      name: 'Gitea Demo', repoSlug: 'me/gitea-demo', backend: 'gitea', gitea: { login: 'myserver' },
    }));
    assert.equal(runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]).status, 0);
    const cfg = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.equal(cfg.ticketing.backend, 'gitea');
    assert.equal(cfg.ticketing.gitea.login, 'myserver');

    assert.equal(runCli(['generate', '--root', root]).status, 0);
    const include = fs.readFileSync(path.join(root, '.agents', 'includes', 'ticketing.md'), 'utf8');
    assert.match(include, /tea issues --login "myserver" --repo me\/gitea-demo <number>/);
    assert.doesNotMatch(include, /\{\{.*?\}\}/, 'include fully resolves');
  } finally {
    cleanup();
  }
});

test('init --answers writes .adw/project.json and nothing at the root', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({ name: 'Adw Dir', backend: 'file' }));
    const { status } = runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.equal(status, 0);
    assert.ok(fs.existsSync(path.join(root, '.adw', 'project.json')));
    assert.ok(!fs.existsSync(path.join(root, 'ai-project.json')));
  } finally {
    cleanup();
  }
});

test('init --answers rejects a gitea project without a tea login', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'answers.json'),
      JSON.stringify({ name: 'Gitea Demo', repoSlug: 'me/gitea-demo', backend: 'gitea' }));
    const { status, stderr } = runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.notEqual(status, 0, 'init should fail rather than write a config the generator will reject');
    assert.match(stderr, /gitea\.login/);
    assert.equal(fs.existsSync(path.join(root, PROJECT_FILE)), false);
  } finally {
    cleanup();
  }
});

// A ≤0.22 project: the old subagents/skills/includes on disk plus obsolete ai-project.json keys.
function seedLegacyProject(root) {
  const legacy = {
    '.claude/agents/developer.md': 'agents/developer',
    '.codex/agents/qa-engineer.toml': 'agents/qa-engineer',
    '.claude/skills/dev-cycle/SKILL.md': 'skills/dev-cycle',
    '.agents/skills/product-architect/agents/openai.yaml': 'skills/product-architect',
    '.agents/includes/handoff.md': 'includes/handoff.md',
  };
  for (const [rel, source] of Object.entries(legacy)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `<!-- DO NOT EDIT — generated from agent-src/${source}; run \`node agent-src/generate.mjs\` -->\n`);
  }
  const mine = path.join(root, '.claude', 'skills', 'my-skill', 'SKILL.md');
  fs.mkdirSync(path.dirname(mine), { recursive: true });
  fs.writeFileSync(mine, 'mine\n');
  const config = {
    ...MINIMAL_PROJECT,
    project: { ...MINIMAL_PROJECT.project, slug: 'test-project', serenaProject: 'test-project', description: 'A test' },
    git: { branchPattern: 'feat/<issue-number>_<slug>', prTarget: 'main' },
  };
  fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_FILE), JSON.stringify(config, null, 2) + '\n');
  return Object.keys(legacy);
}

test('upgrade removes the legacy files and config keys, keeps other skills, and generates', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const legacy = seedLegacyProject(root);
    const { status, stdout, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 0, stderr);
    for (const rel of legacy) assert.ok(!fs.existsSync(path.join(root, rel)), `${rel} should be deleted`);
    assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', 'my-skill', 'SKILL.md')));
    const config = JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'));
    assert.deepEqual(config.git, { prTarget: 'main' });
    assert.equal(config.project.slug, undefined);
    assert.match(stdout, /git\.branchPattern/);
    assert.equal(runCli(['check', '--root', root]).status, 0, 'upgrade leaves the project up to date');
  } finally {
    cleanup();
  }
});

/** Write a pre-0.50 customization of the skill below `dir`; returns the file's path. */
function writeCustomRule(root, dir) {
  const file = path.join(root, dir, 'skills', 'agent-dev', 'append.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'House rule for {{project.name}}.\n');
  return file;
}

test('upgrade deletes the old agent-dev skill and .adw/custom, and says where rules belong', () => {
  const { root, cleanup } = tmpProject();
  try {
    const old = path.join(root, '.claude', 'skills', 'agent-dev', 'SKILL.md');
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.writeFileSync(old, '<!-- DO NOT EDIT — generated from @strobl_dev/adw@0.47.0 -->\n\nold\n');
    const custom = writeCustomRule(root, '.adw/custom');
    const dry = runCli(['upgrade', '--root', root, '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Would delete \.adw\/custom\/skills\/agent-dev\/append\.md/);
    assert.ok(fs.existsSync(custom), 'a dry run deletes nothing');

    const { status, stdout, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Deleted \.adw\/custom\/skills\/agent-dev\/append\.md/);
    assert.match(stdout, /put rules for your agents in AGENTS\.md/);
    assert.match(stdout, /Deleted \.claude\/skills\/agent-dev\/SKILL\.md/);
    assert.ok(!fs.existsSync(path.join(root, '.adw', 'custom')));
    assert.ok(!fs.existsSync(path.join(root, '.claude', 'skills', 'agent-dev')));
    assert.doesNotMatch(fs.readFileSync(path.join(root, '.claude', 'skills', 'adw', 'SKILL.md'), 'utf8'), /House rule/);

    const check = runCli(['check', '--root', root]);
    assert.equal(check.status, 0, 'upgrade leaves the project up to date');
    const again = runCli(['upgrade', '--root', root]);
    for (const r of [check, again]) assert.doesNotMatch(r.stdout + r.stderr, /\.adw\/custom/);
  } finally {
    cleanup();
  }
});

test('upgrade that deletes only .adw/custom does not say that nothing was obsolete', () => {
  const { root, cleanup } = tmpProject({ ...MINIMAL_PROJECT, harnesses: ['claude-code'] });
  try {
    writeCustomRule(root, '.adw/custom');
    assert.doesNotMatch(runCli(['upgrade', '--root', root]).stdout, /Nothing obsolete found/);
    assert.match(runCli(['upgrade', '--root', root]).stdout, /Nothing obsolete found/);
  } finally {
    cleanup();
  }
});

test('upgrade keeps .adw/custom when the config does not render', () => {
  const { root, cleanup } = tmpProject({ ...MINIMAL_PROJECT, ticketing: { backend: 'gitea', gitea: {} } });
  try {
    const custom = writeCustomRule(root, '.adw/custom');
    assert.equal(runCli(['upgrade', '--root', root]).status, 1);
    assert.ok(fs.existsSync(custom));
  } finally {
    cleanup();
  }
});

test('one upgrade deletes the agent-custom of the old root layout, also next to a .adw/custom', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'ai-project.json'), JSON.stringify(MINIMAL_PROJECT, null, 2) + '\n');
    writeCustomRule(root, 'agent-custom');
    writeCustomRule(root, '.adw/custom');
    const dry = runCli(['upgrade', '--root', root, '--dry-run']);
    assert.match(dry.stdout, /Would delete agent-custom\/skills\/agent-dev\/append\.md/);
    assert.ok(fs.existsSync(path.join(root, 'agent-custom')));
    const { status, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 0, stderr);
    assert.ok(!fs.existsSync(path.join(root, 'agent-custom')));
    assert.ok(!fs.existsSync(path.join(root, '.adw', 'custom')));
  } finally {
    cleanup();
  }
});

test('generate and check note a leftover .adw/custom, keeping their exit status', () => {
  const { root, cleanup } = tmpProject();
  try {
    const custom = writeCustomRule(root, '.adw/custom');
    for (const command of ['generate', 'check']) {
      const { status, stderr } = runCli([command, '--root', root]);
      assert.equal(status, 0, `${command}: ${stderr}`);
      assert.match(stderr, /\.adw\/custom\/ no longer applies; run `upgrade`/, command);
    }
    assert.ok(fs.existsSync(custom), 'only upgrade deletes it');
  } finally {
    cleanup();
  }
});

test('generate and check point a project with the old agent-dev skill at upgrade, keeping their exit status', () => {
  const { root, cleanup } = tmpProject();
  try {
    const old = path.join(root, '.claude', 'skills', 'agent-dev', 'SKILL.md');
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.writeFileSync(old, '<!-- DO NOT EDIT — generated from @strobl_dev/adw@0.47.0 -->\n\nold\n');
    for (const command of ['generate', 'check']) {
      const { status, stderr } = runCli([command, '--root', root]);
      assert.equal(status, 0, `${command}: ${stderr}`);
      assert.match(stderr, /\.claude\/skills\/agent-dev\/SKILL\.md .*run `upgrade`/, command);
    }
    assert.ok(fs.existsSync(old), 'generate deletes nothing it does not own now');
  } finally {
    cleanup();
  }
});

test('upgrade records the harness selection in .adw/project.json', () => {
  const { root, cleanup } = tmpProject(MINIMAL_PROJECT);
  try {
    const line = 'Recorded "harnesses": ["claude-code", "codex", "opencode"] in .adw/project.json; remove a harness there and run generate to drop its files.';
    const dry = runCli(['upgrade', '--dry-run', '--root', root]);
    assert.ok(dry.stdout.includes(line.replace('Recorded', 'Would record')), dry.stdout);
    assert.doesNotMatch(dry.stdout, /Nothing obsolete found/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')).harnesses, undefined);
    const { status, stdout, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.includes(line), stdout);
    assert.doesNotMatch(stdout, /Nothing obsolete found/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')).harnesses, ['claude-code', 'codex', 'opencode']);
  } finally {
    cleanup();
  }
});

test('upgrade --dry-run reports the changes and writes nothing', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const legacy = seedLegacyProject(root);
    const before = fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8');
    const { status, stdout } = runCli(['upgrade', '--dry-run', '--root', root]);
    assert.equal(status, 0);
    for (const rel of legacy) assert.ok(fs.existsSync(path.join(root, rel)), `${rel} must survive`);
    assert.equal(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'), before);
    assert.ok(!fs.existsSync(path.join(root, '.claude', 'skills', 'adw')), 'dry run generates nothing');
    assert.match(stdout, /developer\.md/);
  } finally {
    cleanup();
  }
});

test('upgrade fails before deleting anything when the config cannot be rendered', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const legacy = seedLegacyProject(root);
    const broken = { ...MINIMAL_PROJECT, ticketing: { backend: 'gitea', gitea: {} }, git: { branchPattern: 'x', prTarget: 'main' } };
    fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
    fs.writeFileSync(path.join(root, PROJECT_FILE), JSON.stringify(broken, null, 2) + '\n');
    const { status, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /gitea\.login/);
    for (const rel of legacy) assert.ok(fs.existsSync(path.join(root, rel)), `${rel} must survive`);
    assert.match(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8'), /branchPattern/);
  } finally {
    cleanup();
  }
});

const SKILL_PINS = JSON.parse(fs.readFileSync(new URL('./config/skills.json', import.meta.url), 'utf8'));
const SHOW_ME = SKILL_PINS.skills['show-me'];

/** Run the CLI with the fake npx logging into `root`; returns the result plus each logged argv. */
function runWithNpxLog(root, args, env = {}) {
  const log = path.join(root, '..', `${path.basename(root)}-npx.log`);
  fs.rmSync(log, { force: true });
  const result = runCli(args, { env: { FAKE_NPX_LOG: log, ...env } });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  fs.rmSync(log, { force: true });
  return { ...result, calls };
}

test('upgrade records the show-me opt-in, installs the pinned commit, and leaves check quiet', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { status, stdout, stderr, calls } = runWithNpxLog(root, ['upgrade', '--root', root]);
    assert.equal(status, 0, stderr);
    assert.deepEqual(calls, [[
      '--yes', `skills@${SKILL_PINS.cli}`, 'add',
      `https://github.com/${SHOW_ME.repository}/tree/${SHOW_ME.revision}/${SHOW_ME.path}`,
      '-y', '--copy', '-a', 'claude-code', 'codex', 'opencode',
    ]]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')).skills, { 'show-me': true });
    assert.match(stdout, /Installed show-me/);
    const check = runCli(['check', '--root', root]);
    assert.equal(check.status, 0);
    assert.doesNotMatch(check.stderr, /show-me/);
    assert.deepEqual(runWithNpxLog(root, ['upgrade', '--root', root]).calls, [], 'a current install is not repeated');
  } finally {
    cleanup();
  }
});

test('upgrade --dry-run names the show-me install without running it', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { status, stdout, calls } = runWithNpxLog(root, ['upgrade', '--dry-run', '--root', root]);
    assert.equal(status, 0);
    assert.deepEqual(calls, []);
    assert.match(stdout, /Would install show-me/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, PROJECT_FILE), 'utf8')).skills, undefined);
  } finally {
    cleanup();
  }
});

test('upgrade still succeeds when the show-me install fails, and prints the manual command', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { status, stderr } = runWithNpxLog(root, ['upgrade', '--root', root], { FAKE_NPX_FAIL: '1' });
    assert.equal(status, 0);
    assert.match(stderr, /show-me could not be installed/);
    assert.match(stderr, /npx --yes skills@/);
    assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', 'adw', 'SKILL.md')), 'generation still happened');
  } finally {
    cleanup();
  }
});

test('upgrade respects a show-me opt-out', () => {
  const { root, cleanup } = tmpProject({ ...MINIMAL_PROJECT, skills: { 'show-me': false } });
  try {
    const { status, calls } = runWithNpxLog(root, ['upgrade', '--root', root]);
    assert.equal(status, 0);
    assert.deepEqual(calls, []);
    assert.doesNotMatch(runCli(['check', '--root', root]).stderr, /show-me/);
  } finally {
    cleanup();
  }
});

test('generate and check point at upgrade when show-me is missing, without failing', () => {
  const { root, cleanup } = tmpProject();
  try {
    const generate = runCli(['generate', '--root', root]);
    assert.equal(generate.status, 0);
    assert.match(generate.stderr, /show-me is not installed.*upgrade/);
    const check = runCli(['check', '--root', root]);
    assert.equal(check.status, 0, 'a missing skill is not drift');
    assert.match(check.stderr, /show-me is not installed/);
  } finally {
    cleanup();
  }
});

// The pre-.adw layout: config and container files at the project root.
function seedOldLayout(root, { launcher = true } = {}) {
  fs.writeFileSync(path.join(root, 'ai-project.json'), JSON.stringify(MINIMAL_PROJECT, null, 2) + '\n');
  if (launcher) fs.writeFileSync(path.join(root, 'ai-dev.sh'), '#!/bin/sh\n');
  fs.writeFileSync(path.join(root, 'AI-DEV.md'), 'old readme\n');
  fs.writeFileSync(path.join(root, '.env.ai-dev'), 'X=1\n');
  fs.writeFileSync(path.join(root, '.gitignore'), '.env.ai-dev\n');
  fs.writeFileSync(path.join(root, '.gitattributes'), 'ai-dev.sh text eol=lf\n');
}

function listTree(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listTree(p, base) : [`${path.relative(base, p)}:${fs.readFileSync(p, 'utf8')}`];
  }).sort();
}

test('generate and check refuse the old layout and name upgrade', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    seedOldLayout(root);
    for (const command of ['generate', 'check']) {
      const { status, stderr } = runCli([command, '--root', root]);
      assert.equal(status, 1);
      assert.match(stderr, /Old adw layout found: ai-project\.json.*upgrade/s);
    }
    assert.ok(!fs.existsSync(path.join(root, '.claude')), 'nothing is written');
  } finally {
    cleanup();
  }
});

test('a leftover .env.ai-dev alone does not block generate', () => {
  const { root, cleanup } = tmpProject();
  try {
    fs.writeFileSync(path.join(root, '.env.ai-dev'), 'X=1\n');
    assert.equal(runCli(['generate', '--root', root]).status, 0);
  } finally {
    cleanup();
  }
});

test('init refuses the old layout', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    seedOldLayout(root);
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({ name: 'X', backend: 'file' }));
    const { status, stderr } = runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /init failed: Old adw layout found/);
  } finally {
    cleanup();
  }
});

test('upgrade moves the old layout, prints each change, then generates', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    seedOldLayout(root);
    const { status, stdout, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Moved ai-project\.json → \.adw\/project\.json/);
    assert.match(stdout, /Deleted ai-dev\.sh/);
    assert.match(stdout, /Added \.adw\/\.env to \.gitignore/);
    assert.match(stdout, /Replaced ai-dev\.sh with adw\.sh in \.gitattributes/);
    assert.match(stdout, /See \.adw\/README\.md for the container setup\./);
    assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', 'adw', 'SKILL.md')));
    assert.ok(!fs.existsSync(path.join(root, 'ai-project.json')));
    assert.equal(runCli(['check', '--root', root]).status, 0);
  } finally {
    cleanup();
  }
});

test('upgrade --dry-run lists the moves and changes nothing', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    seedOldLayout(root);
    const before = listTree(root);
    const { status, stdout } = runCli(['upgrade', '--dry-run', '--root', root]);
    assert.equal(status, 0);
    assert.match(stdout, /Would move ai-project\.json → \.adw\/project\.json/);
    assert.match(stdout, /Would rewrite AI-DEV\.md → \.adw\/README\.md/);
    assert.match(stdout, /Would: Added \.adw\/\.env to \.gitignore/);
    assert.match(stdout, /Dry run: the remaining upgrade steps are listed once the files are in \.adw\//);
    assert.deepEqual(listTree(root), before);
  } finally {
    cleanup();
  }
});

test('upgrade stops with exit 1 on a conflict and does not generate', () => {
  const { root, cleanup } = tmpProject();
  try {
    fs.writeFileSync(path.join(root, 'ai-project.json'), '{}\n');
    const { status, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /Conflict: ai-project\.json and \.adw\/project\.json both exist/);
    assert.ok(!fs.existsSync(path.join(root, '.claude')));
  } finally {
    cleanup();
  }
});

test('upgrade prints the moves that happened before reporting a conflict', () => {
  const { root, cleanup } = tmpProject();
  try {
    fs.writeFileSync(path.join(root, 'ai-project.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'compose.ai-dev.yml'), 'name: x-ai\n');
    const { status, stdout, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 1);
    assert.match(stdout, /Moved compose\.ai-dev\.yml → \.adw\/compose\.yml/);
    assert.match(stderr, /Conflict: ai-project\.json and \.adw\/project\.json both exist/);
    assert.ok(!fs.existsSync(path.join(root, '.claude')));
  } finally {
    cleanup();
  }
});

test('upgrade --dry-run with a conflict exits 1', () => {
  const { root, cleanup } = tmpProject();
  try {
    fs.writeFileSync(path.join(root, 'ai-project.json'), '{}\n');
    const { status, stderr } = runCli(['upgrade', '--dry-run', '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /Conflict: ai-project\.json/);
  } finally {
    cleanup();
  }
});

test('upgrade fails cleanly on an invalid project file and moves nothing', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'ai-project.json'), '{ nope');
    fs.writeFileSync(path.join(root, 'AI-DEV.md'), 'old readme\n');
    const before = listTree(root);
    const { status, stderr } = runCli(['upgrade', '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /upgrade failed: ai-project\.json is not valid JSON/);
    assert.doesNotMatch(stderr, /\n\s+at /);
    assert.deepEqual(listTree(root), before);
  } finally {
    cleanup();
  }
});

const OLD_BASE = `ghcr.io/marxxxx/ai-dev-workflow/base@sha256:${'0'.repeat(64)}`;

function seedOldPins(root) {
  const file = path.join(root, '.devcontainer', 'devcontainer.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = `{\n  // mine\n  "image": "${OLD_BASE}",\n  "features": { "ghcr.io/marxxxx/ai-dev-workflow/toolstack:0.0.1": {}, },\n}\n`;
  fs.writeFileSync(file, text);
  return { file, text };
}

test('generate and check warn about older pins in devcontainer.json without failing', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedOldPins(root);
    runCli(['generate', '--root', root]);
    const { status, stderr } = runCli(['check', '--root', root]);
    assert.equal(status, 0);
    assert.match(stderr, /\.devcontainer\/devcontainer\.json pins older adw Features, base image or harness versions; run npx @strobl_dev\/adw@\S+ upgrade/);
  } finally {
    cleanup();
  }
});

test('upgrade bumps the pins textually; --dry-run only reports', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { file, text } = seedOldPins(root);
    const dry = runWithNpxLog(root, ['upgrade', '--dry-run', '--root', root]);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Would bump \.devcontainer\/devcontainer\.json: .*toolstack:0\.0\.1 → toolstack:/);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
    const real = runWithNpxLog(root, ['upgrade', '--root', root]);
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /Bumped \.devcontainer\/devcontainer\.json: /);
    assert.match(real.stdout, /The next \.\/adw\.sh recreates the container with the new pins/);
    assert.doesNotMatch(dry.stdout, /recreates the container/);
    const after = fs.readFileSync(file, 'utf8');
    assert.ok(after.includes('// mine') && after.includes('{}, },\n}\n'), 'comments and trailing commas survive');
    assert.ok(!after.includes('toolstack:0.0.1'));
    assert.ok(after.includes(OLD_BASE), 'the base digest moves only in pinned mode');
    const idle = runWithNpxLog(root, ['upgrade', '--root', root]).stdout;
    assert.doesNotMatch(idle, /Bumped/);
    assert.doesNotMatch(idle, /recreates the container/);
  } finally {
    cleanup();
  }
});

test('upgrade moves a Dev Container project to the workspace volume', () => {
  const { root, cleanup } = tmpProject();
  try {
    const file = path.join(root, '.devcontainer', 'devcontainer.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(new URL('./lib/fixtures/workspace-volume/devcontainer.json', import.meta.url), file);
    const dry = runWithNpxLog(root, ['upgrade', '--dry-run', '--root', root]);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Would update \.devcontainer\/devcontainer\.json: workspaceMount: /);
    const real = runWithNpxLog(root, ['upgrade', '--root', root]);
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /Updated \.devcontainer\/devcontainer\.json: workspaceMount: .*removed 12 node_modules volumes/);
    const upgraded = parseJsonc(fs.readFileSync(file, 'utf8'), 'x');
    assert.equal(upgraded.workspaceMount, workspaceVolumeMount(volumeSlug(MINIMAL_PROJECT.project.name)));
    assert.ok(upgraded.mounts.includes(HOST_GIT_MOUNT));
    assert.ok(real.stdout.includes('Commit your host work before the next ./adw.sh: the container is recreated and /workspace is cloned from your committed state.'));
    assert.ok(real.stdout.includes('docker volume rm $(docker volume ls -q --filter name=adw-nm-)'));
    assert.ok(fs.existsSync(path.join(root, '.adw', 'outbox', '.gitkeep')));
    const idle = runWithNpxLog(root, ['upgrade', '--root', root]);
    assert.doesNotMatch(idle.stdout, /Updated|Commit your host work/);
  } finally {
    cleanup();
  }
});

test('upgrade does not promise kept logins when they move to a new volume', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { file, text } = seedOldPins(root);
    fs.writeFileSync(file, text.replace('{', '{\n  "workspaceMount": "",'));
    const { stdout } = runWithNpxLog(root, ['upgrade', '--root', root]);
    assert.match(stdout, /The next \.\/adw\.sh recreates the container with the new pins/);
    assert.match(stdout, /Log in once more/);
    assert.doesNotMatch(stdout, /logins and caches on volumes are kept/);
  } finally {
    cleanup();
  }
});

test('upgrade moves the base digest in pinned mode', () => {
  const { root, cleanup } = tmpProject({ ...MINIMAL_PROJECT, container: { updates: 'pinned' } });
  try {
    const { file } = seedOldPins(root);
    const real = runWithNpxLog(root, ['upgrade', '--root', root]);
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /Bumped \.devcontainer\/devcontainer\.json: .*base@sha256:000000000000 → base@sha256:/);
    const after = fs.readFileSync(file, 'utf8');
    assert.ok(!after.includes(OLD_BASE));
    assert.ok(after.includes(JSON.parse(fs.readFileSync(new URL('./config/features.json', import.meta.url), 'utf8')).base));
  } finally {
    cleanup();
  }
});

test('generate, check and upgrade refuse an unknown container.updates value', () => {
  const { root, cleanup } = tmpProject({ ...MINIMAL_PROJECT, container: { updates: 'lastest' } });
  try {
    seedOldPins(root);
    for (const command of ['generate', 'check', 'upgrade']) {
      const { status, stderr } = runCli([command, '--root', root]);
      assert.equal(status, 1, command);
      assert.match(stderr, /\.adw\/project\.json: container\.updates must be "latest" or "pinned" \(got "lastest"\)/, command);
    }
  } finally {
    cleanup();
  }
});

// ---- the old compose setup → Dev Container (`upgrade`; FAKE_DOCKER prints the compose config) ----

const OLD_SH = [
  '#!/bin/sh',
  "# Project-owned; written once by adw init. Runs a command in this project's agent",
  '# container: ./adw.sh [command [args...]] (no command opens bash). See .adw/README.md.',
  'set -eu',
  'docker compose --project-directory . -f .adw/compose.yml run --rm ai-dev-workflow "$@"',
  '',
].join('\n');
const OLD_PS1 = [
  "# Project-owned; written once by adw init. Runs a command in this project's agent",
  '# container: .\\adw.ps1 [command [args...]] (no command opens bash). See .adw/README.md.',
  "$ErrorActionPreference = 'Stop'",
  '',
].join('\r\n');
const OLD_README = '# Agent container\n\nThe container is defined in `.adw/compose.yml`.\n';
const OLD_ENV = 'AGENT_DIND=1\nAGENT_IMAGE=marxx/ai-dev-workflow:node\nCONTEXT7_API_KEY=k\n';

/** An adw ≤ PR-2 project: .adw/compose.yml (+ dind overlay), the old launchers, README and .adw/.env. */
function seedCompose(root, { sh = OLD_SH, ps1 = OLD_PS1 } = {}) {
  const put = (rel, text, mode) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text, mode ? { mode } : undefined);
  };
  put('.adw/compose.yml', 'name: fixture-ai\nservices:\n  ai-dev-workflow: {}\n');
  put('.adw/compose.dind.yml', 'services:\n  docker: {}\n');
  put('.adw/README.md', OLD_README);
  put('.adw/.env', OLD_ENV);
  put('README.md', '# Shop\n\nStart the agent: `docker compose -f .adw/compose.yml run --rm ai-dev-workflow`.\n');
  if (sh !== null) put('adw.sh', sh, 0o755);
  if (ps1 !== null) put('adw.ps1', ps1);
}

/** Every file and directory under `root` with its mode and content; nothing is left out. */
function snapshotTree(root, dir = root, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(root, p);
    const mode = fs.statSync(p).mode.toString(8);
    if (e.isDirectory()) { out[rel] = `dir ${mode}`; snapshotTree(root, p, out); }
    else out[rel] = `${mode} ${fs.readFileSync(p, 'utf8')}`;
  }
  return out;
}

/** `upgrade` with the fake docker logging next to `root`; returns the result plus each docker argv. */
function runUpgrade(root, args = [], env = {}) {
  const log = path.join(root, '..', `${path.basename(root)}-docker.log`);
  fs.rmSync(log, { force: true });
  const result = runCli(['upgrade', ...args, '--root', root], { env: { FAKE_DOCKER_LOG: log, ...env } });
  const docker = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  fs.rmSync(log, { force: true });
  return { ...result, docker };
}

const readRel = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const existsRel = (root, rel) => fs.existsSync(path.join(root, rel));

/** The template fixture plus `privileged: true` on the dev service, which has no Dev Container mapping. */
function unknownConfig(root) {
  const config = JSON.parse(fs.readFileSync(COMPOSE_TEMPLATE_CONFIG, 'utf8'));
  config.services['ai-dev-workflow'].privileged = true;
  const file = path.join(root, '..', `${path.basename(root)}-config.json`);
  fs.writeFileSync(file, JSON.stringify(config));
  return file;
}

test('the dry run of a compose migration, which stops early, still names the .adw/custom files', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root);
    writeCustomRule(root, '.adw/custom');
    const { status, stdout, stderr } = runUpgrade(root, ['--dry-run']);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Would delete \.adw\/custom\/skills\/agent-dev\/append\.md/);
    assert.ok(existsRel(root, '.adw/custom/skills/agent-dev/append.md'));
  } finally {
    cleanup();
  }
});

test('upgrade migrates an image-shape compose project and deletes the old files', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root);
    const { status, stdout, stderr, docker } = runUpgrade(root);
    assert.equal(status, 0, stderr);
    assert.deepEqual(docker, [['compose', '--project-directory', root, '-f', path.join(root, '.adw', 'compose.yml'),
      '-f', path.join(root, '.adw', 'compose.dind.yml'), 'config', '--no-interpolate', '--format', 'json']]);
    const dc = readRel(root, '.devcontainer/devcontainer.json');
    assert.match(dc, /Written by `adw upgrade` from the old compose setup/);
    assert.match(dc, /\/docker-in-docker:/);
    assert.match(dc, /fixture-ai_agent-home,target=\/var\/lib\/adw\/legacy-home/);
    assert.ok(existsRel(root, '.devcontainer/Dockerfile') && existsRel(root, '.devcontainer/certs/.gitkeep'), 'the certificates overlay was active');
    for (const rel of ['.adw/compose.yml', '.adw/compose.dind.yml']) assert.ok(!existsRel(root, rel), `${rel} is deleted`);
    for (const rel of ['adw.sh', 'adw.ps1', '.adw/launch.mjs']) assert.match(readRel(root, rel), /DO NOT EDIT — generated from/, rel);
    assert.match(readRel(root, '.adw/README.md'), /Reopen in Container/);
    const env = readRel(root, '.adw/.env').split('\n');
    assert.match(env[0], /^# AGENT_DIND=1 {2}# obsolete/);
    assert.match(env[1], /^# AGENT_IMAGE=marxx\/ai-dev-workflow:node {2}# obsolete/);
    assert.equal(env[2], 'CONTEXT7_API_KEY=k');
    assert.match(readRel(root, '.gitignore'), /^\.devcontainer\/certs\/\*$/m);
    assert.match(stdout, /Wrote \.devcontainer\/devcontainer\.json/);
    assert.match(stdout, /Replaced \.adw\/README\.md/);
    assert.match(stdout, /Commented out AGENT_DIND, AGENT_IMAGE in \.adw\/\.env/);
    assert.match(stdout, /Deleted \.adw\/compose\.yml/);
    assert.match(stdout, /Deleted adw\.sh \(the launchers are generated now\)/);
    assert.match(stdout, /AGENT_IMAGE is set/);
    assert.match(stdout, /update them by hand:\n {2}- README\.md\n/);
    assert.ok(existsRel(root, '.claude/skills/adw/SKILL.md'), 'generated');
    assert.equal(readRel(root, 'README.md').includes('.adw/compose.yml'), true, 'docs are listed, never edited');
    const check = runCli(['check', '--root', root]);
    assert.equal(check.status, 0, check.stderr);
    assert.doesNotMatch(check.stderr, /pins older/);
  } finally {
    cleanup();
  }
});

test('upgrade --dry-run writes nothing and prints the classification', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root);
    fs.mkdirSync(path.join(root, 'ca'));
    fs.writeFileSync(path.join(root, 'ca', 'corp.crt'), 'PEM');
    const before = snapshotTree(root);
    const { status, stdout, stderr, docker } = runUpgrade(root, ['--dry-run'], { AGENT_CA_DIR: path.join(root, 'ca') });
    assert.equal(status, 0, stderr);
    assert.equal(docker.length, 1);
    assert.match(stdout, /Would copy certificates from AGENT_CA_DIR to \.devcontainer\/certs\//);
    assert.deepEqual(snapshotTree(root), before);
    assert.match(stdout, /Old compose setup \(\.adw\/compose\.yml, \.adw\/compose\.dind\.yml\): image shape, stack generic, docker-in-docker, certificates/);
    assert.match(stdout, /^ {2}standard:\n {4}- services\.docker: the Docker-in-Docker sidecar becomes the docker-in-docker Feature$/m);
    assert.match(stdout, /^ {2}carried: none$/m);
    assert.match(stdout, /^ {2}unknown: none$/m);
    assert.match(stdout, /Would write \.devcontainer\/devcontainer\.json/);
    assert.match(stdout, /Would replace \.adw\/README\.md/);
    assert.match(stdout, /Would comment out AGENT_DIND, AGENT_IMAGE in \.adw\/\.env/);
    assert.match(stdout, /Would delete \.adw\/compose\.yml/);
    assert.match(stdout, /Would delete adw\.sh/);
  } finally {
    cleanup();
  }
});

test('upgrade with an unknown element writes the new files, keeps the old ones and exits 1 with a task list', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root);
    const config = unknownConfig(root);
    const { status, stdout, stderr } = runUpgrade(root, [], { FAKE_DOCKER_CONFIG: config });
    assert.equal(status, 1);
    assert.ok(existsRel(root, '.devcontainer/devcontainer.json'), 'the new files are written');
    assert.match(stdout, /Wrote \.devcontainer\/devcontainer\.json/);
    for (const rel of ['.adw/compose.yml', '.adw/compose.dind.yml']) assert.ok(existsRel(root, rel), `${rel} stays`);
    assert.equal(readRel(root, 'adw.sh'), OLD_SH);
    assert.equal(readRel(root, 'adw.ps1'), OLD_PS1);
    assert.equal(readRel(root, '.adw/.env'), OLD_ENV, 'the old launcher still reads .adw/.env');
    assert.equal(readRel(root, '.adw/README.md'), OLD_README);
    assert.doesNotMatch(stdout, /Commented out|Replaced/);
    assert.match(stderr, /could not be migrated completely: \.adw\/compose\*\.yml, the old launchers, \.adw\/\.env and \.adw\/README\.md stay as they are/);
    assert.doesNotMatch(stderr, /removed with the old root layout/);
    assert.match(stderr, /^ {2}1\. services\.ai-dev-workflow\.privileged: not part of the adw template/m);
    assert.match(stderr, /update them by hand:\n {2}- README\.md\n/);
    assert.match(stderr, /then delete \.adw\/compose\*\.yml and run upgrade again/);
    assert.ok(!existsRel(root, '.claude'), 'nothing is rendered');

    // The next upgrade finds both setups: a conflict that changes nothing and repeats the task list.
    const before = snapshotTree(root);
    const again = runUpgrade(root, [], { FAKE_DOCKER_CONFIG: config });
    assert.equal(again.status, 1);
    assert.match(again.stderr, /\.devcontainer\/devcontainer\.json already exists next to the old compose setup: finish the remaining items, then delete \.adw\/compose\*\.yml and run upgrade again/);
    assert.match(again.stderr, /If \.devcontainer\/devcontainer\.json is not from adw, move it aside and run upgrade again\./);
    assert.match(again.stderr, /^ {2}1\. services\.ai-dev-workflow\.privileged/m);
    assert.deepEqual(snapshotTree(root), before);

    // Once the user deletes the old files, upgrade finishes: the launchers are generated.
    for (const rel of ['.adw/compose.yml', '.adw/compose.dind.yml']) fs.rmSync(path.join(root, rel));
    const done = runUpgrade(root);
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(done.docker, []);
    assert.match(readRel(root, 'adw.sh'), /DO NOT EDIT/);
    // That finishing run retires what only the compose setup read.
    assert.match(done.stdout, /Commented out AGENT_DIND, AGENT_IMAGE in \.adw\/\.env/);
    assert.match(done.stdout, /Replaced \.adw\/README\.md/);
    assert.match(readRel(root, '.adw/.env'), /^# AGENT_DIND=1 {2}# obsolete/);
    assert.match(readRel(root, '.adw/README.md'), /Reopen in Container/);
    const finished = snapshotTree(root);
    const idle = runUpgrade(root);
    assert.equal(idle.status, 0, idle.stderr);
    assert.doesNotMatch(idle.stdout, /Commented out|Replaced/);
    assert.deepEqual(snapshotTree(root), finished);
    fs.rmSync(config);
  } finally {
    cleanup();
  }
});

test('upgrade twice: the second run changes nothing', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root);
    const first = runUpgrade(root);
    assert.equal(first.status, 0, first.stderr);
    const before = snapshotTree(root);
    const second = runUpgrade(root);
    assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(second.docker, [], 'the compose setup is gone, so docker is not asked again');
    assert.deepEqual(snapshotTree(root), before);
  } finally {
    cleanup();
  }
});

test('upgrade reports a docker compose failure and changes nothing', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root);
    const before = snapshotTree(root);
    const { status, stderr } = runUpgrade(root, [], { FAKE_DOCKER_FAIL: '1' });
    assert.equal(status, 1);
    assert.match(stderr, /upgrade failed: docker compose could not read the old setup: .*neither an image nor a build context/s);
    assert.deepEqual(snapshotTree(root), before);
  } finally {
    cleanup();
  }
});

test('generate refuses a project that still has .adw/compose.yml', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root);
    for (const command of ['generate', 'check']) {
      const { status, stderr } = runCli([command, '--root', root]);
      assert.equal(status, 1);
      assert.match(stderr, /Old compose setup found \(\.adw\/compose\.yml\)\. Run adw's `upgrade` command to move it to a Dev Container\./);
    }
    fs.writeFileSync(path.join(root, 'answers.json'), JSON.stringify({ name: 'X', backend: 'file' }));
    const init = runCli(['init', '--answers', path.join(root, 'answers.json'), '--root', root]);
    assert.equal(init.status, 1);
    assert.match(init.stderr, /init failed: Old compose setup found/);
    assert.ok(!existsRel(root, '.claude'), 'nothing is written');
  } finally {
    cleanup();
  }
});

test('the old root layout chain: ai-dev.sh + compose.ai-dev.yml → .adw → Dev Container in one upgrade', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    seedOldLayout(root);
    fs.writeFileSync(path.join(root, 'compose.ai-dev.yml'), 'name: fixture-ai\n');
    fs.writeFileSync(path.join(root, 'compose.ai-dev.dind.yml'), 'services: {}\n');
    fs.writeFileSync(path.join(root, '.env.ai-dev'), 'AGENT_DIND=1\n');
    const { status, stdout, stderr, docker } = runUpgrade(root);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Moved compose\.ai-dev\.yml → \.adw\/compose\.yml/);
    assert.match(stdout, /Deleted ai-dev\.sh/);
    assert.equal(docker.length, 1);
    assert.deepEqual(docker[0].filter((a) => a.endsWith('.yml')), [path.join(root, '.adw', 'compose.yml'), path.join(root, '.adw', 'compose.dind.yml')]);
    for (const rel of ['ai-dev.sh', 'compose.ai-dev.yml', '.adw/compose.yml', '.adw/compose.dind.yml', 'AI-DEV.md']) assert.ok(!existsRel(root, rel), rel);
    assert.ok(existsRel(root, '.devcontainer/devcontainer.json'));
    assert.match(readRel(root, 'adw.sh'), /DO NOT EDIT/);
    assert.doesNotMatch(stdout, /README\.md is yours/, 'the README migrateLayout rendered is already current');
    assert.equal(runCli(['check', '--root', root]).status, 0);
  } finally {
    cleanup();
  }
});

test('the old root layout with a partial compose migration says the root launcher is gone and how to start meanwhile', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    seedOldLayout(root);
    fs.writeFileSync(path.join(root, 'compose.ai-dev.yml'), 'name: fixture-ai\n');
    const config = unknownConfig(root);
    const { status, stderr } = runUpgrade(root, [], { FAKE_DOCKER_CONFIG: config });
    fs.rmSync(config);
    assert.equal(status, 1);
    assert.ok(existsRel(root, '.adw/compose.yml') && !existsRel(root, 'ai-dev.sh'));
    assert.match(stderr, /could not be migrated completely: \.adw\/compose\*\.yml and \.adw\/\.env stay as they are; the new files above are written\./);
    assert.match(stderr, /ai-dev\.sh was removed with the old root layout \(it named the root compose files\); until you finish, start the old setup with: PROJECT_ROOT="\$PWD" docker compose --project-directory \. -f \.adw\/compose\.yml run --rm ai-dev-workflow/);
    assert.doesNotMatch(stderr, /the old launchers/);
  } finally {
    cleanup();
  }
});

test('the generated adw.sh replaces the old project-owned one after a migration', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root, { ps1: null });
    const { status, stdout, stderr } = runUpgrade(root);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Deleted adw\.sh \(the launchers are generated now\)/);
    const sh = readRel(root, 'adw.sh');
    assert.match(sh, /^#!\/bin\/sh\n# DO NOT EDIT — generated from /);
    assert.match(sh, /\.adw\/launch\.mjs/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(root, 'adw.sh')).mode & 0o777, 0o755);
  } finally {
    cleanup();
  }
});

test('the old project-owned adw.ps1 (marker in line 1) is deleted too', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root, { sh: null });
    const { status, stdout, stderr } = runUpgrade(root);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Deleted adw\.ps1 \(the launchers are generated now\)/);
    assert.doesNotMatch(stdout, /Deleted adw\.sh/);
    assert.match(readRel(root, 'adw.ps1'), /^# DO NOT EDIT — generated from /);
  } finally {
    cleanup();
  }
});

const OWN_SH = '#!/bin/sh\n# my own launcher\nexec docker compose run ai-dev-workflow "$@"\n';

test('upgrade keeps a launcher of the user\'s own as <file>.orig before the generated one replaces it', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root, { sh: OWN_SH, ps1: null });
    const { status, stdout, stderr } = runUpgrade(root);
    assert.equal(status, 0, stderr);
    assert.doesNotMatch(stdout, /Deleted adw\.sh/);
    assert.match(stdout, /adw\.sh was yours; kept as adw\.sh\.orig, the generated launcher replaces it/);
    assert.equal(readRel(root, 'adw.sh.orig'), OWN_SH);
    assert.match(readRel(root, 'adw.sh'), /DO NOT EDIT/);
  } finally {
    cleanup();
  }
});

test('upgrade stops before writing anything when a launcher of the user\'s own has a <file>.orig already', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedCompose(root, { sh: OWN_SH, ps1: null });
    fs.writeFileSync(path.join(root, 'adw.sh.orig'), 'older\n');
    const before = snapshotTree(root);
    const { status, stderr, docker } = runUpgrade(root);
    assert.equal(status, 1);
    assert.match(stderr, /adw\.sh is yours and adw\.sh\.orig exists too: move one of them aside/);
    assert.deepEqual(docker, []);
    assert.deepEqual(snapshotTree(root), before);
  } finally {
    cleanup();
  }
});

test('upgrade without a compose setup keeps a launcher of the user\'s own as <file>.orig', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedOldPins(root);
    fs.writeFileSync(path.join(root, 'adw.ps1'), '# mine\r\n');
    const { status, stdout, stderr } = runUpgrade(root);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /adw\.ps1 was yours; kept as adw\.ps1\.orig/);
    assert.equal(readRel(root, 'adw.ps1.orig'), '# mine\r\n');
    assert.match(readRel(root, 'adw.ps1'), /DO NOT EDIT/);
  } finally {
    cleanup();
  }
});

test('generate keeps a launcher of the user\'s own as <file>.orig; a <file>.orig already there stops it', () => {
  const { root, cleanup } = tmpProject();
  try {
    seedOldPins(root);
    fs.writeFileSync(path.join(root, 'adw.sh'), OWN_SH);
    const first = runCli(['generate', '--root', root]);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /adw\.sh was yours; kept as adw\.sh\.orig, the generated launcher replaces it/);
    assert.equal(readRel(root, 'adw.sh.orig'), OWN_SH);
    assert.doesNotMatch(runCli(['generate', '--root', root]).stdout, /was yours/, 'the generated launcher is adw\'s');
    fs.writeFileSync(path.join(root, 'adw.sh'), OWN_SH);
    fs.rmSync(path.join(root, '.claude'), { recursive: true });
    const clash = runCli(['generate', '--root', root]);
    assert.equal(clash.status, 1);
    assert.match(clash.stderr, /adw\.sh is yours and adw\.sh\.orig exists too/);
    assert.equal(readRel(root, 'adw.sh'), OWN_SH);
    assert.ok(!existsRel(root, '.claude'), 'nothing is written');
    assert.equal(runCli(['check', '--root', root]).status, 1, 'check reports the drift as before');
  } finally {
    cleanup();
  }
});

test('refresh in pinned mode prints the pinned note and exits 0', () => {
  const { root, cleanup } = tmpProject({ ...MINIMAL_PROJECT, container: { updates: 'pinned' } });
  try {
    const { status, stdout, stderr } = runCli(['refresh', '--root', root]);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /container\.updates is "pinned": versions move with upgrade or your own bot\./);
  } finally {
    cleanup();
  }
});

test('refresh without a devcontainer.json exits 1', () => {
  const { root, cleanup } = tmpProject();
  try {
    const { status, stderr } = runCli(['refresh', '--root', root]);
    assert.equal(status, 1);
    assert.match(stderr, /devcontainer\.json/);
  } finally {
    cleanup();
  }
});

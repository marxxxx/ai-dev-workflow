// In-process tests for the render pipeline and config merge — importing the functions directly
// (fast, and they assert internal invariants the CLI can't easily observe).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_FILE, CUSTOM_DIR, DEVCONTAINER_FILE, LAUNCHERS } from './constants.mjs';
import { renderAll, loadConfig } from '../generate.mjs';
import { screenshotsDir } from './config.mjs';
import { writeAll, writeSelected, checkAll, addOutput, partitionOutputs, removeUnselected, unselectedReason } from './pipeline.mjs';
import { makeTmpRoot, tmpProject } from '../test-helpers.mjs';

function writeProject(root, config) {
  fs.mkdirSync(path.join(root, '.adw'), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_FILE), JSON.stringify(config, null, 2) + '\n');
}

test('renderAll produces a set of unique output paths (file backend)', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    assert.ok(outputs.length > 0);
    const paths = outputs.map((o) => o.path);
    assert.equal(paths.length, new Set(paths).size, 'output paths must be unique');
    // The ticketing include path is a config string (forward slashes), not a path.join result.
    assert.ok(paths.includes('.agents/includes/ticketing.md'));
  } finally {
    cleanup();
  }
});

test('azure-devops backend emits .mcp.json with the pinned ADO server', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'ADO' },
      repository: { slug: 'ado' },
      ticketing: {
        backend: 'azure-devops',
        azureDevOps: {
          organization: 'acme', project: 'widgets', featureType: 'Issue', bugType: 'Issue',
          processTemplate: 'basic', stateMapping: {},
        },
      },
      git: { prTarget: 'main' },
    });
    const outputs = renderAll(root);
    const mcp = outputs.find((o) => o.path === '.mcp.json');
    assert.ok(mcp, '.mcp.json should be produced for azure-devops');
    assert.match(mcp.content, /@azure-devops\/mcp@2/, 'the ADO MCP server must be pinned to a major');
  } finally {
    cleanup();
  }
});

const ADW_PATHS = [
  path.join('.claude', 'skills', 'adw', 'SKILL.md'),
  path.join('.agents', 'skills', 'adw', 'SKILL.md'),
  path.join('.agents', 'skills', 'adw', 'agents', 'openai.yaml'),
  path.join('.opencode', 'skills', 'adw', 'SKILL.md'),
];

const ADR_PATHS = [
  path.join('.claude', 'skills', 'adr', 'SKILL.md'),
  path.join('.agents', 'skills', 'adr', 'SKILL.md'),
  path.join('.agents', 'skills', 'adr', 'agents', 'openai.yaml'),
  path.join('.opencode', 'skills', 'adr', 'SKILL.md'),
];

const ARCHITECTURE_PATHS = [
  path.join('.claude', 'skills', 'architecture', 'SKILL.md'),
  path.join('.agents', 'skills', 'architecture', 'SKILL.md'),
  path.join('.agents', 'skills', 'architecture', 'agents', 'openai.yaml'),
  path.join('.opencode', 'skills', 'architecture', 'SKILL.md'),
];

test('renderAll emits only the adw, adr and architecture skills plus the ticketing and cost includes', () => {
  const { root, cleanup } = tmpProject();
  try {
    const paths = renderAll(root).map((o) => o.path).sort();
    assert.deepEqual(paths, [...ADW_PATHS, ...ADR_PATHS, ...ARCHITECTURE_PATHS, '.agents/includes/cost.md', '.agents/includes/ticketing.md'].sort());
  } finally {
    cleanup();
  }
});

test('the workflow skill is named adw, triggered by /adw or $adw, and nothing is named agent-dev', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    assert.deepEqual(outputs.filter((o) => o.path.includes('agent-dev')).map((o) => o.path), []);
    const skill = outputs.find((o) => o.path === path.join('.claude', 'skills', 'adw', 'SKILL.md')).content;
    assert.match(skill, /^name: adw$/m);
    assert.match(skill, /^description: .*\/adw or \$adw/m);
    const yaml = outputs.find((o) => o.path === path.join('.agents', 'skills', 'adw', 'agents', 'openai.yaml')).content;
    assert.match(yaml, /\$adw/);
    assert.doesNotMatch(yaml, /agent-dev|Agent Dev/);
  } finally {
    cleanup();
  }
});

test('every output carries a one-line banner naming the adw package version, not its source paths', () => {
  const { root, cleanup } = tmpProject();
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    const banner = `DO NOT EDIT — generated from ${pkg.name}@${pkg.version}`;
    for (const { path: p, content } of renderAll(root)) {
      const lines = content.split('\n');
      const i = lines.findIndex((l) => l.includes('DO NOT EDIT'));
      assert.equal(lines[i], /\.(toml|yaml)$/.test(p) ? `# ${banner}` : `<!-- ${banner} -->`, p);
      if (p.endsWith('.md')) assert.notEqual(lines[i + 1], '', `${p}: no blank line after the banner`);
      assert.doesNotMatch(content, /agent-src|generate\.mjs/, p);
    }
  } finally {
    cleanup();
  }
});

test('adw settles architecture decisions and records them with the adr skill', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    for (const p of ADW_PATHS.filter((p) => p.endsWith('SKILL.md'))) {
      const body = outputs.find((o) => o.path === p).content;
      assert.match(body, /\*\*Approaches compared\*\* — read the project's architecture decision records/);
      assert.match(body, /\*\*Scope agreed: architecture decision\?\*\*/);
      assert.match(body, /record it now with\s+the `adr` skill/);
      assert.match(body.replace(/\s+/g, ' '), /add, remove or change a container \(a separately running unit\), an external system it talks to, or a module or a dependency between modules/);
      assert.match(body, /`architecture` skill/);
      assert.match(body, /`docs\/architecture\/README\.md`\s+exists[^.]*`update`/);
      assert.match(body, /otherwise\s+`init`/);
      assert.match(body, /never touches\s+`docs\/architecture\/`/);
      assert.match(body, /\*\*Decisions\*\*\n- <an ADR this change adds or supersedes, or none>/);
      assert.match(body, /Never change the context or decision of an accepted ADR/);
    }
  } finally {
    cleanup();
  }
});

test('adr marks unsourced reasons of a backfill, follows the project convention and never links a spec', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    for (const p of ADR_PATHS.filter((p) => p.endsWith('SKILL.md'))) {
      const body = outputs.find((o) => o.path === p).content;
      assert.match(body, /\nname: adr\n/);
      assert.match(body, /an ADR never links one/, `${p}: specs and plans are not records`);
      assert.match(body, /`\(inferred — confirm\)`/, `${p}: unsourced reasons are marked`);
      assert.match(body, /Follow the project's convention/, `${p}: convention first`);
      assert.match(body, /Superseded by ADR-NNNN/);
      assert.match(body, /Separate items are bullets, one per line/, `${p}: lists are bullets, not run-on lines`);
      assert.match(body, /\n## Evidence\n- /, `${p}: evidence is a bullet list`);
      assert.doesNotMatch(body, /\{\{.*?\}\}/);
    }
  } finally {
    cleanup();
  }
});

test('architecture keeps sourced diagrams in docs/architecture with init, update and a read-only check', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    for (const p of ARCHITECTURE_PATHS.filter((p) => p.endsWith('SKILL.md'))) {
      const body = outputs.find((o) => o.path === p).content;
      assert.match(body, /\nname: architecture\n/);
      assert.match(body, /`docs\/architecture\/README\.md` — a short intro and an index/);
      assert.match(body, /holds no diagrams/, `${p}: the README is only the entry point`);
      assert.match(body, /`docs\/architecture\/diagrams\/` — every diagram/, `${p}: all diagrams share one folder`);
      for (const view of ['context', 'containers', 'deployment']) {
        assert.match(body, new RegExp(`\`${view}\\.md\` — `), `${p}: the C4 ${view} view has its own file`);
      }
      assert.match(body, /\bC4\b/);
      assert.match(body, /tests excluded/, `${p}: test imports are no dependencies`);
      assert.match(body, /Composition roots/, `${p}: app module and main are no modules`);
      assert.match(body, /never red/, `${p}: cluster arrows are never red`);
      assert.match(body.replace(/\s+/g, ' '), /sourced to the user is reported only where the code contradicts it/);
      assert.match(body.replace(/\s+/g, ' '), /no project rule states a direction/, `${p}: red edges are deterministic`);
      assert.match(body, /`%% source: inferred — confirm`/, `${p}: unconfirmed facts are marked`);
      assert.match(body, /until the user approves/, `${p}: no question limit`);
      assert.match(body, /about 15 nodes/i);
      assert.match(body, /a guide, not a limit/, `${p}: the node count is a recommendation`);
      assert.match(body, /child diagrams? that drill into/, `${p}: large systems get drill-down diagrams`);
      assert.match(body, /namespace/, `${p}: a .NET namespace is a module`);
      assert.match(body, /\*\*`check`\*\*[^\n]*never writes/i, `${p}: check is read-only`);
      assert.doesNotMatch(body, /\{\{.*?\}\}/);
    }
  } finally {
    cleanup();
  }
});

test('adw enters the superpowers workflow and defers ticketing and cost to the includes', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    for (const p of ADW_PATHS.filter((p) => p.endsWith('SKILL.md'))) {
      const body = outputs.find((o) => o.path === p).content;
      assert.match(body, /superpowers `brainstorming` skill/, `${p} must enter the workflow via brainstorming`);
      // OpenCode 2 resolves skills by bare id only, so `superpowers:<skill>` would fail there.
      assert.doesNotMatch(body, /superpowers:[\w-]+/, `${p} must name skills by bare id`);
      const entrySkills = ['brainstorming', 'writing-plans'];
      const named = [...body.matchAll(/superpowers `([\w-]+)` skill/g)].map((m) => m[1]);
      assert.deepEqual(named.filter((s) => !entrySkills.includes(s)), [],
        `${p} must name only entry skills, not restate superpowers' internal chain`);
      assert.match(body, /\.agents\/includes\/ticketing\.md/);
      assert.match(body, /\.agents\/includes\/cost\.md/);
      assert.match(body, /Implementation Summary/);
      assert.match(body, /partial/i, 'failed or interrupted runs offer a partial cost summary');
      assert.match(body, /draft pull request/i, 'a finished run hands off through a draft PR');
      assert.match(body, /`<number>_<short_title_slug>`/, 'branch name derives from the ticket');
      assert.match(body, /`<number>: <short title>`/, 'PR title derives from the ticket');
      assert.match(body, /create a ticket/i, 'without a ticket, offer to create one');
      assert.match(body, /post with the include's commands as\s+`Approved Spec` comments/i, 'the agreed scope goes onto the ticket as comments');
      assert.doesNotMatch(body, /attach|Approved Plan/i, 'no attachments, and the plan stays in the repo');
      assert.doesNotMatch(body, /\{\{.*?\}\}/);
    }
  } finally {
    cleanup();
  }
});

test('the cost include totals the unified ccusage report over a time window, including partial runs', () => {
  const { root, cleanup } = tmpProject();
  try {
    const cost = renderAll(root).find((o) => o.path === '.agents/includes/cost.md').content;
    assert.match(cost, /ccusage@20 session --json --since/, 'one pinned, harness-agnostic command');
    assert.doesNotMatch(cost, /ccusage@latest|ccusage (claude|codex|opencode) /, 'no floating version, no per-harness commands');
    assert.match(cost, /metadata\.lastActivity/);
    assert.match(cost, /unpricedModels/, 'unpriced models must be named, not reported as $0');
    assert.match(cost, /Cost Summary/);
    assert.match(cost, /partial/i);
    assert.doesNotMatch(cost, /ledger|Developer Journal|code-review|qa-engineer/i, 'no ledger or per-role breakdown');
    assert.doesNotMatch(cost, /\{\{.*?\}\}/);
  } finally {
    cleanup();
  }
});

const BACKENDS = {
  file: {
    project: {
      project: { name: 'File Demo' },
      repository: { slug: 'me/file-demo' },
      ticketing: { backend: 'file', file: { dir: '.tickets/issues', metadataFile: '.tickets/metadata.json' } },
      git: { prTarget: 'main' },
    },
    review: /status: review/,
    draft: /gh pr create --draft/,
    create: /next_id/,
    spec: /## Approved Spec\n<summary and views \(or the agreements\)>\nBODY_EOF/,
  },
  github: {
    project: {
      project: { name: 'GH Demo' },
      repository: { slug: 'me/gh-demo' },
      ticketing: { backend: 'github' },
      git: { prTarget: 'main' },
    },
    review: /status:review/,
    draft: /gh pr create --draft/,
    create: /gh issue create/,
    spec: /## Post the spec[\s\S]*gh issue comment[\s\S]*## Approved Spec\n\n<summary and views>/,
  },
  gitea: {
    project: {
      project: { name: 'Gitea Demo' },
      repository: { slug: 'me/gitea-demo' },
      ticketing: { backend: 'gitea', gitea: { login: 'myserver' } },
      git: { prTarget: 'main' },
    },
    review: /status:review/,
    draft: /--title "WIP: /,
    create: /tea issues create/,
    spec: /## Post the spec[\s\S]*## Approved Spec\n\n<summary and views>[\s\S]*tea comments add/,
  },
  'azure-devops': {
    project: {
      project: { name: 'ADO Demo' },
      repository: { slug: 'ado-repo' },
      ticketing: { backend: 'azure-devops', azureDevOps: { organization: 'contoso', project: 'widgets' } },
      git: { prTarget: 'main' },
    },
    review: /status:review/,
    draft: /--draft true/,
    create: /wit_work_item_write\(action: "create"/,
    spec: /## Post the spec[\s\S]*wit_work_item_comment_write[\s\S]*## Approved Spec\\n\\n<summary and views>/,
  },
};

for (const [backend, spec] of Object.entries(BACKENDS)) {
  test(`${backend} ticketing include is slim: read, comment, in-progress/review, PR — no journal or templates`, () => {
    const { root, cleanup } = makeTmpRoot();
    try {
      writeProject(root, spec.project);
      const include = renderAll(root).find((o) => o.path === '.agents/includes/ticketing.md');
      assert.ok(include, `the ticketing include should be produced for ${backend}`);
      assert.match(include.content, spec.review, 'the include must show the move to review');
      assert.match(include.content, /## Pull Requests/);
      assert.match(include.content, spec.draft, 'finished work is handed off as a draft PR');
      assert.match(include.content, spec.create, 'the include must show how to create a ticket');
      assert.match(include.content, /## Post the spec/);
      assert.match(include.content, spec.spec, 'the include must show how the spec is posted as a comment');
      assert.doesNotMatch(include.content, /"rel": "AttachedFile"|--resource attachments|<details>/, 'the spec is a readable comment, not an attachment');
      assert.doesNotMatch(include.content, /Upstream|feat\//, 'naming derives from the ticket itself, not an upstream reference or pattern');
      assert.doesNotMatch(include.content, /Journal|Issue Body Templates|Work Item Body Templates|acceptance-test|Developer Handoff/);
      assert.doesNotMatch(include.content, /\{\{.*?\}\}/, 'include must fully resolve');
      assert.ok(include.content.length < 6000, `${backend} include should stay small (${include.content.length} bytes)`);
    } finally {
      cleanup();
    }
  });
}

test('azure-devops backend emits Codex project-local ADO MCP config', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'ADO' },
      repository: { slug: 'ado' },
      ticketing: {
        backend: 'azure-devops',
        azureDevOps: {
          organization: 'acme', project: 'widgets', featureType: 'Issue', bugType: 'Issue',
          processTemplate: 'basic', stateMapping: {},
        },
      },
      git: { prTarget: 'main' },
    });

    const outputs = renderAll(root);
    const codexConfig = outputs.find((o) => o.path === path.join('.codex', 'config.toml'));
    assert.ok(codexConfig, '.codex/config.toml should be produced for azure-devops');
    assert.match(codexConfig.content, /# BEGIN ai-dev-workflow managed mcp_servers\.ado/);
    assert.match(codexConfig.content, /\[mcp_servers\.ado\]/);
    assert.match(codexConfig.content, /command = "npx"/);
    assert.match(codexConfig.content, /args = \["-y", "@azure-devops\/mcp@2", "acme", "-d", "core", "work", "work-items"\]/);
    assert.match(codexConfig.content, /# END ai-dev-workflow managed mcp_servers\.ado/);
  } finally {
    cleanup();
  }
});

test('azure-devops Codex MCP config preserves unrelated TOML and replaces ado only', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'ADO' },
      repository: { slug: 'ado' },
      ticketing: {
        backend: 'azure-devops',
        azureDevOps: {
          organization: 'new-org', project: 'widgets', featureType: 'Issue', bugType: 'Issue',
          processTemplate: 'basic', stateMapping: {},
        },
      },
      git: { prTarget: 'main' },
    });

    const codexDir = path.join(root, '.codex');
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(path.join(codexDir, 'config.toml'), [
      'model = "gpt-5-codex"',
      '',
      '[mcp_servers.context7]',
      'url = "https://mcp.context7.com/mcp"',
      '',
      '[mcp_servers.ado]',
      'command = "old-command"',
      'args = ["old-org"]',
      '',
      '[profiles.default]',
      'approval_policy = "on-request"',
      '',
    ].join('\n'));

    const outputs = renderAll(root);
    const codexConfig = outputs.find((o) => o.path === path.join('.codex', 'config.toml'));
    assert.ok(codexConfig);
    assert.match(codexConfig.content, /model = "gpt-5-codex"/);
    assert.match(codexConfig.content, /\[mcp_servers\.context7\]\nurl = "https:\/\/mcp\.context7\.com\/mcp"/);
    assert.match(codexConfig.content, /\[profiles\.default\]\napproval_policy = "on-request"/);
    assert.doesNotMatch(codexConfig.content, /old-command/);
    assert.doesNotMatch(codexConfig.content, /old-org/);
    assert.match(codexConfig.content, /"new-org"/);
  } finally {
    cleanup();
  }
});

test('renderAll throws when azure-devops lacks an organization', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'ADO' },
      repository: { slug: 'ado' },
      ticketing: { backend: 'azure-devops', azureDevOps: { project: 'widgets' } },
      git: { prTarget: 'main' },
    });
    assert.throws(() => renderAll(root), /organization is required/);
  } finally {
    cleanup();
  }
});

test('loadConfig merges package workflow + includePath over the project file', () => {
  const { root, cleanup } = tmpProject();
  try {
    const cfg = loadConfig(root);
    // project-owned
    assert.equal(cfg.ticketing.backend, 'file');
    assert.equal(cfg.project.name, 'Test Project');
    // package-owned (from agent-src/config/ai-workflow.json)
    assert.ok(cfg.workflow, 'workflow states/artifacts come from the package');
    assert.equal(cfg.ticketing.includePath, '.agents/includes/ticketing.md');
    assert.equal(cfg.cost.includePath, '.agents/includes/cost.md');
    assert.ok(!('app' in cfg) && !('handoff' in cfg), 'the e2e and handoff includes are retired');
    assert.deepEqual(cfg.workflow.states.map((s) => s.id), ['new', 'in-progress', 'review']);
  } finally {
    cleanup();
  }
});

test('loadConfig returns package-only config when .adw/project.json is absent', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const cfg = loadConfig(root);
    assert.ok(cfg.workflow);
    assert.equal(cfg.ticketing.includePath, '.agents/includes/ticketing.md');
    assert.ok(!cfg.project, 'no project identity without .adw/project.json');
  } finally {
    cleanup();
  }
});

// ---------------------------------------------------------------------------
// Project-level customization via .adw/custom/{agents,skills}/<name>/.
// ---------------------------------------------------------------------------

/** Write a file under .adw/custom/<rel>, creating parent dirs. */
function writeCustom(root, rel, content) {
  const abs = path.join(root, CUSTOM_DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

const ADW_SKILL = path.join('.claude', 'skills', 'adw', 'SKILL.md');

test('.adw/custom append.md is appended after the package body with tokens resolved', () => {
  const { root, cleanup } = tmpProject();
  try {
    writeCustom(root, 'skills/adw/append.md', '## House rules\nAlways lint for {{project.name}}.\n');
    const dev = renderAll(root).find((o) => o.path === ADW_SKILL);
    // Package prose still present…
    assert.match(dev.content, /superpowers `brainstorming` skill/);
    // …and the fragment is appended, with {{project.name}} resolved from MINIMAL_PROJECT.
    assert.match(dev.content, /## House rules\nAlways lint for Test Project\./);
    assert.doesNotMatch(dev.content, /\{\{.*?\}\}/);
    // Banner now points at both sources.
    assert.match(dev.content, /<!-- DO NOT EDIT — generated from @strobl_dev\/adw@\d+\.\d+\.\d+\S* \+ \.adw\/custom\/skills\/adw -->/);
  } finally {
    cleanup();
  }
});

test('.adw/custom body.md fully overrides the package body', () => {
  const { root, cleanup } = tmpProject();
  try {
    writeCustom(root, 'skills/adw/body.md', 'Custom adw for {{project.name}} only.\n');
    const dev = renderAll(root).find((o) => o.path === ADW_SKILL);
    assert.match(dev.content, /Custom adw for Test Project only\./);
    assert.doesNotMatch(dev.content, /superpowers `brainstorming` skill/, 'package body must be gone');
    assert.doesNotMatch(dev.content, /\{\{.*?\}\}/);
  } finally {
    cleanup();
  }
});

test('.adw/custom override and append combine (override is the base, append follows)', () => {
  const { root, cleanup } = tmpProject();
  try {
    writeCustom(root, 'skills/adw/body.md', 'BASE override.\n');
    writeCustom(root, 'skills/adw/append.md', 'EXTRA appended.\n');
    const dev = renderAll(root).find((o) => o.path === ADW_SKILL);
    // A blank-line separator sits between base and fragment (same as the overlay append).
    assert.match(dev.content, /BASE override\.\n\nEXTRA appended\./);
    assert.doesNotMatch(dev.content, /superpowers `brainstorming` skill/);
  } finally {
    cleanup();
  }
});

test('an unresolved token in an .adw/custom file throws through the pipeline guard', () => {
  const { root, cleanup } = tmpProject();
  try {
    writeCustom(root, 'skills/adw/append.md', 'Uses {{nope}}.\n');
    assert.throws(() => renderAll(root), /no matching token/);
  } finally {
    cleanup();
  }
});

test('no .adw/custom dir is a no-op: output identical to package-only render', () => {
  const a = tmpProject();
  const b = tmpProject();
  try {
    const bare = renderAll(a.root).find((o) => o.path === ADW_SKILL).content;
    writeCustom(b.root, 'skills/adw/append.md', 'x\n');
    fs.rmSync(path.join(b.root, CUSTOM_DIR), { recursive: true, force: true });
    const removed = renderAll(b.root).find((o) => o.path === ADW_SKILL).content;
    assert.equal(removed, bare, 'removing .adw/custom returns to package defaults');
    assert.doesNotMatch(bare, /\.adw\/custom/);
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

test('gitea backend renders the tea-driven ticketing include with the login substituted', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'Gitea Demo' },
      repository: { slug: 'me/gitea-demo' },
      ticketing: { backend: 'gitea', gitea: { login: 'myserver' } },
      git: { prTarget: 'main' },
    });
    const outputs = renderAll(root);
    const include = outputs.find((o) => o.path === '.agents/includes/ticketing.md');
    assert.ok(include, 'the ticketing include should be produced for gitea');
    assert.match(include.content, /tea issues --login/, 'commands should be driven by the tea CLI');
    assert.match(include.content, /--login "myserver"/, 'the configured tea login should be substituted');
    assert.match(include.content, /status:new/, 'gitea statuses are labels, like GitHub');
    assert.doesNotMatch(include.content, /\bgh issue\b/, 'no leftover gh commands from the GitHub include');
  } finally {
    cleanup();
  }
});

test('renderAll throws when gitea lacks a login', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'Gitea Demo' },
      repository: { slug: 'me/gitea-demo' },
      ticketing: { backend: 'gitea' },
      git: { prTarget: 'main' },
    });
    assert.throws(() => renderAll(root), /ticketing\.gitea\.login is required/);
  } finally {
    cleanup();
  }
});

test('a gitea login containing a space stays one shell argument in the rendered commands', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'Gitea Demo' },
      repository: { slug: 'me/gitea-demo' },
      // `tea login add` happily accepts spaces in a profile name, and real installs have them.
      ticketing: { backend: 'gitea', gitea: { login: 'gitea ki' } },
      git: { prTarget: 'main' },
    });
    const include = renderAll(root).find((o) => o.path === '.agents/includes/ticketing.md');
    const bare = include.content.match(/--login (?!")\S*/g) || [];
    assert.deepEqual(bare, [], `every --login value must be quoted, found: ${bare.join(', ')}`);
    assert.match(include.content, /--login "gitea ki"/);
  } finally {
    cleanup();
  }
});

test('generate writes the launchers and check reports a stale one', () => {
  const { root, cleanup } = tmpProject();
  try {
    fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{}');
    const log = console.log;
    const err = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      writeAll(renderAll(root), root);
      assert.equal(fs.statSync(path.join(root, LAUNCHERS.sh)).mode & 0o111, 0o111);
      assert.equal(checkAll(renderAll(root), root), 0);
      fs.appendFileSync(path.join(root, LAUNCHERS.mjs), '// edited\n');
      assert.equal(checkAll(renderAll(root), root), 1);
    } finally { console.log = log; console.error = err; }
  } finally { cleanup(); }
});

const ADO_CONFIG = {
  project: { name: 'ADO' },
  repository: { slug: 'ado' },
  ticketing: {
    backend: 'azure-devops',
    azureDevOps: {
      organization: 'acme', project: 'widgets', featureType: 'Issue', bugType: 'Issue',
      processTemplate: 'basic', stateMapping: {},
    },
  },
  git: { prTarget: 'main' },
};

const VIBE_TOML = path.join('.vibe', 'config.toml');
const VIBE_BLOCK = [
  '# BEGIN ai-dev-workflow managed mcp_servers ado',
  '[[mcp_servers]]',
  'name = "ado"',
  'transport = "stdio"',
  'command = "npx"',
  'args = ["-y", "@azure-devops/mcp@2", "acme", "-d", "core", "work", "work-items"]',
  '# END ai-dev-workflow managed mcp_servers ado',
].join('\n');

test('azure-devops backend emits the Vibe ado MCP block owned by vibe', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    const out = renderAll(root).find((o) => o.path === VIBE_TOML);
    assert.ok(out, '.vibe/config.toml should be produced');
    assert.deepEqual(out.owners, ['vibe']);
    assert.equal(out.merged, true);
    assert.equal(out.content, VIBE_BLOCK + '\n');
    assert.equal(out.note, undefined);
  } finally { cleanup(); }
});

test('Vibe ado block keeps the user\'s config and replaces only its own block', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    const user = ['active_model = "x"', '# my servers', '[[mcp_servers]]', 'name = "context7"', 'transport = "http"', 'url = "https://example.test/mcp"'].join('\n');
    const old = VIBE_BLOCK.replace('"acme"', '"old-org"');
    fs.mkdirSync(path.join(root, '.vibe'));
    fs.writeFileSync(path.join(root, VIBE_TOML), `${user}\n\n${old}\n\n[tools.bash]\npermission = "ask"\n`);
    const out = renderAll(root).find((o) => o.path === VIBE_TOML);
    assert.equal(out.content, `${user}\n\n${VIBE_BLOCK}\n\n[tools.bash]\npermission = "ask"\n`, 'replaced in place');
    assert.equal(out.note, undefined);
  } finally { cleanup(); }
});

test('Vibe ado block replaced in place keeps lines the user appended to adw\'s server', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    const old = VIBE_BLOCK.replace('"acme"', '"old-org"');
    const tail = '[mcp_servers.env]\nAZURE_DEVOPS_PAT = "x"\n\n[[mcp_servers]]\nname = "gh"\ntransport = "stdio"\ncommand = "gh-mcp"\n';
    fs.mkdirSync(path.join(root, '.vibe'));
    fs.writeFileSync(path.join(root, VIBE_TOML), `${old}\n${tail}`);
    assert.equal(renderAll(root).find((o) => o.path === VIBE_TOML).content, `${VIBE_BLOCK}\n${tail}`);
  } finally { cleanup(); }
});

test('a static mcp_servers definition is left alone and reported, never made invalid TOML', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    fs.mkdirSync(path.join(root, '.vibe'));
    for (const user of [
      'active_model = "x"\nmcp_servers = [{ name = "gh", transport = "stdio", command = "gh-mcp" }]\n',
      '[mcp_servers.gh]\ntransport = "stdio"\n',
      '[mcp_servers]\n',
    ]) {
      fs.writeFileSync(path.join(root, VIBE_TOML), user);
      const out = renderAll(root).find((o) => o.path === VIBE_TOML);
      assert.equal(out.content, user, user);
      assert.match(out.note, /\.vibe\/config\.toml defines mcp_servers without \[\[mcp_servers\]\] tables/);
    }
    fs.writeFileSync(path.join(root, VIBE_TOML), '[agents]\nmcp_servers = ["a"]\n');
    assert.equal(renderAll(root).find((o) => o.path === VIBE_TOML).note, undefined, 'a key of another table');
  } finally { cleanup(); }
});

test('a managed ado block without its END marker leaves the Codex and Vibe config unchanged and is reported', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    fs.mkdirSync(path.join(root, '.vibe'));
    fs.mkdirSync(path.join(root, '.codex'));
    const vibe = `${VIBE_BLOCK.split('\n').slice(0, -1).join('\n')}\n\n[[mcp_servers]]\nname = "mine"\n\n[tools.bash]\npermission = "ask"\n`;
    const codex = '# BEGIN ai-dev-workflow managed mcp_servers.ado\n[mcp_servers.ado]\ncommand = "npx"\n\n[mcp_servers.mine]\ncommand = "mine"\n';
    fs.writeFileSync(path.join(root, VIBE_TOML), vibe);
    fs.writeFileSync(path.join(root, '.codex', 'config.toml'), codex);
    const outputs = renderAll(root);
    const vibeOut = outputs.find((o) => o.path === VIBE_TOML);
    const codexOut = outputs.find((o) => o.path === path.join('.codex', 'config.toml'));
    assert.equal(vibeOut.content, vibe);
    assert.match(vibeOut.note, /\.vibe\/config\.toml has adw's BEGIN marker without its END marker/);
    assert.equal(codexOut.content, codex);
    assert.match(codexOut.note, /\.codex\/config\.toml has adw's BEGIN marker without its END marker/);
  } finally { cleanup(); }
});

test('Vibe ado block reports a user-written ado server and keeps it', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    const user = ['[[mcp_servers]]', "name = 'ado' # mine", 'transport = "stdio"', 'command = "ado-mcp"'].join('\n');
    fs.mkdirSync(path.join(root, '.vibe'));
    fs.writeFileSync(path.join(root, VIBE_TOML), user + '\n');
    const out = renderAll(root).find((o) => o.path === VIBE_TOML);
    assert.equal(out.content, `${user}\n\n${VIBE_BLOCK}\n`);
    assert.match(out.note, /\.vibe\/config\.toml defines an "ado" MCP server outside adw's managed block/);
    const warn = console.warn;
    const seen = [];
    console.warn = (m) => seen.push(m);
    try { quiet(() => writeSelected([out], root, ['vibe'])); } finally { console.warn = warn; }
    assert.ok(seen.some((m) => m === out.note), 'writeSelected prints the note');
  } finally { cleanup(); }
});

test('an ado name in another table is not a user-written ado server', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    fs.mkdirSync(path.join(root, '.vibe'));
    fs.writeFileSync(path.join(root, VIBE_TOML), '[[mcp_servers]]\nname = "other"\n\n[agents]\nname = "ado"\n');
    assert.equal(renderAll(root).find((o) => o.path === VIBE_TOML).note, undefined);
  } finally { cleanup(); }
});

test('generate then check is clean for azure-devops with vibe selected', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, { ...ADO_CONFIG, harnesses: ['vibe'] });
    const { write } = quiet(() => writeSelected(renderAll(root), root, ['vibe']));
    assert.ok(fs.existsSync(path.join(root, VIBE_TOML)));
    const { write: again, unselected } = partitionOutputs(renderAll(root), ['vibe']);
    assert.equal(again.find((o) => o.path === VIBE_TOML).content, write.find((o) => o.path === VIBE_TOML).content);
    assert.equal(quiet(() => checkAll(again, root, { unselected })), 0);
  } finally { cleanup(); }
});

test('without vibe selected no .vibe/config.toml is written', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    quiet(() => writeSelected(renderAll(root), root, ['claude-code', 'codex', 'opencode']));
    assert.ok(!fs.existsSync(path.join(root, '.vibe')));
  } finally { cleanup(); }
});

test('file backend emits no .vibe/config.toml', () => {
  const { root, cleanup } = tmpProject();
  try {
    assert.ok(!renderAll(root).some((o) => o.path === VIBE_TOML));
  } finally { cleanup(); }
});

test('renderAll owners: includes and launchers are shared', () => {
  const { root, cleanup } = tmpProject();
  try {
    fs.mkdirSync(path.join(root, '.devcontainer'), { recursive: true });
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '{}');
    const outputs = renderAll(root);
    for (const p of ['.agents/includes/ticketing.md', LAUNCHERS.sh, LAUNCHERS.ps1, LAUNCHERS.mjs]) {
      const out = outputs.find((o) => o.path === p);
      assert.ok(out, `${p} should be produced`);
      assert.deepEqual(out.owners, [], p);
    }
    assert.ok(outputs.every((o) => Array.isArray(o.owners)));
  } finally { cleanup(); }
});

test('unit outputs are owned by their harness', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    const owners = (p) => outputs.find((o) => o.path === p)?.owners;
    assert.deepEqual(owners('.claude/skills/adw/SKILL.md'), ['claude-code']);
    assert.deepEqual(owners('.agents/skills/adw/SKILL.md'), ['codex', 'vibe']);
    assert.deepEqual(owners('.agents/skills/adw/agents/openai.yaml'), ['codex']);
    assert.deepEqual(owners('.opencode/skills/adw/SKILL.md'), ['opencode']);
    for (const name of ['adr', 'architecture']) assert.deepEqual(owners(`.agents/skills/${name}/SKILL.md`), ['codex', 'vibe']);
  } finally { cleanup(); }
});

test('azure-devops merged files are owned by claude-code and codex', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, ADO_CONFIG);
    const outputs = renderAll(root);
    assert.deepEqual(outputs.find((o) => o.path === '.mcp.json').owners, ['claude-code']);
    assert.deepEqual(outputs.find((o) => o.path === path.join('.codex', 'config.toml')).owners, ['codex']);
  } finally { cleanup(); }
});

test('addOutput merges owners of identical content in table order and rejects differing content', () => {
  const outputs = [];
  const byPath = new Map();
  addOutput(outputs, byPath, { path: 'a', content: 'x', owners: ['opencode'] });
  addOutput(outputs, byPath, { path: 'a', content: 'x', owners: ['codex'] });
  addOutput(outputs, byPath, { path: 'a', content: 'x', owners: ['codex'] });
  assert.equal(outputs.length, 1);
  assert.deepEqual(outputs[0].owners, ['codex', 'opencode']);
  assert.throws(() => addOutput(outputs, byPath, { path: 'a', content: 'y', owners: ['codex'] }), /Duplicate output path declared/);
});


function quiet(fn) {
  const log = console.log;
  console.log = () => {};
  try { return fn(); } finally { console.log = log; }
}

test('dropping codex keeps the SKILL.md vibe still reads and deletes openai.yaml', () => {
  const { root, cleanup } = tmpProject();
  try {
    const skill = path.join(root, '.agents/skills/adw/SKILL.md');
    const yaml = path.join(root, '.agents/skills/adw/agents/openai.yaml');
    quiet(() => writeSelected(renderAll(root), root, ['codex', 'vibe']));
    assert.ok(fs.existsSync(skill) && fs.existsSync(yaml));
    quiet(() => writeSelected(renderAll(root), root, ['vibe']));
    assert.ok(fs.existsSync(skill), 'vibe still reads SKILL.md');
    assert.ok(!fs.existsSync(yaml), 'openai.yaml is codex-only');
  } finally { cleanup(); }
});

test('dropping vibe while codex stays deletes nothing', () => {
  const { root, cleanup } = tmpProject();
  try {
    quiet(() => writeSelected(renderAll(root), root, ['codex', 'vibe']));
    const r = quiet(() => writeSelected(renderAll(root), root, ['codex']));
    assert.deepEqual(r.deleted, []);
    assert.ok(fs.existsSync(path.join(root, '.agents/skills/adw/SKILL.md')));
  } finally { cleanup(); }
});

test('partitionOutputs keeps shared and selected', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    const { write, unselected } = partitionOutputs(outputs, ['claude-code']);
    assert.ok(write.some((o) => o.owners.length === 0));
    assert.ok(write.some((o) => o.owners.includes('claude-code')));
    assert.ok(unselected.length > 0);
    assert.ok(unselected.every((o) => o.owners.length > 0 && !o.owners.includes('claude-code')));
    assert.equal(write.length + unselected.length, outputs.length);
  } finally { cleanup(); }
});

test('removeUnselected deletes banner files and emptied dirs', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    quiet(() => writeAll(outputs, root));
    const show = path.join(root, '.agents/skills/show-me/SKILL.md');
    fs.mkdirSync(path.dirname(show), { recursive: true });
    fs.writeFileSync(show, 'fake');
    const { unselected } = partitionOutputs(outputs, ['claude-code']);
    const r = removeUnselected(unselected, root);
    assert.ok(r.deleted.length > 0);
    assert.deepEqual(r.kept, []);
    assert.ok(!fs.existsSync(path.join(root, '.opencode')));
    assert.ok(!fs.existsSync(path.join(root, '.agents/skills/adw')));
    assert.ok(fs.existsSync(path.join(root, '.agents/includes')));
    assert.ok(fs.existsSync(show));
    assert.ok(fs.existsSync(root));
  } finally { cleanup(); }
});

test('removeUnselected keeps a file without the banner', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    quiet(() => writeAll(outputs, root));
    const { unselected } = partitionOutputs(outputs, ['claude-code']);
    // a banner naming another package is not ours either
    const other = unselected.find((o) => o.path === '.opencode/skills/adw/SKILL.md');
    fs.writeFileSync(path.join(root, other.path), 'DO NOT EDIT — generated from other-pkg@1.0.0\n');
    assert.ok(removeUnselected([other], root).kept.includes(other.path));
    const unit = unselected.find((o) => o.path === '.opencode/skills/adr/SKILL.md');
    fs.writeFileSync(path.join(root, unit.path), 'hand edited\n');
    fs.writeFileSync(path.join(root, '.opencode/skills/foo.md'), 'mine\n');
    const r = removeUnselected(unselected, root);
    assert.ok(r.kept.includes(unit.path));
    assert.ok(fs.existsSync(path.join(root, '.opencode/skills/foo.md')));
    assert.ok(fs.existsSync(path.join(root, unit.path)));
  } finally { cleanup(); }
});

test('removeUnselected never touches merged files', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'ADO' },
      repository: { slug: 'ado' },
      ticketing: { backend: 'azure-devops', azureDevOps: { organization: 'acme', project: 'P', workItemTypes: { story: 'User Story', bug: 'Bug', task: 'Task' } } },
      git: { prTarget: 'main' },
      harnesses: ['claude-code'],
    });
    fs.mkdirSync(path.join(root, '.codex'));
    const toml = '# BEGIN ai-dev-workflow managed mcp_servers.ado\n[mcp_servers.ado]\ncommand = "npx"\n# END ai-dev-workflow managed mcp_servers.ado\n';
    fs.writeFileSync(path.join(root, '.codex/config.toml'), toml);
    const { unselected } = partitionOutputs(renderAll(root), ['claude-code']);
    const r = removeUnselected(unselected, root);
    assert.deepEqual(r.merged, ['.codex/config.toml']);
    assert.equal(fs.readFileSync(path.join(root, '.codex/config.toml'), 'utf8'), toml);
  } finally { cleanup(); }
});

test('checkAll reports unselected leftovers', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    quiet(() => writeAll(outputs, root));
    const { write, unselected } = partitionOutputs(outputs, ['claude-code']);
    const err = console.error;
    const lines = [];
    console.error = (l) => lines.push(l);
    let code;
    try { code = quiet(() => checkAll(write, root, { unselected })); } finally { console.error = err; }
    assert.equal(code, 1);
    assert.ok(lines.some((l) => l.includes('[unselected] .opencode/')));
  } finally { cleanup(); }
});

test('removeUnselected lists a merged file only while it holds the ado entry', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    writeProject(root, {
      project: { name: 'ADO' },
      repository: { slug: 'ado' },
      ticketing: { backend: 'azure-devops', azureDevOps: { organization: 'acme', project: 'P', workItemTypes: { story: 'User Story', bug: 'Bug', task: 'Task' } } },
      git: { prTarget: 'main' },
      harnesses: ['opencode'],
    });
    const { unselected } = partitionOutputs(renderAll(root), ['opencode']);
    fs.mkdirSync(path.join(root, '.codex'));
    fs.writeFileSync(path.join(root, '.codex/config.toml'), '[other]\nx = 1\n');
    fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { other: {} } }));
    assert.deepEqual(removeUnselected(unselected, root).merged, []);
    fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { ado: {} } }));
    assert.deepEqual(removeUnselected(unselected, root).merged, ['.mcp.json']);
    fs.mkdirSync(path.join(root, '.vibe'));
    fs.writeFileSync(path.join(root, '.vibe/config.toml'), '[[mcp_servers]]\nname = "ado"\n');
    assert.deepEqual(removeUnselected(unselected, root).merged, ['.mcp.json'], 'a user-written ado is not adw\'s');
    fs.writeFileSync(path.join(root, '.vibe/config.toml'), VIBE_BLOCK + '\n');
    assert.deepEqual(removeUnselected(unselected, root).merged.sort(), ['.mcp.json', path.join('.vibe', 'config.toml')].sort());
  } finally { cleanup(); }
});

test('removeUnselected reports the owners of each deleted file', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    quiet(() => writeAll(outputs, root));
    const { unselected } = partitionOutputs(outputs, ['claude-code']);
    const r = removeUnselected(unselected, root);
    assert.deepEqual(r.owners['.opencode/skills/adr/SKILL.md'], ['opencode']);
    assert.deepEqual(r.owners['.agents/skills/adr/SKILL.md'], ['codex', 'vibe']);
  } finally { cleanup(); }
});

test('unselectedReason names one owner with "is" and several with "are"', () => {
  assert.equal(unselectedReason(['codex']), 'harness codex is not selected');
  assert.equal(unselectedReason(['codex', 'vibe']), 'harnesses codex, vibe are not selected');
});

test('checkAll ignores an unselected file without the banner and an unselected merged file', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    quiet(() => writeAll(outputs, root));
    const { write, unselected } = partitionOutputs(outputs, ['claude-code']);
    for (const o of unselected) fs.writeFileSync(path.join(root, o.path), 'hand written\n');
    const merged = { path: '.mcp.json', content: '{}', owners: ['claude-code'], merged: true };
    fs.writeFileSync(path.join(root, '.mcp.json'), '{"mcpServers":{"ado":{}}}');
    // a merged leftover (here with a selected owner) is ignored by checkAll, whatever it holds
    assert.equal(quiet(() => checkAll(write, root, { unselected: [...unselected, merged] })), 0);
  } finally { cleanup(); }
});

test('adw reads its own harness\'s show-me copy', () => {
  const { root, cleanup } = tmpProject();
  try {
    const outputs = renderAll(root);
    const body = (p) => outputs.find((o) => o.path === p).content;
    assert.match(body(path.join('.claude', 'skills', 'adw', 'SKILL.md')), /\.claude\/skills\/show-me\/SKILL\.md/);
    for (const dir of ['.agents', '.opencode']) {
      const p = path.join(dir, 'skills', 'adw', 'SKILL.md');
      const found = outputs.find((o) => o.path === p);
      assert.ok(found, `${p} is rendered`);
      assert.match(found.content, /\.agents\/skills\/show-me\/SKILL\.md/);
    }
  } finally {
    cleanup();
  }
});

test('screenshotsDir: docs/screenshots unless agentDev.screenshots names a folder or turns it off', () => {
  for (const project of [null, {}, { agentDev: { discardPlan: true } }]) assert.equal(screenshotsDir(project), 'docs/screenshots');
  assert.equal(screenshotsDir({ agentDev: { screenshots: false } }), null);
  assert.equal(screenshotsDir({ agentDev: { screenshots: 'docs/shots/' } }), 'docs/shots');
});

test('an invalid agentDev.screenshots fails and names the setting', () => {
  for (const screenshots of [true, null, '', '.', '/abs', '..', '../x', 'a/../../x', 'C:\\x', 'C:/x']) {
    assert.throws(() => screenshotsDir({ agentDev: { screenshots } }), /agentDev\.screenshots/, String(screenshots));
  }
  const { root, cleanup } = tmpProject();
  try {
    writeProject(root, { ...loadConfig(root), agentDev: { screenshots: true } });
    assert.throws(() => renderAll(root), /agentDev\.screenshots/);
  } finally {
    cleanup();
  }
});

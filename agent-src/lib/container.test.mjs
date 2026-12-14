// Container setup written by `init`: stack detection, the Dev Container config, template rendering,
// the write-once file I/O and the next-steps printout.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  STACKS, HARNESSES, detectStack, featureIds, nodeModulesTargets, devcontainerConfig, loadFeaturesConfig,
  renderDevcontainerFiles, ensureLine, setEnvVar, replaceLine, writeContainerFiles, nextSteps, DIND_WARNING,
} from './container.mjs';
import { parseJsonc } from './jsonc.mjs';
import { makeTmpRoot } from '../test-helpers.mjs';
import { DEVCONTAINER_FILE, DEVCONTAINER_DOCKERFILE, README_FILE } from './constants.mjs';
import { findHostArtifacts } from '../../features/src/toolstack/lib/check-host-artifacts.mjs';

const features = {
  registry: 'ghcr.io/marxxxx/ai-dev-workflow',
  base: `ghcr.io/marxxxx/ai-dev-workflow/base@sha256:${'a'.repeat(64)}`,
  devcontainerCli: '0.92.0',
  features: Object.fromEntries(['toolstack', 'claude-code', 'codex', 'opencode', 'superpowers', 'serena', 'playwright', 'context7',
    'github-cli', 'tea', 'azure-cli', 'docker-in-docker', 'node-stack', 'dotnet-stack'].map((id) => [id, '1.0.0'])),
};
const args = { name: 'Demo', stack: 'node', harnesses: HARNESSES, backend: 'gitea', giteaLogin: 'srv', features };
const fileOf = (files, p) => files.find((f) => f.path === p);
const tree = (root, entries) => {
  for (const e of entries) {
    fs.mkdirSync(path.join(root, path.dirname(e)), { recursive: true });
    fs.writeFileSync(path.join(root, e), '{}');
  }
};

test('detectStack: package.json → node, *.csproj/*.sln/*.slnx → dotnet, both → dotnet, neither → generic', () => {
  const cases = [
    [['package.json'], 'node'],
    [['App.csproj'], 'dotnet'],
    [['App.sln'], 'dotnet'],
    [['App.slnx'], 'dotnet'],
    [['package.json', 'App.sln'], 'dotnet'],
    [['README.md'], 'generic'],
  ];
  for (const [entries, expected] of cases) {
    const { root, cleanup } = makeTmpRoot();
    try {
      for (const e of entries) fs.writeFileSync(path.join(root, e), '');
      assert.equal(detectStack(root), expected, entries.join(','));
    } finally {
      cleanup();
    }
  }
});

test('ensureLine appends once, on its own line, and creates missing files', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const file = path.join(root, '.gitignore');
    fs.writeFileSync(file, 'node_modules');
    assert.equal(ensureLine(file, '.adw/.env'), true);
    assert.equal(fs.readFileSync(file, 'utf8'), 'node_modules\n.adw/.env\n');
    assert.equal(ensureLine(file, '.adw/.env'), false);
    assert.equal(fs.readFileSync(file, 'utf8'), 'node_modules\n.adw/.env\n');

    fs.writeFileSync(file, 'a\r\n  .adw/.env  \r\n');
    assert.equal(ensureLine(file, '.adw/.env'), false);

    const fresh = path.join(root, 'new-file');
    assert.equal(ensureLine(fresh, 'x'), true);
    assert.equal(fs.readFileSync(fresh, 'utf8'), 'x\n');
  } finally {
    cleanup();
  }
});

test('setEnvVar adds KEY=value once and never overrides an existing assignment', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const file = path.join(root, '.adw/.env');
    assert.equal(setEnvVar(file, 'AGENT_DIND', '1'), true);
    assert.equal(setEnvVar(file, 'AGENT_CA_DIR', ''), true);
    assert.equal(fs.readFileSync(file, 'utf8'), 'AGENT_DIND=1\nAGENT_CA_DIR=\n');
    assert.equal(setEnvVar(file, 'AGENT_CA_DIR', '/certs'), false);
    assert.equal(fs.readFileSync(file, 'utf8'), 'AGENT_DIND=1\nAGENT_CA_DIR=\n');

    fs.writeFileSync(file, '# AGENT_DIND=1\r\nexport AGENT_CA_DIR=/x');
    assert.equal(setEnvVar(file, 'AGENT_CA_DIR', '/y'), false, 'an export-prefixed assignment counts');
    assert.equal(setEnvVar(file, 'AGENT_DIND', '1'), true, 'a commented-out assignment does not count');
    assert.equal(fs.readFileSync(file, 'utf8'), '# AGENT_DIND=1\r\nexport AGENT_CA_DIR=/x\nAGENT_DIND=1\n');
  } finally {
    cleanup();
  }
});

test('replaceLine swaps one trimmed line and reports whether it changed', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const file = path.join(root, '.gitattributes');
    fs.writeFileSync(file, 'a\r\n  ai-dev.sh text eol=lf  \r\nb\r\n');
    assert.equal(replaceLine(file, 'ai-dev.sh text eol=lf', 'adw.sh text eol=lf'), true);
    assert.equal(fs.readFileSync(file, 'utf8'), 'a\r\nadw.sh text eol=lf\r\nb\r\n');
    assert.equal(replaceLine(file, 'ai-dev.sh text eol=lf', 'adw.sh text eol=lf'), false);
    assert.equal(replaceLine(path.join(root, 'missing'), 'x', 'y'), false);
  } finally {
    cleanup();
  }
});

test('nextSteps prefixes every container command with the launcher', () => {
  const text = nextSteps({ backend: 'file', version: '1' });
  assert.ok(text.includes('./adw.sh codex login --device-auth'));
  assert.ok(text.includes('./adw.sh opencode auth login'));
});

test('featureIds: toolstack first, chosen harnesses, MCP tools, backend CLI, stack, dind last', () => {
  assert.deepEqual(featureIds({ stack: 'dotnet', harnesses: ['codex'], backend: 'gitea', dind: true }),
    ['toolstack', 'codex', 'superpowers', 'serena', 'playwright', 'context7', 'tea', 'dotnet-stack', 'docker-in-docker']);
  assert.deepEqual(featureIds({ stack: 'generic', harnesses: ['opencode', 'claude'], backend: 'file' }),
    ['toolstack', 'claude-code', 'opencode', 'superpowers', 'serena', 'playwright', 'context7']);
  assert.ok(featureIds({ stack: 'node', harnesses: HARNESSES, backend: 'github' }).includes('github-cli'));
  assert.ok(featureIds({ stack: 'node', harnesses: HARNESSES, backend: 'azure-devops' }).includes('azure-cli'));
});

test('devcontainerConfig: image mode pins the base digest and exact Feature versions', () => {
  const c = devcontainerConfig({ name: 'x', stack: 'generic', harnesses: HARNESSES, backend: 'file', features, masks: [] });
  assert.equal(c.image, features.base);
  assert.equal(c.build, undefined);
  assert.ok(c.features['ghcr.io/marxxxx/ai-dev-workflow/toolstack:1.0.0']);
  assert.equal(c.workspaceFolder, '/workspace');
  assert.equal(c.workspaceMount, 'source=${localWorkspaceFolder},target=/workspace,type=bind');
  assert.equal(c.remoteUser, 'dev');
  assert.equal(c.init, true);
  assert.ok(c.runArgs.includes('--cap-drop=ALL'));
  assert.ok(c.runArgs.includes('--security-opt=no-new-privileges'));
  assert.ok(c.runArgs.includes('--shm-size=1g'));
  assert.deepEqual(c.mounts, []);
});

test('devcontainerConfig: certificates switch to build mode with BASE_IMAGE and proxy args', () => {
  const c = devcontainerConfig({ ...args, certs: true });
  assert.equal(c.image, undefined);
  assert.equal(c.build.dockerfile, 'Dockerfile');
  assert.equal(c.build.args.BASE_IMAGE, features.base);
  for (const v of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']) {
    assert.equal(c.build.args[v], `\${localEnv:${v}}`);
    assert.equal(c.containerEnv[v], `\${localEnv:${v}}`);
  }
});

test('devcontainerConfig: dind drops the hardening runArgs', () => {
  const c = devcontainerConfig({ ...args, dind: true });
  assert.deepEqual(c.runArgs, ['--shm-size=1g']);
  assert.ok(c.features['ghcr.io/marxxxx/ai-dev-workflow/docker-in-docker:1.0.0']);
});

test('devcontainerConfig: no secret value, only ${localEnv:…} references', () => {
  const saved = { c7: process.env.CONTEXT7_API_KEY, proxy: process.env.HTTPS_PROXY };
  process.env.CONTEXT7_API_KEY = 'secret-value';
  process.env.HTTPS_PROXY = 'http://user:pw@proxy.example:8080';
  try {
    const text = JSON.stringify(devcontainerConfig({ ...args, certs: true }));
    assert.ok(!text.includes('secret-value'));
    assert.ok(!text.includes('proxy.example'));
    assert.ok(text.includes('${localEnv:CONTEXT7_API_KEY}'));
  } finally {
    for (const [key, value] of [['CONTEXT7_API_KEY', saved.c7], ['HTTPS_PROXY', saved.proxy]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('nodeModulesTargets: root and workspace packages, never inside node_modules', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    tree(root, ['package.json', 'apps/web/package.json', 'apps/api/package.json', 'docs/readme.md',
      'node_modules/dep/package.json', '.git/x/package.json', 'a/b/c/d/e/package.json', 'a/b/c/d/e/f/package.json']);
    assert.deepEqual(nodeModulesTargets(root), [
      '/workspace/a/b/c/d/e/node_modules',
      '/workspace/apps/api/node_modules',
      '/workspace/apps/web/node_modules',
      '/workspace/node_modules',
    ]);
  } finally { cleanup(); }
});

test('devcontainerConfig: masks are mount objects named like the check-host-artifacts advice', () => {
  const cases = ['', 'apps/web', 'Apps/My Pkg_2', 'a/b/c'];
  const config = devcontainerConfig({
    ...args, masks: cases.map((d) => `/workspace/${d ? `${d}/` : ''}node_modules`),
  });
  for (const [i, d] of cases.entries()) {
    // The advice the toolstack prints for a host-built tree is the twin of the generated mount.
    const { root, cleanup } = makeTmpRoot();
    try {
      fs.mkdirSync(path.join(root, d, 'node_modules/.bin'), { recursive: true });
      fs.writeFileSync(path.join(root, d, 'node_modules/.bin/tool.cmd'), '');
      const [warning] = findHostArtifacts({ root });
      const m = /\{ "source": "([^"]+)", "target": "([^"]+)", "type": "volume" \}/.exec(warning);
      assert.deepEqual(config.mounts[i], { source: m[1], target: m[2], type: 'volume' }, d || 'root');
    } finally { cleanup(); }
  }
  assert.equal(config.mounts[0].source, 'adw-nm-${devcontainerId}-root');
  assert.equal(config.mounts[1].source, 'adw-nm-${devcontainerId}-apps-web');
});

test('renderDevcontainerFiles: the rendered devcontainer.json parses as JSONC', () => {
  const content = fileOf(renderDevcontainerFiles(args), DEVCONTAINER_FILE).content;
  assert.match(content, /^\/\/ Dev Container/);
  assert.deepEqual(parseJsonc(content, 'x'), devcontainerConfig({ ...args, masks: ['/workspace/node_modules'] }));
});

test('renderDevcontainerFiles: the Dockerfile only with certificates; no placeholder left', () => {
  for (const stack of STACKS) {
    for (const backend of ['file', 'github', 'gitea', 'azure-devops']) {
      const plain = renderDevcontainerFiles({ ...args, stack, backend });
      assert.deepEqual(plain.map((f) => f.path), [DEVCONTAINER_FILE, README_FILE]);
      const withCerts = renderDevcontainerFiles({ ...args, stack, backend, certs: true });
      assert.deepEqual(withCerts.map((f) => f.path), [DEVCONTAINER_FILE, DEVCONTAINER_DOCKERFILE, README_FILE]);
      for (const f of withCerts) assert.doesNotMatch(f.content, /@@[A-Z_]+@@/, `${stack}/${backend}: ${f.path}`);
    }
  }
  const docker = fileOf(renderDevcontainerFiles({ ...args, certs: true }), DEVCONTAINER_DOCKERFILE).content;
  assert.match(docker, /^ARG BASE_IMAGE\nFROM \$\{BASE_IMAGE\}$/m);
  assert.match(docker, /openssl x509 -inform DER/);
  assert.match(docker, /update-ca-certificates/);
  assert.match(docker, /NODE_EXTRA_CA_CERTS=/);
});

test('the README carries the certificates Dockerfile and the build block for switching certificates on later', () => {
  const files = renderDevcontainerFiles({ ...args, certs: true });
  const readme = fileOf(files, README_FILE).content;
  const docker = fileOf(files, DEVCONTAINER_DOCKERFILE).content;
  const block = readme.split('```dockerfile\n')[1].split('   ```')[0];
  assert.equal(block.replace(/^ {3}/gm, ''), docker, 'the README copy is the Dockerfile, indented for the list');
  assert.match(readme, /"build": \{\n {5}"dockerfile": "Dockerfile",\n {5}"args": \{\n {7}"BASE_IMAGE": /);
  const { build } = devcontainerConfig({ ...args, certs: true });
  for (const key of Object.keys(build.args)) assert.ok(readme.includes(`"${key}": `), key);
});

test('renderDevcontainerFiles: only a node stack gets node_modules masks, one per package directory', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    tree(root, ['package.json', 'web/package.json']);
    const mounts = (stack) => parseJsonc(fileOf(renderDevcontainerFiles({ ...args, stack, projectDir: root }), DEVCONTAINER_FILE).content, 'x').mounts;
    assert.deepEqual(mounts('node').map((m) => m.target), ['/workspace/node_modules', '/workspace/web/node_modules']);
    assert.deepEqual(mounts('dotnet'), []);
    assert.deepEqual(mounts('generic'), []);
  } finally { cleanup(); }
});

for (const backend of ['file', 'github', 'gitea', 'azure-devops']) {
  test(`.adw/README.md for ${backend} carries only that backend's login`, () => {
    const doc = fileOf(renderDevcontainerFiles({ ...args, backend, giteaLogin: 'myserver' }), README_FILE).content;
    assert.equal(doc.includes('gh auth setup-git'), backend === 'github');
    assert.equal(doc.includes('tea login add'), backend === 'gitea');
    assert.equal(doc.includes('myserver'), backend === 'gitea');
    assert.equal(doc.includes('az login --use-device-code'), backend === 'azure-devops');
    assert.ok(doc.includes('git ls-remote origin'));
    assert.ok(doc.includes('Reopen in Container'));
    assert.doesNotMatch(doc, /compose\.yml|AGENT_(IMAGE|DIND)|agent-home/);
  });
}

test('writeContainerFiles writes the Dev Container files into an empty root and ignores .adw/.env and certs', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { written, skipped } = writeContainerFiles(root, { ...args, certs: true });
    assert.deepEqual(written, [DEVCONTAINER_FILE, DEVCONTAINER_DOCKERFILE, README_FILE, '.gitignore', '.gitattributes']);
    assert.deepEqual(skipped, []);
    assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), '.adw/.env\n.devcontainer/certs/*\n!.devcontainer/certs/.gitkeep\n.adw/.devcontainer.sha256\n');
    assert.equal(fs.readFileSync(path.join(root, '.gitattributes'), 'utf8'), 'adw.sh text eol=lf\n');
    assert.ok(!fs.existsSync(path.join(root, 'adw.sh')), 'the launchers are not written here');
  } finally { cleanup(); }
});

test('writeContainerFiles never overwrites an existing devcontainer.json', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.mkdirSync(path.join(root, '.devcontainer'));
    fs.writeFileSync(path.join(root, DEVCONTAINER_FILE), '// mine\n{}\n');
    fs.writeFileSync(path.join(root, '.gitignore'), '.adw/.env\n.devcontainer/certs/*\n!.devcontainer/certs/.gitkeep\n.adw/.devcontainer.sha256\n');
    const { written, skipped } = writeContainerFiles(root, args);
    assert.equal(fs.readFileSync(path.join(root, DEVCONTAINER_FILE), 'utf8'), '// mine\n{}\n');
    assert.deepEqual(skipped, [DEVCONTAINER_FILE]);
    assert.ok(!written.includes(DEVCONTAINER_FILE));
    assert.ok(!written.includes('.gitignore'), 'an unchanged .gitignore is not reported as written');
  } finally { cleanup(); }
});

test('writeContainerFiles writes the requested settings into .adw/.env and reports kept ones', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    fs.mkdirSync(path.join(root, '.adw'));
    fs.writeFileSync(path.join(root, '.adw/.env'), 'AGENT_CA_DIR=/mine\n');
    const { written, kept } = writeContainerFiles(root, { ...args, env: { AGENT_DIND: '1', AGENT_CA_DIR: '' } });
    assert.equal(fs.readFileSync(path.join(root, '.adw/.env'), 'utf8'), 'AGENT_CA_DIR=/mine\nAGENT_DIND=1\n');
    assert.ok(written.includes('.adw/.env'));
    assert.deepEqual(kept, ['AGENT_CA_DIR']);
  } finally { cleanup(); }
});

test('writeContainerFiles without settings creates no .adw/.env', () => {
  const { root, cleanup } = makeTmpRoot();
  try {
    const { kept } = writeContainerFiles(root, args);
    assert.ok(!fs.existsSync(path.join(root, '.adw/.env')));
    assert.deepEqual(kept, []);
  } finally { cleanup(); }
});

test('loadFeaturesConfig reads the pins and refuses a features.json without a base digest', () => {
  const real = loadFeaturesConfig();
  assert.match(real.base, /@sha256:[0-9a-f]{64}$/);
  assert.ok(real.features.toolstack);
  assert.equal(real.harnesses['claude-code'].package, '@anthropic-ai/claude-code');
  assert.match(real.harnesses['claude-code'].version, /^\d+\.\d+\.\d+$/);
  const { root, cleanup } = makeTmpRoot();
  try {
    const file = path.join(root, 'features.json');
    fs.writeFileSync(file, JSON.stringify({ registry: 'r', base: null, features: {} }));
    assert.throws(() => loadFeaturesConfig(file), /agent-src\/config\/features\.json pins no published base image/);
  } finally { cleanup(); }
});

test('DIND_WARNING points at the Feature, not at an env switch', () => {
  assert.match(DIND_WARNING, /docker-in-docker Feature in \.devcontainer\/devcontainer\.json/);
  assert.doesNotMatch(DIND_WARNING, /AGENT_DIND/);
});

test('nextSteps names the Dev Container files to commit and the VS Code command', () => {
  const text = nextSteps({ backend: 'github', version: '1' });
  assert.match(text, /Commit \.devcontainer\/, \.adw\/, adw\.sh, adw\.ps1 and the generated dirs\./);
  assert.match(text, /Dev Containers: Reopen in Container/);
});

test('nextSteps lists the versioned generate command and the backend login, numbered without gaps', () => {
  const steps = (text) => text.split('\n').map((l) => l.match(/^ {2}(\d+)\. /)?.[1]).filter(Boolean).map(Number);
  const github = nextSteps({ backend: 'github', version: '1.2.3' });
  assert.match(github, /^ {2}1\. npx @strobl_dev\/adw@1\.2\.3 generate/m);
  assert.ok(github.includes('./adw.sh gh auth login && ./adw.sh gh auth setup-git'));
  assert.deepEqual(steps(github), [1, 2, 3, 4, 5, 6, 7]);
  assert.ok(nextSteps({ backend: 'gitea', version: '1' }).includes('./adw.sh tea login add'));
  assert.ok(nextSteps({ backend: 'azure-devops', version: '1' }).includes('./adw.sh az login --use-device-code'));
  const file = nextSteps({ backend: 'file', version: '1' });
  assert.doesNotMatch(file, /gh auth|tea login|az login/);
  assert.deepEqual(steps(file), [1, 2, 3, 4, 5, 6]);
});

test('devcontainerConfig and featureIds throw on a missing pin, an unknown backend or an unknown stack', () => {
  const unpinned = { ...features, features: { ...features.features, tea: undefined } };
  assert.throws(() => devcontainerConfig({ ...args, features: unpinned }), /pins no version for the Feature 'tea'/);
  assert.throws(() => featureIds({ ...args, backend: 'gitlab' }), /Unknown ticketing backend 'gitlab'/);
  assert.throws(() => devcontainerConfig({ ...args, stack: 'rust' }), /Unknown container stack 'rust'/);
});

test('writeContainerFiles with certs keeps a .gitkeep and copies AGENT_CA_DIR; a bad directory does not throw', () => {
  const { root, cleanup } = makeTmpRoot();
  const ca = fs.mkdtempSync(path.join(root, 'ca-'));
  try {
    fs.writeFileSync(path.join(ca, 'root.crt'), 'x');
    const r = writeContainerFiles(root, { ...args, certs: true, env: { AGENT_CA_DIR: ca } });
    assert.deepEqual(r.synced, { copied: ['root.crt'], removed: [] });
    assert.ok(fs.existsSync(path.join(root, '.devcontainer/certs/.gitkeep')));
    assert.ok(fs.existsSync(path.join(root, '.devcontainer/certs/root.crt')));
    const bad = makeTmpRoot();
    try {
      const r2 = writeContainerFiles(bad.root, { ...args, certs: true, env: { AGENT_CA_DIR: 'relative' } });
      assert.equal(r2.synced, null);
      assert.ok(fs.existsSync(path.join(bad.root, '.devcontainer/certs/.gitkeep')));
    } finally { bad.cleanup(); }
  } finally { cleanup(); }
});

test('writeContainerFiles with certs propagates a sync failure that is not an invalid directory', { skip: process.getuid?.() === 0 }, () => {
  const { root, cleanup } = makeTmpRoot();
  const ca = fs.mkdtempSync(path.join(root, 'ca-'));
  try {
    const cert = path.join(ca, 'root.crt');
    fs.writeFileSync(cert, 'x');
    fs.chmodSync(cert, 0o000);
    assert.throws(() => writeContainerFiles(root, { ...args, certs: true, env: { AGENT_CA_DIR: ca } }), /EACCES/);
  } finally { cleanup(); }
});

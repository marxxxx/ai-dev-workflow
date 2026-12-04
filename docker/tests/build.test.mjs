import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan, defaultTag, pushPlan, VARIANTS } from '../build.mjs';

const dockerDir = fileURLToPath(new URL('..', import.meta.url));

test('builds every variant from the one Dockerfile with its stack', () => {
  const plan = buildPlan({ tag: '2026.09.11', revision: 'abc123' });
  assert.deepEqual(plan.map(s => s.image), ['ai-dev-workflow', 'ai-dev-workflow-node', 'ai-dev-workflow-dotnet']);
  assert.deepEqual(VARIANTS.map(v => v.stack), ['generic', 'node', 'dotnet']);
  for (const [i, stack] of ['generic', 'node', 'dotnet'].entries()) {
    const args = plan[i].args;
    assert.deepEqual(args.slice(0, 4), ['buildx', 'build', '-f', path.join(dockerDir, 'Dockerfile')]);
    assert.equal(args[args.indexOf('--build-arg') + 1], `STACK=${stack}`);
    for (const expected of [`${plan[i].image}:2026.09.11`, `${plan[i].image}:latest`, '--load', '--provenance=false', '--sbom=false',
      'org.opencontainers.image.version=2026.09.11', 'org.opencontainers.image.revision=abc123']) assert.ok(args.includes(expected), expected);
    assert.equal(args.at(-1), dockerDir);
    assert.ok(!args.includes('--cache-from'));
    assert.ok(!args.includes('--no-cache'));
  }
});

test('passes --no-cache to every build when requested', () => {
  const plan = buildPlan({ tag: 't', revision: 'r', noCache: true });
  assert.ok(plan.every(step => step.args.includes('--no-cache')));
});

test('rejects tags Docker would not accept', () => {
  for (const tag of ['', 'bad tag', '-leading', 'x'.repeat(129)]) {
    assert.throws(() => buildPlan({ tag, revision: 'r' }), /tag/);
  }
});

test('tags every variant into one repository before pushing anything', () => {
  const repo = 'marxx/ai-dev-workflow';
  assert.deepEqual(pushPlan({ tag: '2026.09.11', repository: repo }), [
    ['tag', 'ai-dev-workflow:2026.09.11', `${repo}:2026.09.11`],
    ['tag', 'ai-dev-workflow:2026.09.11', `${repo}:latest`],
    ['tag', 'ai-dev-workflow-node:2026.09.11', `${repo}:node-2026.09.11`],
    ['tag', 'ai-dev-workflow-node:2026.09.11', `${repo}:node-latest`],
    ['tag', 'ai-dev-workflow-dotnet:2026.09.11', `${repo}:dotnet-2026.09.11`],
    ['tag', 'ai-dev-workflow-dotnet:2026.09.11', `${repo}:dotnet-latest`],
    ['push', `${repo}:2026.09.11`],
    ['push', `${repo}:latest`],
    ['push', `${repo}:node-2026.09.11`],
    ['push', `${repo}:node-latest`],
    ['push', `${repo}:dotnet-2026.09.11`],
    ['push', `${repo}:dotnet-latest`],
  ]);
});

test('rejects invalid push repositories and tags', () => {
  for (const repository of ['', 'ai-dev-workflow', 'Marxx/ai-dev-workflow', 'marxx/ai dev']) {
    assert.throws(() => pushPlan({ tag: '2026.09.11', repository }), /repository/);
  }
  assert.throws(() => pushPlan({ tag: 'bad tag', repository: 'marxx/ai-dev-workflow' }), /tag/);
});

test('defaults the tag to the local build date', () => {
  assert.equal(defaultTag(new Date(2026, 8, 1, 23, 30)), '2026.09.01');
});

const dockerfile = () => readFileSync(path.join(dockerDir, 'Dockerfile'), 'utf8');

test('the variant Dockerfiles are merged into the one Dockerfile', () => {
  for (const file of ['Dockerfile.node', 'Dockerfile.dotnet']) assert.ok(!existsSync(path.join(dockerDir, file)), file);
});

test('the Dockerfile orders layers stable to volatile', () => {
  const text = dockerfile();
  const markers = [
    / AS core$/m, /^FROM core AS stack-generic$/m, / AS stack-node$/m, / AS stack-dotnet$/m, /^FROM stack-\$\{STACK\}$/m,
    /^COPY tools\/harness\/codex\//m, /^COPY tools\/harness\/claude\//m, /^COPY tools\/harness\/opencode\//m,
    /^COPY tools\/image-inventory\.json /m, /^COPY launch-agent\.mjs /m,
  ];
  const indexes = markers.map(marker => {
    const match = marker.exec(text);
    assert.ok(match, `missing ${marker}`);
    return match.index;
  });
  for (let i = 1; i < indexes.length; i++) assert.ok(indexes[i - 1] < indexes[i], `${markers[i - 1]} before ${markers[i]}`);
  assert.match(text.slice(0, indexes[0]), /^ARG STACK=generic$/m);
});

// Dockerfile instructions without comments and blank lines, continuation lines joined.
function instructions(text) {
  const result = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (!current && (/^\s*#/.test(line) || !line.trim())) continue;
    current += `${line}\n`;
    if (!line.endsWith('\\')) {
      result.push(current);
      current = '';
    }
  }
  if (current) result.push(current);
  return result;
}

test('each pinned ARG is declared right before the step that uses it', () => {
  const steps = instructions(dockerfile());
  const firstFrom = steps.findIndex(step => step.startsWith('FROM '));
  let checked = 0;
  for (let i = firstFrom; i < steps.length; i++) {
    const name = /^ARG ([A-Za-z_][A-Za-z0-9_]*)=/.exec(steps[i])?.[1];
    if (!name) continue;
    const next = steps.slice(i + 1).find(step => !step.startsWith('ARG '));
    assert.ok(next, `ARG ${name} is never used`);
    assert.ok(next.includes(`\${${name}}`) || new RegExp(`\\$${name}\\b`).test(next),
      `ARG ${name} is not used by the step right after it:\n${next}`);
    checked++;
  }
  assert.ok(checked >= 11, `only ${checked} pinned ARGs found`);
});

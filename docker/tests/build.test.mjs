import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPublished, assertRepository, basePlan, basePublishPlan, buildPlan, defaultTag, publishPlan, pushedDigest, remoteLookup, sameImage, VARIANTS } from '../build.mjs';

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

test('builds with the published image of the same variant as cache', () => {
  const plan = buildPlan({ tag: 't', revision: 'r', cacheFrom: 'marxx/ai-dev-workflow' });
  assert.equal(plan[1].args[plan[1].args.indexOf('--cache-from') + 1], 'type=registry,ref=marxx/ai-dev-workflow:node-latest');
  assert.ok(plan.every(s => s.args[s.args.indexOf('--cache-to') + 1] === 'type=inline'));
});

test('rejects an invalid cache repository', () => {
  assert.throws(() => buildPlan({ tag: 't', revision: 'r', cacheFrom: 'Marxx/x' }), /repository/);
});

test('the publish build pushes both tags and never passes --no-cache', () => {
  const args = publishPlan({ tag: '2026.12.04', revision: 'r', repository: 'marxx/ai-dev-workflow', variant: VARIANTS[2] });
  for (const expected of ['marxx/ai-dev-workflow:dotnet-2026.12.04', 'marxx/ai-dev-workflow:dotnet-latest', '--push', 'STACK=dotnet']) assert.ok(args.includes(expected), expected);
  assert.ok(!args.includes('--no-cache') && !args.includes('--load'));
});

test('the publish build matches the local build apart from tags, output and cache', () => {
  const strip = args => {
    const out = [];
    for (let i = 0; i < args.length; i++) {
      if (['-t', '--cache-from', '--cache-to'].includes(args[i])) i++;
      else if (!['--load', '--push'].includes(args[i])) out.push(args[i]);
    }
    return out;
  };
  const local = buildPlan({ tag: 't', revision: 'r' })[1].args;
  const publish = publishPlan({ tag: 't', revision: 'r', repository: 'marxx/x', variant: VARIANTS[1] });
  assert.deepEqual(strip(publish), strip(local));
  assert.equal(publish[publish.indexOf('--cache-from') + 1], 'type=registry,ref=marxx/x:node-latest');
  assert.equal(publish[publish.indexOf('--cache-to') + 1], 'type=inline');
});

test('accepts a registry host with port as repository', () => {
  assert.ok(publishPlan({ tag: 't', revision: 'r', repository: 'localhost:5000/adw', variant: VARIANTS[0] }).includes('localhost:5000/adw:latest'));
  assert.throws(() => publishPlan({ tag: 't', revision: 'r', repository: 'Marxx/x', variant: VARIANTS[0] }), /repository/);
});

test('rejects invalid push repositories and tags', () => {
  for (const repository of ['', 'ai-dev-workflow', 'Marxx/ai-dev-workflow', 'marxx/ai dev']) {
    assert.throws(() => publishPlan({ tag: '2026.09.11', repository, variant: VARIANTS[0] }), /repository/);
  }
  assert.throws(() => publishPlan({ tag: 'bad tag', repository: 'marxx/ai-dev-workflow', variant: VARIANTS[0] }), /tag/);
});

const local = (config = {}, layers = ['sha256:a', 'sha256:b']) => ({
  RootFS: { Layers: layers },
  Config: { Env: ['A=1'], Labels: { 'org.opencontainers.image.revision': 'new', x: '1' }, ...config },
});
const remote = (config = {}, diffIds = ['sha256:a', 'sha256:b']) => ({
  rootfs: { diff_ids: diffIds },
  config: { Env: ['A=1'], Labels: { 'org.opencontainers.image.revision': 'old', x: '1' }, ...config },
});

test('an unchanged image is not pushed', () => {
  assert.equal(sameImage(local(), remote()), true);
  assert.equal(sameImage(local({ Entrypoint: null, Volumes: {} }), remote({ Cmd: [], ExposedPorts: undefined })), true);
});

test('an image whose config changed but layers did not is pushed', () => {
  assert.equal(sameImage(local(), remote({ Entrypoint: ['/x'] })), false);
  assert.equal(sameImage(local(), remote({ Env: ['A=2'] })), false);
  assert.equal(sameImage(local(), remote({ User: 'root' })), false);
  assert.equal(sameImage(local(), remote({ Labels: { x: '2' } })), false);
});

test('a changed layer list is pushed', () => {
  assert.equal(sameImage(local(), remote({}, ['sha256:a', 'sha256:c'])), false);
  assert.equal(sameImage(local(), remote({}, ['sha256:a', 'sha256:b', 'sha256:c'])), false);
  assert.equal(sameImage(local(), null), false);
});

test('classifies a missing remote image as changed and other lookup errors as failures', () => {
  assert.deepEqual(remoteLookup({ status: 1, stdout: '', stderr: 'ERROR: marxx/x:latest: not found' }), { missing: true });
  assert.deepEqual(remoteLookup({ status: 1, stdout: '', stderr: 'manifest unknown' }), { missing: true });
  assert.throws(() => remoteLookup({ status: 1, stdout: '', stderr: 'unauthorized: authentication required' }), /unauthorized/);
  assert.deepEqual(remoteLookup({ status: 0, stdout: '{"rootfs":{"diff_ids":[]}}', stderr: '' }), { config: { rootfs: { diff_ids: [] } } });
});

test('reads the digest of a pushed image from its manifest descriptor', () => {
  const digest = `sha256:${'0b'.repeat(32)}`;
  const stdout = JSON.stringify({ mediaType: 'application/vnd.oci.image.manifest.v1+json', digest, size: 5255 });
  assert.equal(pushedDigest({ status: 0, stdout, stderr: '' }, 'marxx/x:t'), digest);
});

test('a pushed image without a readable digest fails instead of being attested blindly', () => {
  assert.throws(() => pushedDigest({ status: 1, stdout: '', stderr: 'unauthorized' }, 'marxx/x:t'), /marxx\/x:t.*unauthorized/);
  assert.throws(() => pushedDigest({ status: 0, stdout: '{"digest":"sha256:abc"}', stderr: '' }, 'marxx/x:t'), /digest/);
  assert.throws(() => pushedDigest({ status: 0, stdout: 'not json', stderr: '' }, 'marxx/x:t'), /marxx\/x:t/);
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

test('assertPublished fails when the pushed layers differ from the tested image', () => {
  const local = { RootFS: { Layers: ['sha256:a', 'sha256:b'] } };
  assert.doesNotThrow(() => assertPublished(local, { rootfs: { diff_ids: ['sha256:a', 'sha256:b'] } }, 'r:latest'));
  assert.throws(() => assertPublished(local, { rootfs: { diff_ids: ['sha256:a', 'sha256:c'] } }, 'r:latest'), /r:latest.*differ/);
  assert.throws(() => assertPublished(local, { rootfs: { diff_ids: ['sha256:a'] } }, 'r:latest'), /differ/);
  assert.throws(() => assertPublished(local, null, 'r:latest'), /differ/);
});

test('the Dockerfile uses no instruction the OCI config comparison in sameImage cannot see', () => {
  const dockerfile = readFileSync(path.join(dockerDir, 'Dockerfile'), 'utf8');
  assert.doesNotMatch(dockerfile, /^\s*(HEALTHCHECK|SHELL|ONBUILD)\b/im);
});

test('basePlan builds docker/base/Dockerfile with the date tag and latest', () => {
  const args = basePlan({ tag: '2026.12.08', revision: 'abc' });
  assert.deepEqual(args.slice(0, 4), ['buildx', 'build', '-f', path.join(dockerDir, 'base', 'Dockerfile')]);
  assert.ok(args.includes('ai-dev-workflow-base:2026.12.08') && args.includes('ai-dev-workflow-base:latest'));
  assert.ok(args.includes('--load'));
});

test('basePublishPlan pushes to the GHCR repository', () => {
  const args = basePublishPlan({ tag: '2026.12.08', revision: 'abc', repository: 'ghcr.io/marxxxx/ai-dev-workflow/base' });
  assert.ok(args.includes('--push') && args.includes('ghcr.io/marxxxx/ai-dev-workflow/base:2026.12.08'));
});

// Without the published layers as cache, every CI build of the base gives new layers (apt-get upgrade, useradd),
// sameImage never matches and each push to main republishes the base under a new digest.
test('the base builds take the published base as cache, as the variants do', () => {
  const repository = 'ghcr.io/marxxxx/ai-dev-workflow/base';
  const cacheFlags = args => [args[args.indexOf('--cache-from') + 1], args[args.indexOf('--cache-to') + 1]];
  assert.deepEqual(cacheFlags(basePlan({ tag: 't', revision: 'r', cacheFrom: repository })), [`type=registry,ref=${repository}:latest`, 'type=inline']);
  assert.deepEqual(cacheFlags(basePublishPlan({ tag: 't', revision: 'r', repository })), [`type=registry,ref=${repository}:latest`, 'type=inline']);
  assert.ok(!basePlan({ tag: 't', revision: 'r' }).includes('--cache-from'));
  assert.throws(() => basePlan({ tag: 't', revision: 'r', cacheFrom: 'Bad/Repo' }), /repository/);
});

// GHCR answers denied/unauthorized for a package that does not exist yet, as for one the token may not read.
test('remoteLookup can treat a denied lookup as missing, for the first push of a GHCR package', () => {
  for (const stderr of ['ERROR: denied: denied', 'unauthorized: authentication required']) {
    assert.deepEqual(remoteLookup({ status: 1, stdout: '', stderr }, { deniedIsMissing: true }), { missing: true });
    assert.throws(() => remoteLookup({ status: 1, stdout: '', stderr }), /could not inspect/);
  }
  assert.throws(() => remoteLookup({ status: 1, stdout: '', stderr: 'dial tcp: i/o timeout' }, { deniedIsMissing: true }), /i\/o timeout/);
});

test('assertRepository accepts a GHCR path with three components', () => {
  assert.doesNotThrow(() => assertRepository('ghcr.io/marxxxx/ai-dev-workflow/base'));
});

test('the base Dockerfile uses no instruction the OCI config comparison in sameImage cannot see', () => {
  const text = readFileSync(path.join(dockerDir, 'base', 'Dockerfile'), 'utf8');
  assert.doesNotMatch(text, /^\s*(HEALTHCHECK|SHELL|ONBUILD|ENTRYPOINT|CMD)\b/im);
});

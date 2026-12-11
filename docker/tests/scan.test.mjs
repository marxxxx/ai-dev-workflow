import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FINDINGS, IGNOREFILE, fsScanArgs, scanImages, scanOutcome, scanPlan, withCategory } from '../scan.mjs';

const dockerDir = fileURLToPath(new URL('..', import.meta.url));
const valueOf = (args, flag) => args[args.indexOf(flag) + 1];

test('scanImages local: base, the three test images and the dind scan image', () => {
  assert.deepEqual(scanImages({ tag: 't' }).map(i => i.ref),
    ['ai-dev-workflow-base:t', 'ai-dev-workflow:t', 'ai-dev-workflow-node:t', 'ai-dev-workflow-dotnet:t', 'ai-dev-workflow-dind:t']);
  assert.deepEqual(scanImages({ tag: 't' }).map(i => i.name), ['base', 'generic', 'node', 'dotnet', 'dind']);
  assert.throws(() => scanImages({ tag: 'bad tag' }), /tag/);
});

test('scanImages published: the pinned base digest and the published composition', () => {
  const base = `ghcr.io/o/r/base@sha256:${'b'.repeat(64)}`;
  const images = scanImages({ published: true, featuresConfig: { base } });
  assert.deepEqual(images, [{ name: 'base', ref: base }, { name: 'published', ref: 'ai-dev-workflow-published:latest' }]);
  assert.throws(() => scanImages({ published: true, featuresConfig: { base: null } }), /base/);
});

test('scanImages with --image scans exactly that ref', () => {
  assert.deepEqual(scanImages({ image: 'ai-dev-workflow-base:test' }), [{ name: 'base', ref: 'ai-dev-workflow-base:test' }]);
  assert.deepEqual(scanImages({ image: 'ghcr.io/o/r/base@sha256:' + 'a'.repeat(64), tag: 'ignored' }).map(image => image.ref), ['ghcr.io/o/r/base@sha256:' + 'a'.repeat(64)]);
  assert.throws(() => scanImages({ image: '--severity=LOW' }), /image/);
});

test('fsScanArgs gates a source tree on fixable CRITICAL/HIGH vulnerabilities and secrets with the same accept list', () => {
  const args = fsScanArgs('features/src');
  assert.equal(args[0], 'fs');
  assert.equal(args.at(-1), 'features/src');
  assert.equal(valueOf(args, '--scanners'), 'vuln,secret');
  assert.equal(valueOf(args, '--severity'), 'CRITICAL,HIGH');
  assert.ok(args.includes('--ignore-unfixed'));
  assert.equal(valueOf(args, '--ignorefile'), IGNOREFILE);
  assert.equal(valueOf(args, '--exit-code'), String(FINDINGS));
  assert.equal(valueOf(args, '--config'), '');
  assert.throws(() => fsScanArgs('--bad'), /path/);
});

test('the gate fails only on fixable CRITICAL and HIGH vulnerabilities outside the accept list', () => {
  const [{ gate }] = scanPlan({ images: [{ name: 'node', ref: 'img:1' }] });
  assert.equal(gate[0], 'image');
  assert.equal(gate.at(-1), 'img:1');
  assert.equal(valueOf(gate, '--severity'), 'CRITICAL,HIGH');
  assert.ok(gate.includes('--ignore-unfixed'));
  assert.equal(valueOf(gate, '--scanners'), 'vuln');
  assert.equal(valueOf(gate, '--ignorefile'), IGNOREFILE);
  assert.equal(valueOf(gate, '--exit-code'), String(FINDINGS));
});

test('the gate never reads a trivy.yaml from the working directory', () => {
  const [{ gate, sarif }] = scanPlan({ images: [{ name: 'node', ref: 'img:1' }], sarifDir: '/out' });
  for (const args of [gate, sarif.args]) assert.equal(valueOf(args, '--config'), '');
});

test('the accept list ships next to the scanner', () => {
  assert.equal(IGNOREFILE, path.join(dockerDir, '.trivyignore.yaml'));
  assert.ok(existsSync(IGNOREFILE));
});

test('writes one SARIF report per variant, unfixed findings included, only when asked', () => {
  assert.equal(scanPlan({ images: [{ name: 'node', ref: 'img:1' }] })[0].sarif, undefined);
  const plan = scanPlan({ images: scanImages({ tag: 'latest' }), sarifDir: '/out' });
  const [first, second] = plan.map(step => step.sarif);
  assert.equal(valueOf(first.args, '--format'), 'sarif');
  assert.equal(valueOf(first.args, '--output'), path.join('/out', 'base.sarif'));
  assert.equal(first.file, path.join('/out', 'base.sarif'));
  assert.equal(second.file, path.join('/out', 'generic.sarif'));
  assert.equal(valueOf(first.args, '--severity'), 'CRITICAL,HIGH');
  assert.ok(!first.args.includes('--ignore-unfixed'));
  assert.ok(!first.args.includes('--exit-code'));
  assert.equal(valueOf(first.args, '--ignorefile'), IGNOREFILE);
});

test('the SARIF category follows the variant, not the tag, so alerts close when a later build fixes them', () => {
  const sarif = { version: '2.1.0', runs: [{ tool: { driver: { name: 'Trivy' } }, results: [] }] };
  const categorized = withCategory(sarif, 'node');
  assert.deepEqual(categorized.runs[0].automationDetails, { id: 'container-image/node/' });
  assert.equal(categorized.runs[0].tool.driver.name, 'Trivy');
  assert.equal(sarif.runs[0].automationDetails, undefined);
});

test('the outcome separates findings from scanner failures', () => {
  assert.equal(scanOutcome([0, 0, 0]), 0);
  assert.equal(scanOutcome([0, FINDINGS, 0]), 3);
  assert.equal(scanOutcome([FINDINGS, 1, 0]), 1);
  assert.equal(scanOutcome([null]), 1);
});

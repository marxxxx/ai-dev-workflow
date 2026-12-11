#!/usr/bin/env node
// Scans the agent images with Trivy: the gate CI applies before it publishes, and the nightly rescan of
// the published images. It fails on CRITICAL and HIGH vulnerabilities that have a fixed version and are
// not accepted in docker/.trivyignore.yaml.
//   node docker/scan.mjs [--tag latest]                          the locally built base, test and dind scan images (docker/build.mjs)
//   node docker/scan.mjs --published                             the pinned base digest and the published composition (node docker/build.mjs published)
//   node docker/scan.mjs --image <ref>                           exactly that one image (the base image)
//   node docker/scan.mjs --fs <path>                             a source tree (the Features): vulnerabilities and secrets
//   [--sarif-dir <dir>]  also writes <name>.sarif per image (CRITICAL/HIGH, unfixed included) for code scanning
// Exit code: 0 clean, 3 vulnerable, 1 the scan itself failed. Trivy comes from PATH, or from $TRIVY.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertTag, BASE, PUBLISHED_IMAGE, VARIANTS } from './build.mjs';

const DOCKER_DIR = fileURLToPath(new URL('.', import.meta.url));
export const IGNOREFILE = path.join(DOCKER_DIR, '.trivyignore.yaml');
// Trivy's exit code for "vulnerabilities found", distinct from the 1 it uses for its own errors.
export const FINDINGS = 4;
const GATE_SEVERITY = 'CRITICAL,HIGH';

function loadFeaturesConfig() {
  return JSON.parse(readFileSync(path.join(DOCKER_DIR, '../agent-src/config/features.json'), 'utf8'));
}

export function scanImages({ tag = 'latest', published = false, image, featuresConfig } = {}) {
  if (image !== undefined) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(image)) throw new Error(`invalid image reference: ${image}`);
    return [{ name: 'base', ref: image }];
  }
  if (published) {
    const { base } = featuresConfig ?? loadFeaturesConfig();
    if (typeof base !== 'string') throw new Error('features.json has no pinned base digest (base): nothing published to scan');
    return [{ name: 'base', ref: base }, { name: 'published', ref: `${PUBLISHED_IMAGE}:latest` }];
  }
  assertTag(tag);
  return [{ name: 'base', ref: `${BASE.image}:${tag}` }, ...VARIANTS.map(variant => ({ name: variant.stack, ref: `${variant.image}:${tag}` }))];
}

// --config '' keeps a trivy.yaml in the working directory from changing what passes the gate.
const common = ['--config', '', '--scanners', 'vuln', '--ignorefile', IGNOREFILE, '--no-progress'];

// A source tree (the published Features: install scripts, package.json and lockfiles), same gate and accept list.
export function fsScanArgs(dir) {
  if (!/^[A-Za-z0-9._][A-Za-z0-9._/-]*$/.test(dir)) throw new Error(`invalid path: ${dir}`);
  return ['fs', '--config', '', '--scanners', 'vuln,secret', '--ignorefile', IGNOREFILE, '--no-progress', '--skip-dirs', '**/node_modules',
    '--severity', GATE_SEVERITY, '--ignore-unfixed', '--exit-code', String(FINDINGS), dir];
}

export function scanPlan({ images, sarifDir }) {
  return images.map(({ name, ref }) => {
    const step = {
      name,
      gate: ['image', ...common, '--severity', GATE_SEVERITY, '--ignore-unfixed', '--exit-code', String(FINDINGS), ref],
    };
    if (sarifDir !== undefined) {
      const file = path.join(sarifDir, `${name}.sarif`);
      step.sarif = { file, args: ['image', ...common, '--severity', GATE_SEVERITY, '--format', 'sarif', '--output', file, ref] };
    }
    return step;
  });
}

// Code scanning keys an analysis by its category; one per image lets a later scan close fixed alerts.
export function withCategory(sarif, name) {
  return { ...sarif, runs: sarif.runs.map(run => ({ ...run, automationDetails: { id: `container-image/${name}/` } })) };
}

export function scanOutcome(statuses) {
  if (statuses.some(status => status !== 0 && status !== FINDINGS)) return 1;
  return statuses.includes(FINDINGS) ? 3 : 0;
}

function option(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function trivy(args) {
  console.log(`\n> trivy ${args.map(arg => (arg === '' ? "''" : arg)).join(' ')}`);
  const result = spawnSync(process.env.TRIVY || 'trivy', args, { stdio: 'inherit' });
  if (result.error) console.error(`could not run trivy: ${result.error.message}`);
  return result.status;
}

function main(args) {
  const fsPath = option(args, '--fs');
  if (fsPath !== undefined) {
    const status = trivy(fsScanArgs(fsPath));
    const outcome = scanOutcome([status]);
    console.log(outcome === 0 ? '\nNo fixable CRITICAL or HIGH vulnerabilities or secrets.' : outcome === 3 ? '\nFindings above: fix them, or accept them in docker/.trivyignore.yaml.' : '\nThe scan failed.');
    return outcome;
  }
  const sarifDir = option(args, '--sarif-dir');
  const images = scanImages({ tag: option(args, '--tag'), published: args.includes('--published'), image: option(args, '--image') });
  if (sarifDir !== undefined) mkdirSync(sarifDir, { recursive: true });
  const statuses = [];
  for (const step of scanPlan({ images, sarifDir })) {
    statuses.push(trivy(step.gate));
    if (!step.sarif) continue;
    const status = trivy(step.sarif.args);
    statuses.push(status);
    if (status === 0) writeFileSync(step.sarif.file, JSON.stringify(withCategory(JSON.parse(readFileSync(step.sarif.file, 'utf8')), step.name)));
  }
  const outcome = scanOutcome(statuses);
  if (outcome === 0) console.log('\nNo fixable CRITICAL or HIGH vulnerabilities.');
  else if (outcome === 3) console.log(`\nFixable CRITICAL or HIGH vulnerabilities found (see above). Fix them, or accept them in ${IGNOREFILE}.`);
  else console.error('\nThe scan failed.');
  return outcome;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

// The throwaway workspace `devcontainer build` turns into a test image: a devcontainer.json on the base image
// that lists the Features of one stack, next to local copies of the Features (the GHCR ids of installsAfter
// resolve only after publication, so copyFeatures points them at ./<id>).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { copyFeatures } from '../features/run-tests.mjs';

const COMMON = ['toolstack', 'claude-code', 'codex', 'opencode', 'superpowers', 'serena', 'playwright', 'context7', 'github-cli', 'tea', 'azure-cli'];
// No docker-in-docker: its smoke is the Feature test.
export const TEST_COMPOSITIONS = {
  generic: COMMON,
  node: [...COMMON, 'node-stack'],
  dotnet: [...COMMON, 'dotnet-stack'],
};

export function fixtureConfig({ stack, baseImage, featureRef = id => `./${id}` }) {
  const ids = TEST_COMPOSITIONS[stack];
  if (!ids) throw new Error(`unknown stack "${stack}"`);
  return {
    image: baseImage,
    features: Object.fromEntries(ids.map(id => [featureRef(id), {}])),
    remoteUser: 'dev',
    workspaceMount: 'source=${localWorkspaceFolder},target=/workspace,type=bind',
    workspaceFolder: '/workspace',
  };
}

// A fresh workspace under tmp with .devcontainer/devcontainer.json and .devcontainer/<id>/ for every Feature.
export function prepareFixture({ stack, baseImage, featuresDir, tmp }) {
  const workspace = mkdtempSync(path.join(tmp, `adw-${stack}-`));
  const dir = path.join(workspace, '.devcontainer');
  mkdirSync(dir);
  copyFeatures(path.join(featuresDir, 'src'), dir);
  writeFileSync(path.join(dir, 'devcontainer.json'), `${JSON.stringify(fixtureConfig({ stack, baseImage }), null, 2)}\n`);
  return workspace;
}

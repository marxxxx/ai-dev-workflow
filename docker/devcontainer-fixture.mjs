// The throwaway workspace `devcontainer build` turns into a test image: a devcontainer.json on the base image
// that lists the Features of one stack, next to local copies of the Features (the GHCR ids of installsAfter
// resolve only after publication, so copyFeatures points them at ./<id>).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { adwMounts, OUTBOX_DIR, workspaceVolumeMount } from '../agent-src/lib/constants.mjs';
import { volumeSlug } from '../agent-src/lib/identity.mjs';
import { copyFeatures } from '../features/run-tests.mjs';

const COMMON = ['toolstack', 'claude-code', 'codex', 'opencode', 'mistral-vibe', 'superpowers', 'serena', 'playwright', 'context7', 'github-cli', 'tea', 'azure-cli'];
// The images verify-runtime.sh runs. No docker-in-docker: its smoke is the Feature test.
export const TEST_COMPOSITIONS = {
  generic: COMMON,
  node: [...COMMON, 'node-stack'],
  dotnet: [...COMMON, 'dotnet-stack'],
};
// Built and image-scanned only: docker-in-docker needs a privileged container, its runtime is the Feature test.
export const SCAN_COMPOSITIONS = {
  dind: [...COMMON, 'docker-in-docker'],
};
const COMPOSITIONS = { ...TEST_COMPOSITIONS, ...SCAN_COMPOSITIONS };

// ids overrides the stack's composition (the published fixture). volumeName names the volumes: unique per workspace,
// or a run would start on the volumes an aborted one left behind.
export function fixtureConfig({ stack, baseImage, featureRef = id => `./${id}`, ids = COMPOSITIONS[stack], volumeName = 'adw-fixture' }) {
  if (!ids) throw new Error(`unknown stack "${stack}"`);
  return {
    image: baseImage,
    features: Object.fromEntries(ids.map(id => [featureRef(id), {}])),
    remoteUser: 'dev',
    workspaceMount: workspaceVolumeMount(volumeName),
    workspaceFolder: '/workspace',
    mounts: adwMounts(volumeName, ids),
  };
}

const ADW_FEATURE = /^ghcr\.io\/marxxxx\/ai-dev-workflow\/([^/:@]+)[:@]/;

// A devcontainer.json as adw writes it, built from this checkout instead of GHCR: every adw Feature points at its
// local copy (./<id>), and the base (`image`, or `build.args.BASE_IMAGE` with the certificates Dockerfile) is
// baseImage. The Feature options and order stay; Features from other registries stay as they are.
export function localizeFeatures(config, { baseImage }) {
  const local = structuredClone(config);
  if (local.features) {
    local.features = Object.fromEntries(Object.entries(local.features).map(([ref, options]) => {
      const id = ADW_FEATURE.exec(ref)?.[1];
      return [id ? `./${id}` : ref, options];
    }));
  }
  if (local.build) local.build.args = { ...local.build.args, BASE_IMAGE: baseImage };
  else local.image = baseImage;
  return local;
}

// The host repository the workspace volume is seeded from: a commit on main (git config of the developer's machine
// is not used) and the outbox directory the container pushes to.
export const FIXTURE_ORIGIN = 'https://example.invalid/fixture.git';

function initRepository(workspace) {
  mkdirSync(path.join(workspace, OUTBOX_DIR), { recursive: true });
  writeFileSync(path.join(workspace, OUTBOX_DIR, '.gitkeep'), '');
  writeFileSync(path.join(workspace, '.gitignore'), '.devcontainer/\n.adw/outbox/*\n!.adw/outbox/.gitkeep\n');
  writeFileSync(path.join(workspace, 'README.md'), 'adw fixture\n');
  const git = (...args) => {
    const result = spawnSync('git', ['-C', workspace, '-c', 'user.name=adw fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${workspace}: ${result.error?.message ?? result.stderr}`);
  };
  git('init', '-b', 'main');
  git('remote', 'add', 'origin', FIXTURE_ORIGIN);
  git('add', '.gitignore', 'README.md', `${OUTBOX_DIR}/.gitkeep`);
  git('commit', '-m', 'fixture');
}

// A fresh workspace under tmp with .devcontainer/devcontainer.json and .devcontainer/<id>/ for every Feature, a git
// repository with one commit on main and .adw/outbox/.gitkeep (the workspace volume is seeded from that repository).
// With config (a devcontainer.json object as adw generates it), that config is written, localized.
export function prepareFixture({ stack, baseImage, featuresDir, tmp, config }) {
  const workspace = mkdtempSync(path.join(tmp, `adw-${stack}-`));
  const dir = path.join(workspace, '.devcontainer');
  mkdirSync(dir);
  copyFeatures(path.join(featuresDir, 'src'), dir);
  const written = config ? localizeFeatures(config, { baseImage }) : fixtureConfig({ stack, baseImage, volumeName: volumeSlug(path.basename(workspace)) });
  writeFileSync(path.join(dir, 'devcontainer.json'), `${JSON.stringify(written, null, 2)}\n`);
  initRepository(workspace);
  return workspace;
}

// The widest published set, every Feature: the dotnet stack plus node-stack and docker-in-docker.
export const PUBLISHED_COMPOSITION = [...TEST_COMPOSITIONS.dotnet, 'node-stack', 'docker-in-docker'];

// A workspace that builds from what is published: the pinned base digest and ${registry}/${id}:${version}
// for every Feature, no local copies. Refuses a features.json that has no base digest yet.
export function publishedFixture({ featuresConfig, tmp }) {
  const { registry, base, features } = featuresConfig;
  if (typeof base !== 'string' || !/@sha256:[0-9a-f]{64}$/.test(base)) {
    throw new Error('features.json has no pinned base digest (base): publish the base image and pin it first');
  }
  const missing = PUBLISHED_COMPOSITION.filter(id => !features?.[id]);
  if (missing.length) throw new Error(`features.json has no version for: ${missing.join(', ')}`);
  const workspace = mkdtempSync(path.join(tmp, 'adw-published-'));
  const dir = path.join(workspace, '.devcontainer');
  mkdirSync(dir);
  const config = fixtureConfig({ baseImage: base, ids: PUBLISHED_COMPOSITION, volumeName: volumeSlug(path.basename(workspace)), featureRef: id => `${registry}/${id}:${features[id]}` });
  writeFileSync(path.join(dir, 'devcontainer.json'), `${JSON.stringify(config, null, 2)}\n`);
  return workspace;
}

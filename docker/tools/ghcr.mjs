// GHCR registry access for the published images (the base image today). Node builtins only; `fetch` is injected so tests need no network.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const ACCEPT = 'application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json';

const repositoryPath = repository => repository.replace(/^ghcr\.io\//, '');

// An anonymous pull token; null when the package does not exist or is private.
export async function ghcrToken(fetchImpl, repository) {
  const url = `https://ghcr.io/token?scope=${encodeURIComponent(`repository:${repositoryPath(repository)}:pull`)}&service=ghcr.io`;
  const response = await fetchImpl(url);
  if (response.status === 401 || response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return (await response.json()).token ?? null;
}

// The digest of repository:tag, or null while the package or tag does not exist.
export async function manifestDigest(fetchImpl, repository, tag) {
  const token = await ghcrToken(fetchImpl, repository);
  if (!token) return null;
  const url = `https://ghcr.io/v2/${repositoryPath(repository)}/manifests/${tag}`;
  const response = await fetchImpl(url, { method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept: ACCEPT } });
  if (response.status === 401 || response.status === 404) return null;
  if (!response.ok) throw new Error(`HEAD ${url}: HTTP ${response.status}`);
  return response.headers.get('docker-content-digest');
}

// Every tag of repository (follows the Link: rel="next" pagination); [] while the package does not exist.
export async function listTags(fetchImpl, repository) {
  const token = await ghcrToken(fetchImpl, repository);
  if (!token) return [];
  const tags = [];
  let url = `https://ghcr.io/v2/${repositoryPath(repository)}/tags/list?n=1000`;
  while (url) {
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 401 || response.status === 404) return tags;
    if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
    tags.push(...((await response.json()).tags ?? []));
    const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '');
    url = next ? new URL(next[1], 'https://ghcr.io').href : null;
  }
  return tags;
}

// What agent-src/config/features.json pins but GHCR does not have: the base digest (`base` is `<repository>@<digest>`
// or null) and each Feature's version tag. The release gate fails while this is not empty.
export async function unpublished(featuresConfig, fetchImpl) {
  const { registry, base, features } = featuresConfig;
  const missing = [];
  if (!base) {
    missing.push(`${registry}/base (no digest pinned)`);
  } else {
    const at = base.lastIndexOf('@');
    if (await manifestDigest(fetchImpl, base.slice(0, at), base.slice(at + 1)) === null) missing.push(`${base} (not on GHCR)`);
  }
  for (const [id, version] of Object.entries(features)) {
    if (!(await listTags(fetchImpl, `${registry}/${id}`)).includes(version)) missing.push(`${registry}/${id}:${version}`);
  }
  return missing;
}

async function main() {
  if (process.argv[2] !== 'check-published') throw new Error('usage: node docker/tools/ghcr.mjs check-published');
  const config = JSON.parse(readFileSync(new URL('../../agent-src/config/features.json', import.meta.url), 'utf8'));
  const missing = await unpublished(config, fetch);
  if (missing.length === 0) return console.log('Every pinned Feature version and the base image digest are published on GHCR.');
  console.error(`Not published on GHCR:\n${missing.map(ref => `  ${ref}`).join('\n')}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}

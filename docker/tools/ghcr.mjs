// GHCR registry access for the published images (the base image today). Node builtins only; `fetch` is injected so tests need no network.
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

// GHCR registry access for the published images and Features, and the attestations GitHub holds for them. Node
// builtins only; `fetch` is injected so tests need no network. Lookups are anonymous (what a consumer sees) unless
// `credentials` ({ username, password }) are given: the publish job passes its GITHUB_TOKEN, because GHCR creates
// new packages private.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const ACCEPT = 'application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json';
// GHCR answers these when a package does not exist or the caller may not read it.
const NO_ACCESS = new Set([401, 403, 404]);

const repositoryPath = repository => repository.replace(/^ghcr\.io\//, '');

// The credentials of the publish job: GITHUB_ACTOR and GHCR_TOKEN; undefined without a token.
export function ghcrCredentials(env) {
  return env.GHCR_TOKEN && env.GITHUB_ACTOR ? { username: env.GITHUB_ACTOR, password: env.GHCR_TOKEN } : undefined;
}

// A pull token (anonymous without credentials); null when the package does not exist or may not be read.
export async function ghcrToken(fetchImpl, repository, { credentials } = {}) {
  const url = `https://ghcr.io/token?scope=${encodeURIComponent(`repository:${repositoryPath(repository)}:pull`)}&service=ghcr.io`;
  const headers = credentials
    ? { Authorization: `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}` }
    : {};
  const response = await fetchImpl(url, { headers });
  if (NO_ACCESS.has(response.status)) return null;
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return (await response.json()).token ?? null;
}

// The digest of repository:tag (a tag or a digest), or null while the package or tag does not exist.
export async function manifestDigest(fetchImpl, repository, tag, options = {}) {
  const token = await ghcrToken(fetchImpl, repository, options);
  if (!token) return null;
  const url = `https://ghcr.io/v2/${repositoryPath(repository)}/manifests/${tag}`;
  const response = await fetchImpl(url, { method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept: ACCEPT } });
  if (NO_ACCESS.has(response.status)) return null;
  if (!response.ok) throw new Error(`HEAD ${url}: HTTP ${response.status}`);
  return response.headers.get('docker-content-digest');
}

// Every tag of repository (follows the Link: rel="next" pagination); [] while the package does not exist. A page
// after the first that fails throws: a partial list would hide published tags.
export async function listTags(fetchImpl, repository, options = {}) {
  const token = await ghcrToken(fetchImpl, repository, options);
  if (!token) return [];
  const tags = [];
  let url = `https://ghcr.io/v2/${repositoryPath(repository)}/tags/list?n=1000`;
  for (let page = 0; url; page += 1) {
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    if (page === 0 && NO_ACCESS.has(response.status)) return [];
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

// Whether github.repository holds an attestation of the given predicate type (provenance, sbom) for digest.
async function attested(fetchImpl, github, digest, predicateType) {
  const url = `https://api.github.com/repos/${github.repository}/attestations/${digest}?predicate_type=${predicateType}&per_page=1`;
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${github.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return ((await response.json()).attestations ?? []).length > 0;
}

// The digests the attest job still has to sign: the base image (`<baseRepository>:latest` and the pinned base digest,
// each with provenance and an SBOM) and every pinned Feature version (provenance), each with the attestations it
// lacks. Asking GitHub instead of comparing tags before and after the publish makes it idempotent: a run whose attest
// job failed, or that published nothing new, still signs what an earlier run left unsigned.
export async function attestationPlan({ config, baseRepository, fetchImpl, credentials, github }) {
  const subjects = [];
  const latest = await manifestDigest(fetchImpl, baseRepository, 'latest', { credentials });
  if (!latest) throw new Error(`${baseRepository}:latest is not on GHCR`);
  subjects.push({ subject: baseRepository, digest: latest, sbom: true });
  if (config.base) {
    const at = config.base.lastIndexOf('@');
    const [repository, digest] = [config.base.slice(0, at), config.base.slice(at + 1)];
    if (digest !== latest && await manifestDigest(fetchImpl, repository, digest, { credentials })) {
      subjects.push({ subject: repository, digest, sbom: true });
    }
  }
  for (const [id, version] of Object.entries(config.features)) {
    const subject = `${config.registry}/${id}`;
    const digest = await manifestDigest(fetchImpl, subject, version, { credentials });
    if (!digest) throw new Error(`${subject}:${version} is not on GHCR`);
    subjects.push({ subject, digest, sbom: false });
  }
  const plan = [];
  for (const { subject, digest, sbom } of subjects) {
    const provenance = !(await attested(fetchImpl, github, digest, 'provenance'));
    const sbomMissing = sbom && !(await attested(fetchImpl, github, digest, 'sbom'));
    if (provenance || sbomMissing) plan.push({ subject, digest, provenance, sbom: sbomMissing });
  }
  return plan;
}

const USAGE = 'usage: node docker/tools/ghcr.mjs check-published | attest-plan --base-repository <ghcr.io/owner/repo/base>';

// check-published stays anonymous (consumers pull anonymously); attest-plan authenticates with GHCR_TOKEN and asks
// the GitHub API with GITHUB_TOKEN about GITHUB_REPOSITORY. Returns the exit code.
export async function main(argv, { config, env = process.env, fetchImpl = fetch, log = console.log, error = console.error } = {}) {
  const featuresConfig = config ?? JSON.parse(readFileSync(new URL('../../agent-src/config/features.json', import.meta.url), 'utf8'));
  if (argv[0] === 'check-published') {
    const missing = await unpublished(featuresConfig, fetchImpl);
    if (missing.length === 0) {
      log('Every pinned Feature version and the base image digest are published on GHCR.');
      return 0;
    }
    error(`Not published on GHCR:\n${missing.map(ref => `  ${ref}`).join('\n')}`);
    return 1;
  }
  const at = argv.indexOf('--base-repository');
  if (argv[0] === 'attest-plan' && at !== -1 && argv[at + 1]) {
    for (const name of ['GITHUB_TOKEN', 'GITHUB_REPOSITORY']) if (!env[name]) throw new Error(`attest-plan needs ${name}`);
    const plan = await attestationPlan({
      config: featuresConfig, baseRepository: argv[at + 1], fetchImpl, credentials: ghcrCredentials(env),
      github: { repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN },
    });
    log(JSON.stringify(plan));
    return 0;
  }
  error(USAGE);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((failure) => { console.error(failure.message); process.exitCode = 1; });
}

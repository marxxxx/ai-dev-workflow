import assert from 'node:assert/strict';
import test from 'node:test';
import { attestationPlan, ghcrCredentials, listTags, main, manifestDigest, unpublished } from '../tools/ghcr.mjs';

const respond = (status, body = {}, headers = {}) => ({
  status, ok: status >= 200 && status < 300, json: async () => body, headers: { get: name => headers[name.toLowerCase()] ?? null },
});

// packages: { 'owner/repo/id': { tags: [...], digests: [sha256...] } } or a bare tag array. Unknown packages answer 401 like GHCR.
function fakeGhcr(packages) {
  const entry = path => { const found = packages[path]; return Array.isArray(found) ? { tags: found, digests: [] } : found; };
  return async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/token') {
      const path = parsed.searchParams.get('scope').replace(/^repository:/, '').replace(/:pull$/, '');
      return entry(path) ? respond(200, { token: 't' }) : respond(401);
    }
    const match = /^\/v2\/(.+)\/(tags\/list|manifests\/(.+))$/.exec(parsed.pathname);
    const found = match && entry(match[1]);
    if (!found) return respond(404);
    if (match[2] === 'tags/list') return respond(200, { tags: found.tags });
    const reference = decodeURIComponent(match[3]);
    if (options.method !== 'HEAD' || !(found.tags.includes(reference) || found.digests.includes(reference))) return respond(404);
    return respond(200, {}, { 'docker-content-digest': `sha256:${'a'.repeat(64)}` });
  };
}

test('manifestDigest returns null for 404 and for a missing package', async () => {
  const fetch = fakeGhcr({ 'o/r/tea': ['1.0.0'] });
  assert.equal(await manifestDigest(fetch, 'ghcr.io/o/r/tea', '1.0.0'), `sha256:${'a'.repeat(64)}`);
  assert.equal(await manifestDigest(fetch, 'ghcr.io/o/r/tea', '9.9.9'), null);
  assert.equal(await manifestDigest(fetch, 'ghcr.io/o/r/none', '1.0.0'), null);
});

test('listTags returns the tags of a package, [] when it does not exist', async () => {
  const fetch = fakeGhcr({ 'o/r/tea': ['1.0.0', '1', 'latest'] });
  assert.deepEqual(await listTags(fetch, 'ghcr.io/o/r/tea'), ['1.0.0', '1', 'latest']);
  assert.deepEqual(await listTags(fetch, 'ghcr.io/o/r/none'), []);
});

test('unpublished lists a Feature version missing on GHCR and a null base', async () => {
  const fetch = fakeGhcr({ 'marxxxx/ai-dev-workflow/tea': ['1.0.0'] });
  assert.deepEqual(await unpublished({ registry: 'ghcr.io/marxxxx/ai-dev-workflow', base: null, features: { tea: '1.0.1' } }, fetch),
    ['ghcr.io/marxxxx/ai-dev-workflow/base (no digest pinned)', 'ghcr.io/marxxxx/ai-dev-workflow/tea:1.0.1']);
});

test('unpublished is empty when the base digest and every Feature version exist', async () => {
  const digest = `sha256:${'b'.repeat(64)}`;
  const fetch = fakeGhcr({
    'o/r/base': { tags: ['latest'], digests: [digest] },
    'o/r/tea': ['1.0.1'],
    'o/r/toolstack': ['1.0.5', '1'],
  });
  assert.deepEqual(await unpublished({ registry: 'ghcr.io/o/r', base: `ghcr.io/o/r/base@${digest}`, features: { tea: '1.0.1', toolstack: '1.0.5' } }, fetch), []);
});

test('unpublished reports a pinned base digest that is not on GHCR and an unknown package', async () => {
  const fetch = fakeGhcr({ 'o/r/base': { tags: ['latest'], digests: [] } });
  const digest = `sha256:${'c'.repeat(64)}`;
  assert.deepEqual(await unpublished({ registry: 'ghcr.io/o/r', base: `ghcr.io/o/r/base@${digest}`, features: { tea: '1.0.0' } }, fetch),
    [`ghcr.io/o/r/base@${digest} (not on GHCR)`, 'ghcr.io/o/r/tea:1.0.0']);
});

// Records every request; `routes` maps a URL (without the query, or with it) to a response or a function of the request.
function recorder(routes) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    const parsed = new URL(url);
    const route = routes[url] ?? routes[`${parsed.origin}${parsed.pathname}`];
    if (route === undefined) return respond(404);
    return typeof route === 'function' ? route(url, options) : route;
  };
  return { fetch, calls };
}
const TOKEN_URL = 'https://ghcr.io/token';
const credentials = { username: 'octo', password: 'gh-token' };

test('ghcrToken sends Basic credentials when given and none without', async () => {
  const { fetch, calls } = recorder({ [TOKEN_URL]: respond(200, { token: 't' }), 'https://ghcr.io/v2/o/r/tea/manifests/1.0.0': respond(200, {}, { 'docker-content-digest': 'sha256:d' }) });
  assert.equal(await manifestDigest(fetch, 'ghcr.io/o/r/tea', '1.0.0', { credentials }), 'sha256:d');
  assert.equal(calls[0].options.headers.Authorization, `Basic ${Buffer.from('octo:gh-token').toString('base64')}`);
  assert.equal(calls[1].options.headers.Authorization, 'Bearer t');
  calls.length = 0;
  await manifestDigest(fetch, 'ghcr.io/o/r/tea', '1.0.0');
  assert.equal(calls[0].options.headers?.Authorization, undefined);
});

test('a 403 from the token endpoint means no access, like 401: null digest, no tags', async () => {
  const { fetch } = recorder({ [TOKEN_URL]: respond(403) });
  assert.equal(await manifestDigest(fetch, 'ghcr.io/o/r/tea', '1.0.0'), null);
  assert.deepEqual(await listTags(fetch, 'ghcr.io/o/r/tea'), []);
});

test('manifestDigest: HEAD 401, 403 and 404 are null, another error throws', async () => {
  for (const status of [401, 403, 404]) {
    const { fetch } = recorder({ [TOKEN_URL]: respond(200, { token: 't' }), 'https://ghcr.io/v2/o/r/tea/manifests/1.0.0': respond(status) });
    assert.equal(await manifestDigest(fetch, 'ghcr.io/o/r/tea', '1.0.0'), null, `HTTP ${status}`);
  }
  const { fetch } = recorder({ [TOKEN_URL]: respond(200, { token: 't' }), 'https://ghcr.io/v2/o/r/tea/manifests/1.0.0': respond(500) });
  await assert.rejects(manifestDigest(fetch, 'ghcr.io/o/r/tea', '1.0.0'), /HTTP 500/);
});

test('listTags follows the Link pagination', async () => {
  const list = 'https://ghcr.io/v2/o/r/tea/tags/list';
  const { fetch, calls } = recorder({
    [TOKEN_URL]: respond(200, { token: 't' }),
    [`${list}?n=1000`]: respond(200, { tags: ['1.0.0', '1'] }, { link: '</v2/o/r/tea/tags/list?n=1000&last=1>; rel="next"' }),
    [`${list}?n=1000&last=1`]: respond(200, { tags: ['latest'] }),
  });
  assert.deepEqual(await listTags(fetch, 'ghcr.io/o/r/tea'), ['1.0.0', '1', 'latest']);
  assert.equal(calls.length, 3);
});

test('listTags: a missing package on the first page is [], a 401/403/404 on a later page throws', async () => {
  const list = 'https://ghcr.io/v2/o/r/tea/tags/list';
  for (const status of [401, 403, 404]) {
    const first = recorder({ [TOKEN_URL]: respond(200, { token: 't' }), [`${list}?n=1000`]: respond(status) });
    assert.deepEqual(await listTags(first.fetch, 'ghcr.io/o/r/tea'), [], `first page HTTP ${status}`);
    const later = recorder({
      [TOKEN_URL]: respond(200, { token: 't' }),
      [`${list}?n=1000`]: respond(200, { tags: ['1.0.0'] }, { link: `<${list}?n=1000&last=1.0.0>; rel="next"` }),
      [`${list}?n=1000&last=1.0.0`]: respond(status),
    });
    await assert.rejects(listTags(later.fetch, 'ghcr.io/o/r/tea'), new RegExp(`HTTP ${status}`));
  }
});

// GHCR packages in o/r (tag → digest), and the attestations GitHub holds per digest (predicate types).
function fakeRegistryAndAttestations({ packages, attestations = {}, attestationStatus = {} }) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    const parsed = new URL(url);
    if (parsed.origin === 'https://api.github.com') {
      const match = /^\/repos\/owner\/repo\/attestations\/(.+)$/.exec(parsed.pathname);
      const digest = decodeURIComponent(match[1]);
      if (attestationStatus[digest]) return respond(attestationStatus[digest]);
      const types = attestations[digest] ?? [];
      const wanted = parsed.searchParams.get('predicate_type');
      const found = types.filter(type => type === wanted).map(() => ({ bundle_url: 'x' }));
      return found.length ? respond(200, { attestations: found }) : respond(404);
    }
    if (parsed.pathname === '/token') return respond(200, { token: 't' });
    const match = /^\/v2\/o\/r\/([^/]+)\/manifests\/(.+)$/.exec(parsed.pathname);
    const digest = match && packages[match[1]]?.[decodeURIComponent(match[2])];
    return digest ? respond(200, {}, { 'docker-content-digest': digest }) : respond(404);
  };
  return { fetch, calls };
}
const sha = c => `sha256:${c.repeat(64)}`;
const github = { repository: 'owner/repo', token: 'gh-token' };

test('attestationPlan lists every published digest that lacks an attestation, also on a run that published nothing', async () => {
  const { fetch, calls } = fakeRegistryAndAttestations({
    packages: { base: { latest: sha('b') }, tea: { '1.0.0': sha('1') }, toolstack: { '1.0.0': sha('2') } },
    attestations: { [sha('2')]: ['provenance'], [sha('b')]: ['provenance'] },
  });
  const plan = await attestationPlan({
    config: { registry: 'ghcr.io/o/r', base: null, features: { tea: '1.0.0', toolstack: '1.0.0' } },
    baseRepository: 'ghcr.io/o/r/base', fetchImpl: fetch, credentials, github,
  });
  assert.deepEqual(plan, [
    { subject: 'ghcr.io/o/r/base', digest: sha('b'), provenance: false, sbom: true },
    { subject: 'ghcr.io/o/r/tea', digest: sha('1'), provenance: true, sbom: false },
  ]);
  const api = calls.find(call => call.url.startsWith('https://api.github.com'));
  assert.equal(api.options.headers.Authorization, 'Bearer gh-token');
  const token = calls.find(call => call.url.startsWith('https://ghcr.io/token'));
  assert.match(token.options.headers.Authorization, /^Basic /);
});

test('attestationPlan also covers a pinned base digest other than latest, and is empty when all is attested', async () => {
  const { fetch } = fakeRegistryAndAttestations({
    packages: { base: { latest: sha('b'), [sha('a')]: sha('a') }, tea: { '1.0.0': sha('1') } },
    attestations: { [sha('b')]: ['provenance', 'sbom'], [sha('1')]: ['provenance'] },
  });
  const config = { registry: 'ghcr.io/o/r', base: `ghcr.io/o/r/base@${sha('a')}`, features: { tea: '1.0.0' } };
  assert.deepEqual(await attestationPlan({ config, baseRepository: 'ghcr.io/o/r/base', fetchImpl: fetch, credentials, github }),
    [{ subject: 'ghcr.io/o/r/base', digest: sha('a'), provenance: true, sbom: true }]);
  const done = fakeRegistryAndAttestations({
    packages: { base: { latest: sha('b') }, tea: { '1.0.0': sha('1') } },
    attestations: { [sha('b')]: ['provenance', 'sbom'], [sha('1')]: ['provenance'] },
  });
  assert.deepEqual(await attestationPlan({ config: { ...config, base: null }, baseRepository: 'ghcr.io/o/r/base', fetchImpl: done.fetch, credentials, github }), []);
});

test('attestationPlan fails for a pinned Feature version or a base that is not on GHCR, and on an attestation API error', async () => {
  const config = { registry: 'ghcr.io/o/r', base: null, features: { tea: '1.0.0' } };
  const missingTea = fakeRegistryAndAttestations({ packages: { base: { latest: sha('b') } } });
  await assert.rejects(attestationPlan({ config, baseRepository: 'ghcr.io/o/r/base', fetchImpl: missingTea.fetch, credentials, github }),
    /ghcr\.io\/o\/r\/tea:1\.0\.0 is not on GHCR/);
  const missingBase = fakeRegistryAndAttestations({ packages: { tea: { '1.0.0': sha('1') } } });
  await assert.rejects(attestationPlan({ config, baseRepository: 'ghcr.io/o/r/base', fetchImpl: missingBase.fetch, credentials, github }),
    /ghcr\.io\/o\/r\/base:latest is not on GHCR/);
  const apiError = fakeRegistryAndAttestations({ packages: { base: { latest: sha('b') }, tea: { '1.0.0': sha('1') } }, attestationStatus: { [sha('b')]: 500 } });
  await assert.rejects(attestationPlan({ config, baseRepository: 'ghcr.io/o/r/base', fetchImpl: apiError.fetch, credentials, github }), /HTTP 500/);
});

test('ghcrCredentials reads GITHUB_ACTOR and GHCR_TOKEN, and is undefined without a token', () => {
  assert.deepEqual(ghcrCredentials({ GITHUB_ACTOR: 'octo', GHCR_TOKEN: 'x' }), { username: 'octo', password: 'x' });
  assert.equal(ghcrCredentials({ GITHUB_ACTOR: 'octo' }), undefined);
  assert.equal(ghcrCredentials({ GITHUB_TOKEN: 'x', GITHUB_ACTOR: 'octo' }), undefined);
});

function cliIo() {
  const out = [];
  const err = [];
  return { out, err, io: { log: line => out.push(line), error: line => err.push(line) } };
}

test('check-published exits 0 when everything is published and 1 listing what is missing, always anonymously', async () => {
  const digest = sha('b');
  const config = { registry: 'ghcr.io/o/r', base: `ghcr.io/o/r/base@${digest}`, features: { tea: '1.0.1' } };
  const complete = fakeGhcr({ 'o/r/base': { tags: ['latest'], digests: [digest] }, 'o/r/tea': ['1.0.1'] });
  const seen = [];
  const ok = cliIo();
  const env = { GITHUB_ACTOR: 'octo', GHCR_TOKEN: 'x' };
  assert.equal(await main(['check-published'], { config, env, fetchImpl: (url, options = {}) => (seen.push(options), complete(url, options)), ...ok.io }), 0);
  assert.match(ok.out.join('\n'), /are published/);
  assert.ok(seen.every(options => !String(options.headers?.Authorization ?? '').startsWith('Basic')));
  const missing = cliIo();
  assert.equal(await main(['check-published'], { config, env, fetchImpl: fakeGhcr({}), ...missing.io }), 1);
  assert.match(missing.err.join('\n'), /ghcr\.io\/o\/r\/tea:1\.0\.1/);
});

test('attest-plan prints the plan as JSON; an unknown command exits 2', async () => {
  const { fetch } = fakeRegistryAndAttestations({ packages: { base: { latest: sha('b') }, tea: { '1.0.0': sha('1') } } });
  const config = { registry: 'ghcr.io/o/r', base: null, features: { tea: '1.0.0' } };
  const env = { GITHUB_ACTOR: 'octo', GHCR_TOKEN: 'x', GITHUB_TOKEN: 'gh-token', GITHUB_REPOSITORY: 'owner/repo' };
  const run = cliIo();
  assert.equal(await main(['attest-plan', '--base-repository', 'ghcr.io/o/r/base'], { config, env, fetchImpl: fetch, ...run.io }), 0);
  assert.deepEqual(JSON.parse(run.out.join('')), [
    { subject: 'ghcr.io/o/r/base', digest: sha('b'), provenance: true, sbom: true },
    { subject: 'ghcr.io/o/r/tea', digest: sha('1'), provenance: true, sbom: false },
  ]);
  const bad = cliIo();
  assert.equal(await main(['nope'], { config, env, fetchImpl: fetch, ...bad.io }), 2);
  assert.match(bad.err.join('\n'), /usage/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { listTags, manifestDigest, unpublished } from '../tools/ghcr.mjs';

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

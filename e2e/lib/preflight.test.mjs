import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProbe, runPreflight, vibeAnswer } from './preflight.mjs';
import { loadConfig, harnessVersion } from './config.mjs';

const config = loadConfig();
const versions = { claude: harnessVersion(config, 'claude-code'), codex: harnessVersion(config, 'codex'), opencode: harnessVersion(config, 'opencode'),
  vibe: harnessVersion(config, 'vibe') };
const exec = (cmd, args) => {
  const k = `${cmd} ${args.join(' ')}`;
  if (k === 'harbor --version') return '0.24.0';
  if (k === 'docker info --format {{.ServerVersion}}') return '29.8.1';
  if (k.startsWith('docker image inspect')) return 'sha256:x';
  if (k.startsWith('docker run')) return `${versions.claude} (Claude Code)\ncodex-cli ${versions.codex}\n${versions.opencode}\n${k.includes('vibe --version') ? `vibe ${versions.vibe}\n` : ''}`;
  throw new Error(k);
};

test('preflight passes when everything matches', () => {
  const r = runPreflight({ config, harnesses: ['codex'], tasks: ['demo-todo'], exec, probe: () => null, authPresent: () => true, platform: 'linux', root: '/home/u/src/adw' });
  assert.deepEqual(r, { ok: true, problems: [], warnings: [] });
});

test('preflight refuses native Windows and warns for a repo on a Windows drive under WSL', () => {
  const win = runPreflight({ config, harnesses: ['codex'], tasks: ['demo-todo'], exec: () => { throw new Error('must not run'); },
    probe: () => null, authPresent: () => true, platform: 'win32', root: 'C:\\src\\adw' });
  assert.equal(win.ok, false);
  assert.deepEqual(win.problems, ['native Windows is not supported: run the E2E self-test inside WSL2 (see docs/adw-e2e/README.md)']);
  const mnt = runPreflight({ config, harnesses: ['codex'], tasks: ['demo-todo'], exec, probe: () => null, authPresent: () => true, platform: 'linux', root: '/mnt/c/src/adw' });
  assert.equal(mnt.ok, true);
  assert.match(mnt.warnings[0], /\/mnt\/c/);
});

test('preflight reports version drift, missing auth and failing model probes', () => {
  const bad = (cmd, args) => (cmd === 'harbor' ? '0.25.0' : exec(cmd, args));
  const r = runPreflight({ config, harnesses: ['codex', 'claude-code'], tasks: ['demo-todo'], exec: bad, platform: 'linux', root: '/home/u/adw',
    probe: (h) => (h === 'codex' ? 'model not supported' : null), authPresent: (h) => h !== 'claude-code' });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /harbor 0.25.0/.test(p)));
  assert.ok(r.problems.some((p) => /claude: login missing \(needed by simulated user, verifier and review\)/.test(p)));
  assert.ok(r.problems.some((p) => /codex: model probe failed: model not supported/.test(p)));
});

test('preflight extracts the version from a prefixed harbor --version output', () => {
  const ok = (cmd, args) => (cmd === 'harbor' ? 'harbor 0.24.0' : exec(cmd, args));
  const r = runPreflight({ config, harnesses: ['codex'], tasks: ['demo-todo'], exec: ok, probe: () => null, authPresent: () => true, platform: 'linux', root: '/home/u/adw' });
  assert.deepEqual(r.problems, []);
  const drift = (cmd, args) => (cmd === 'harbor' ? 'harbor 0.25.0' : exec(cmd, args));
  const d = runPreflight({ config, harnesses: ['codex'], tasks: ['demo-todo'], exec: drift, probe: () => null, authPresent: () => true, platform: 'linux', root: '/home/u/adw' });
  assert.ok(d.problems.some((p) => /harbor 0.25.0 installed/.test(p)));
});

test('preflight always requires Claude login, even for a codex-only run', () => {
  const r = runPreflight({ config, harnesses: ['codex'], tasks: ['demo-todo'], exec, platform: 'linux', root: '/home/u/adw',
    probe: () => null, authPresent: (h) => h !== 'claude-code' });
  assert.equal(r.ok, false);
  assert.ok(r.problems.includes('claude: login missing (needed by simulated user, verifier and review)'));
});

test('preflight probes the simulated-user, verifier and review models through Claude, each model once', () => {
  const calls = [];
  const cfg = { ...config, verifier: { ...config.verifier, model: 'm-shared' }, review: { ...config.review, model: 'm-shared' } };
  const r = runPreflight({ config: cfg, harnesses: ['codex'], tasks: ['demo-todo'], exec, platform: 'linux', root: '/home/u/adw',
    probe: (h, model) => { calls.push([h, model]); return model === 'm-shared' ? 'no access' : null; }, authPresent: () => true });
  assert.ok(calls.some(([h, m]) => h === 'claude-code' && m === cfg.simulatedUser.model));
  assert.equal(calls.filter(([, m]) => m === 'm-shared').length, 1);
  assert.ok(r.problems.includes('verifier model m-shared: probe failed: no access'));
  assert.ok(r.problems.includes('review model m-shared: probe failed: no access'));
});

test('preflight checks the base image of every selected task once and names the image on drift', () => {
  const cfg = { ...config, tasks: { a: { baseImage: 'img-a' }, b: { baseImage: 'img-b' }, c: { baseImage: 'img-a' } } };
  const runs = [];
  const execTwo = (cmd, args) => {
    if (cmd === 'docker' && args[0] === 'run') { runs.push(args.at(-3)); return args.at(-3) === 'img-b' ? 'nothing pinned' : exec(cmd, args); }
    return exec(cmd, args);
  };
  const r = runPreflight({ config: cfg, harnesses: ['codex'], tasks: ['a', 'b', 'c'], exec: execTwo, probe: () => null, authPresent: () => true,
    platform: 'linux', root: '/home/u/adw' });
  assert.deepEqual(runs, ['img-a', 'img-b']);
  assert.deepEqual(r.problems, [`codex: img-b does not carry pinned ${versions.codex} (rebuild with node docker/build.mjs)`]);
});

test('preflight reads the harness versions in a non-login shell, which keeps the image PATH', () => {
  const runs = [];
  const spy = (cmd, args) => { if (cmd === 'docker' && args[0] === 'run') runs.push(args); return exec(cmd, args); };
  runPreflight({ config, harnesses: ['codex'], tasks: ['demo-todo'], exec: spy, probe: () => null, authPresent: () => true, platform: 'linux', root: '/home/u/adw' });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].at(-2), '-c');
});

test('preflight reports a missing Mistral key for vibe', () => {
  const r = runPreflight({ config, harnesses: ['vibe'], tasks: ['demo-todo'], exec, platform: 'linux', root: '/home/u/adw',
    probe: () => null, authPresent: (h) => h !== 'vibe' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems, ['vibe: login missing']);
});

test('preflight probes vibe inside the task image, the other harnesses on the host', () => {
  const calls = [];
  const r = runPreflight({ config, harnesses: ['codex', 'vibe'], tasks: ['demo-todo'], exec, platform: 'linux', root: '/home/u/adw',
    probe: (...args) => { calls.push(args); return null; }, authPresent: () => true });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(calls.find(([h]) => h === 'vibe'), ['vibe', undefined, config.tasks['demo-todo'].baseImage]);
  assert.deepEqual(calls.find(([h]) => h === 'codex'), ['codex']);
});

test('preflight skips the vibe probe when no task image is there (already reported)', () => {
  const calls = [];
  const noImage = (cmd, args) => { if (cmd === 'docker' && args[0] === 'image') throw new Error('No such image'); return exec(cmd, args); };
  const r = runPreflight({ config, harnesses: ['vibe'], tasks: ['demo-todo'], exec: noImage, platform: 'linux', root: '/home/u/adw',
    probe: (...args) => { calls.push(args); return null; }, authPresent: () => true });
  assert.equal(calls.some(([h]) => h === 'vibe'), false);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /^docker image: No such image/);
});

test('preflight asks the image for vibe --version only when vibe is selected', () => {
  const scripts = [];
  const spy = (cmd, args) => { if (cmd === 'docker' && args[0] === 'run') scripts.push(args.at(-1)); return exec(cmd, args); };
  runPreflight({ config, harnesses: ['codex', 'opencode', 'claude-code'], tasks: ['demo-todo'], exec: spy, probe: () => null, authPresent: () => true, platform: 'linux', root: '/home/u/adw' });
  const r = runPreflight({ config, harnesses: ['vibe'], tasks: ['demo-todo'], exec: spy, probe: () => null, authPresent: () => true, platform: 'linux', root: '/home/u/adw' });
  assert.deepEqual(scripts, ['claude --version; codex --version; opencode --version', 'claude --version; codex --version; opencode --version; vibe --version']);
  assert.deepEqual(r.problems, []);
  const old = (cmd, args) => (cmd === 'docker' && args[0] === 'run' ? 'vibe 3.0.0\n' : exec(cmd, args));
  const drift = runPreflight({ config, harnesses: ['vibe'], tasks: ['demo-todo'], exec: old, probe: () => null, authPresent: () => true, platform: 'linux', root: '/home/u/adw' });
  assert.deepEqual(drift.problems, [`vibe: ${config.tasks['demo-todo'].baseImage} does not carry pinned ${versions.vibe} (rebuild with node docker/build.mjs)`]);
});

const vibeJson = (text) => JSON.stringify([
  { type: 'message', role: 'user', content: [{ type: 'text', text: 'Reply with exactly: OK' }] },
  { type: 'reasoning', content: [{ type: 'text', text: 'thinking' }] },
  { type: 'message', role: 'assistant', content: [{ type: 'text', text }] }]);

test('vibeAnswer reads the last assistant message of vibe -p --output json', () => {
  assert.equal(vibeAnswer(vibeJson('OK')), 'OK');
  assert.equal(vibeAnswer(JSON.stringify([{ type: 'message', role: 'assistant', content: 'O' }, { type: 'message', role: 'assistant', content: 'OK' }])), 'OK');
  assert.equal(vibeAnswer(JSON.stringify([{ type: 'message', role: 'user', content: 'OK' }])), null);
  assert.equal(vibeAnswer('Error: no API key'), null);
});

test('the vibe probe runs vibe -p in the image, passes the key by name and keeps connectors and telemetry off', () => {
  const seen = [];
  const spawn = (answer, status = 0, stderr = '') => (cmd, args, opts) => { seen.push({ cmd, args, opts }); return { status, stdout: answer, stderr }; };
  const env = { MISTRAL_API_KEY: 'mk-secret-1' };
  assert.equal(defaultProbe('vibe', config, { env, image: 'img-x', spawn: spawn(vibeJson('OK')) }), null);
  const { cmd, args, opts } = seen[0];
  assert.equal(cmd, 'docker');
  assert.deepEqual(args.slice(0, 2), ['run', '--rm']);
  for (const e of ['MISTRAL_API_KEY', `VIBE_ACTIVE_MODEL=${config.harnesses.vibe.model}`, 'VIBE_ENABLE_CONNECTORS=false', 'VIBE_ENABLE_TELEMETRY=false']) {
    assert.equal(args[args.indexOf(e) - 1], '-e', e);
  }
  assert.ok(!args.some((a) => a.includes('mk-secret-1')), 'the key never goes on the command line');
  assert.equal(opts.env.MISTRAL_API_KEY, 'mk-secret-1');
  assert.deepEqual(args.slice(-5), ['--entrypoint', 'bash', 'img-x', '-c', 'vibe -p "Reply with exactly: OK" --output json --max-turns 1 --trust']);
  assert.equal(defaultProbe('vibe', config, { env, image: 'img-x', spawn: spawn(vibeJson('I cannot do that')) }), 'I cannot do that');
  assert.equal(defaultProbe('vibe', config, { env, image: 'img-x', spawn: spawn('', 1, 'Error: Invalid API key\n') }), 'Error: Invalid API key');
});

test('the vibe probe fails when Vibe falls back from an unknown model to its default', () => {
  const notice = "Model 'bogus-model-x' is not available — running 'Mistral Large 4'. Pick another model to stop this notice.";
  const spawn = () => ({ status: 0, stdout: vibeJson('OK'), stderr: `${notice}\n` });
  assert.equal(defaultProbe('vibe', config, { env: {}, image: 'img-x', model: 'bogus-model-x', spawn }), notice);
});

test('only the vibe probe gets the Mistral key; the host CLI probes get the env their trials get', () => {
  const seen = {};
  const spawn = (h) => (cmd, args, opts) => { seen[h] = opts.env; return { status: 0, stdout: h === 'vibe' ? vibeJson('OK') : 'OK', stderr: '' }; };
  const env = { MISTRAL_API_KEY: 'mk-secret-1', CLAUDE_CODE_OAUTH_TOKEN: 'tok' };
  for (const h of ['claude-code', 'codex', 'opencode', 'vibe']) assert.equal(defaultProbe(h, config, { env, image: 'img-x', spawn: spawn(h) }), null, h);
  for (const h of ['claude-code', 'codex', 'opencode']) {
    assert.notEqual(seen[h].MISTRAL_API_KEY, 'mk-secret-1', h);
    assert.equal(seen[h].CLAUDE_CODE_OAUTH_TOKEN, 'tok', h);
  }
  assert.equal(seen.vibe.MISTRAL_API_KEY, 'mk-secret-1');
});

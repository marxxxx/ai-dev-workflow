import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEVCONTAINER_FILE } from '../../agent-src/lib/constants.mjs';
import { createJudges } from './judges.mjs';
import { removeDevcontainer, uidImageName } from './devcontainer.mjs';
import { stageCredentials } from './session.mjs';

// The devcontainer CLI's result line of `up`.
const upResult = (containerId) => ({ status: 0, stdout: `log\n${JSON.stringify({ outcome: 'success', containerId, remoteUser: 'dev', remoteWorkspaceFolder: '/workspace' })}\n`, stderr: '' });
const downs = (exec) => exec.filter((c) => c.argv.includes('down')).map((c) => c.argv[c.argv.indexOf('-p') + 1]);
const ups = (exec) => exec.filter((c) => c.argv[0] === 'npx' && c.argv.includes('up'));
const flag = (argv, name) => argv[argv.indexOf(name) + 1];
const removed = (exec) => exec.filter((c) => c.argv[1] === 'rm' && c.argv[2] === '-f').map((c) => c.argv.at(-1));
const imagesRemoved = (exec) => exec.filter((c) => c.argv[1] === 'image' && c.argv[2] === 'rm').map((c) => c.argv[3]);

const OUTCOME = { acceptance: 1 };
const LOGIN = '{"tokens":{"refresh_token":"r-secret"}}';

// createJudges with every external effect stubbed; `up` returns cid-1, cid-2, … . `over.run` replaces the docker stub,
// `over.postVerify` the judges; both see the same `buildArgs` as the real postVerify.
function setup({ fail = false, verifier = 'claude-code', postVerify = () => OUTCOME } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'adw-judges-'));
  mkdirSync(path.join(root, '.devcontainer'));
  mkdirSync(path.join(root, 'home/.codex'), { recursive: true });
  writeFileSync(path.join(root, 'home/.codex/auth.json'), LOGIN);
  const calls = []; let n = 0;
  const exec = (cmd, args, opts = {}) => {
    calls.push({ argv: [cmd, ...args], env: opts.env, input: opts.input });
    if (cmd === 'npx' && args.includes('up')) return fail ? { status: 1, stdout: '', stderr: 'boom' } : upResult(`cid-${++n}`);
    return { status: 0, stdout: '', stderr: '' };
  };
  const creds = stageCredentials({ harnesses: ['claude-code', 'codex'], env: { CLAUDE_CODE_OAUTH_TOKEN: 'tok' }, home: path.join(root, 'home') });
  const active = new Map();
  const down = (project) => { const a = active.get(project); active.delete(project); removeDevcontainer({ ...a, exec, warn: () => {} }); };
  const devcontainer = { config: { image: 'base' }, file: path.join(root, DEVCONTAINER_FILE), dir: path.join(root, '.devcontainer'), composeMode: false };
  const judges = createJudges({ projectOf: (i) => `judge-${i}`, containerDir: path.join(root, 'containers'),
    layer: { tag: 'adw-e2e:abc', devcontainer, mountPoints: [{ path: 'n_m', file: false }] }, env: { PATH: '/bin' },
    envNames: ['CLAUDE_CODE_OAUTH_TOKEN'], uid: 1000, gid: 1000, exec, run: exec, creds, active, down, postVerify });
  const config = { verifier: { harness: verifier }, review: { harness: 'claude-code' } };
  const input = { config, bundle: '/b.bundle', criteria: [{ id: 'AC1', text: 'a date shows' }], spec: 'the spec', summary: 'the summary' };
  return { root, judges, calls, active, input, verify: path.join(root, 'pv', 'verify') };
}

test('judge runs postVerify with the layer and returns its outcome', async () => {
  let seen;
  const s = setup({ postVerify: (a) => { seen = a; return OUTCOME; } });
  try {
    const onTranscript = () => {};
    assert.equal(await s.judges.judge({ ...s.input, skipVerifier: undefined, onTranscript }), OUTCOME);
    const { buildArgs, ...rest } = seen;
    assert.deepEqual(rest, { ...s.input, skipVerifier: undefined, onTranscript, env: { PATH: '/bin' }, mountPoints: [{ path: 'n_m', file: false }] });
    const argv = buildArgs({ name: 'r', checkout: '/c', readOnly: true, argv: ['x'] });
    assert.deepEqual(argv.slice(0, 3), ['run', '--rm', '-i']);
    assert.equal(ups(s.calls).length, 0);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test('the verifier execs into a dev container on its own checkout, removed right after postVerify', async () => {
  const seen = {};
  const s = setup({ postVerify: (a) => {
    seen.verifierArgv = a.buildArgs({ name: 'v', checkout: s.verify, argv: ['claude', '-p'], env: { K: 'v' } });
    a.buildArgs({ name: 'v2', checkout: s.verify, argv: ['true'] });
    seen.removedInPostVerify = removed(s.calls);
    return OUTCOME;
  } });
  try {
    // cid-1 is a container the caller started before (adw e2e: the own tests' on the work tree), cid-2 the verifier's.
    s.judges.get('/work', []);
    await s.judges.judge(s.input);
    const [, verifier] = ups(s.calls);
    assert.equal(flag(verifier.argv, '--workspace-folder'), s.verify);
    assert.equal(flag(verifier.argv, '--id-label'), 'adw.e2e.trial=judge-2');
    assert.equal(ups(s.calls).length, 2, 'one dev container per checkout');
    assert.deepEqual(seen.verifierArgv, ['exec', '-i', '-u', 'dev', '-w', '/workspace', '-e', 'CLAUDE_CODE_OAUTH_TOKEN', '-e', 'K=v', 'cid-2', 'claude', '-p']);
    assert.deepEqual(seen.removedInPostVerify, []);
    // Only the verifier's goes with judge; remove() takes the rest.
    assert.deepEqual(removed(s.calls), ['cid-2']);
    s.judges.remove();
    assert.deepEqual(removed(s.calls), ['cid-2', 'cid-1']);
    assert.ok(imagesRemoved(s.calls).includes(uidImageName(s.verify)));
    assert.equal(s.active.size, 0);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test('remove(keep) keeps the container of that checkout', () => {
  const s = setup();
  try {
    s.judges.get('/work', []);
    s.judges.get('/other', []);
    s.judges.remove('/work');
    assert.deepEqual(removed(s.calls), ['cid-2']);
    assert.equal(s.judges.get('/work', []).containerId, 'cid-1');
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test('the verifier\'s dev container goes also when postVerify throws', async () => {
  const s = setup({ postVerify: (a) => {
    a.buildArgs({ name: 'v', checkout: s.verify, argv: ['x'] });
    throw new Error('checkout exploded');
  } });
  try {
    await assert.rejects(s.judges.judge(s.input), /checkout exploded/);
    assert.deepEqual(removed(s.calls), ['cid-1']);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test('a failed up of a judge container is still torn down (by id label and checkout)', async () => {
  const s = setup({ fail: true, postVerify: (a) => {
    assert.throws(() => a.buildArgs({ name: 'v', checkout: s.verify, argv: ['x'] }), /devcontainer up failed/);
    return OUTCOME;
  } });
  try {
    await s.judges.judge(s.input);
    assert.ok(s.calls.some((c) => c.argv[1] === 'ps' && c.argv.includes('label=adw.e2e.trial=judge-1')));
    assert.ok(downs(s.calls).includes('judge-1'));
    assert.ok(imagesRemoved(s.calls).includes(uidImageName(s.verify)));
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test('judge dev containers get the login files by stdin, never as mounts', async () => {
  const seen = {};
  const s = setup({ verifier: 'codex', postVerify: (a) => {
    seen.verifierArgv = a.buildArgs({ name: 'v', checkout: s.verify, argv: ['codex', 'exec'] });
    return OUTCOME;
  } });
  try {
    await s.judges.judge(s.input);
    const write = s.calls.find((c) => c.input !== undefined);
    assert.deepEqual(write.argv.slice(0, 6), ['docker', 'exec', '-i', '-u', 'dev', 'cid-1']);
    assert.equal(write.argv.at(-1), '/home/dev/.codex/auth.json');
    assert.equal(String(write.input), LOGIN);
    const [up] = ups(s.calls);
    const config = readFileSync(flag(up.argv, '--override-config'), 'utf8');
    for (const text of [up.argv.join(' '), config, seen.verifierArgv.join(' ')]) {
      assert.doesNotMatch(text, /auth\.json|r-secret/);
    }
    // Only the judge's checkout is mounted (at the workspace), nothing with a login.
    assert.deepEqual(JSON.parse(config).mounts.map((m) => m.replace(/^source=.*,target=/, 'target=')), ['target=/workspace,type=bind']);
    assert.equal(seen.verifierArgv.includes('-v'), false);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test('a skipped verifier leaves its login out of the review\'s docker run', async () => {
  const mounts = [];
  const s = setup({ verifier: 'codex', postVerify: (a) => {
    mounts.push(a.buildArgs({ name: 'r', checkout: '/c', readOnly: true, argv: ['x'] }).some((v) => v.includes('auth.json')));
    return OUTCOME;
  } });
  try {
    await s.judges.judge(s.input);
    await s.judges.judge({ ...s.input, skipVerifier: 'verifier skipped' });
    assert.deepEqual(mounts, [true, false]);
    assert.equal(existsSync(path.join(s.root, 'containers')), false, 'no dev container for them');
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

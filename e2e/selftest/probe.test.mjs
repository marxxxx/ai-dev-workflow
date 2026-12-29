import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { isInterrupt, isQuotaError } from '../lib/llm.mjs';
import { stageLogins } from './logins.mjs';
import { probeAgent, vibeAnswer } from './probe.mjs';
import { TOKEN, vibeOutput } from './fixtures/bench.mjs';

const KEY = 'mi-key-2';

// probeAgent with really staged logins; `reply` is the docker client's result, `calls` what it was called with.
function probe(t, harness, reply) {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-probe-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name, text) => { writeFileSync(path.join(dir, name), text); return path.join(dir, name); };
  const config = { ...loadConfig(), auth: { claudeEnvFile: file('claude.env', `CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}\n`), codexAuthJson: file('codex.json', '{"tokens":{"access_token":"cx"}}'),
    opencodeCredentials: file('oc.json', JSON.stringify([{ integrationID: 'mistral', value: { type: 'key', key: KEY } }])) } };
  const staged = stageLogins({ config, harness, dir, env: { PATH: '/bin' } });
  const calls = [];
  const exec = (cmd, args, opts) => { calls.push({ args, env: opts?.env }); return calls.length === 1 ? reply : { status: 0, stdout: '', stderr: '' }; };
  const run = () => probeAgent({ config, harness, layer: { tag: 'adw-e2e:abc' }, env: staged.env, home: staged.home, uid: 1001, gid: 1002, name: 'p-1', exec });
  return { config, calls, run };
}
const line = (o) => ({ status: 0, stdout: `${JSON.stringify(o)}\n`, stderr: '' });
const GOOD = {
  'claude-code': line({ type: 'result', result: '{"ok":true}' }),
  codex: line({ type: 'item.completed', item: { type: 'agent_message', text: '{"ok":true}' } }),
  opencode: line({ type: 'text', part: { messageID: 'm', text: '{"ok":true}' } }),
  vibe: { status: 0, stdout: vibeOutput('OK'), stderr: '' },
};

test('each harness is probed with the model of its trials, in the layer image', (t) => {
  for (const [harness, reply] of Object.entries(GOOD)) {
    const p = probe(t, harness, reply);
    p.run();
    const { args } = p.calls[0];
    assert.ok(args.includes('adw-e2e:abc') && args.includes('HOST_UID=1001'), harness);
    const { model } = p.config.harnesses[harness];
    const wanted = { codex: model.split('/').at(-1), vibe: `VIBE_ACTIVE_MODEL=${model}` }[harness] ?? model;
    assert.ok(args.includes(wanted), `${harness} ${wanted}`);
    const checkout = args[args.indexOf('-v') + 1].split(':')[0];
    assert.equal(existsSync(checkout), false);
  }
});

test('a probe container gets the login of its own harness only, never on the command line', (t) => {
  for (const [harness, reply] of Object.entries(GOOD)) {
    const p = probe(t, harness, reply);
    p.run();
    const [{ args, env }] = p.calls;
    // docker passes `-e NAME` on only for a name its own environment has.
    const passed = args.flatMap((a, i) => (args[i - 1] === '-e' && !a.includes('=') && env[a] !== undefined ? [env[a]] : []));
    assert.deepEqual([...new Set(passed)], { 'claude-code': [TOKEN], vibe: [KEY] }[harness] ?? [], harness);
    const mounted = args.filter((a) => /auth\.json|credentials\.json/.test(a) && a.endsWith(':ro')).length;
    assert.equal(mounted, ['codex', 'opencode'].includes(harness) ? 1 : 0, harness);
    assert.equal(args.some((a) => a.includes(TOKEN) || a.includes(KEY)), false, harness);
    if (harness === 'vibe') for (const off of ['VIBE_ENABLE_CONNECTORS=false', 'VIBE_ENABLE_TELEMETRY=false']) assert.ok(args.includes(off), off);
  }
});

test('Vibe falling back from an unknown model to its default fails the probe, although it answers', (t) => {
  const notice = "Model 'bogus' is not available — running 'Mistral Large 4'. Pick another model to stop this notice.";
  assert.throws(probe(t, 'vibe', { ...GOOD.vibe, stderr: `adw-configure: ok\n${notice}\n` }).run, (e) => e.message === `probe (vibe): ${notice}`);
});

test('a failed probe says why; a usage limit and an interrupt stay what they are', (t) => {
  const fails = (harness, reply, re, quota = false) => assert.throws(probe(t, harness, reply).run,
    (e) => re.test(e.message) && isQuotaError(e.message) === quota && !isInterrupt(e), `${harness} ${re}`);
  fails('codex', { status: 1, stdout: '{"type":"turn.failed","error":{"message":"model not supported"}}\n', stderr: '' }, /^probe \(codex\): .*model not supported/);
  fails('claude-code', { status: 1, stdout: `${JSON.stringify({ is_error: true, result: "You've hit your session limit" })}\n`, stderr: '' }, /limit/, true);
  fails('vibe', { status: 1, stdout: '', stderr: 'Error: Invalid API key\n' }, /^probe \(vibe\): .*Invalid API key/);
  fails('vibe', { status: 1, stdout: '', stderr: 'Rate limit exceeded\n' }, /Rate limit/, true);
  fails('vibe', { status: 0, stdout: vibeOutput('I cannot do that'), stderr: '' }, /I cannot do that/);
  fails('vibe', { status: 0, stdout: 'garbage', stderr: '' }, /no answer/);
  for (const harness of ['codex', 'vibe']) assert.throws(probe(t, harness, { status: 130, stdout: '', stderr: '' }).run, isInterrupt);
});

test('a probe that timed out fails and leaves no container behind', (t) => {
  for (const harness of ['codex', 'vibe']) {
    const p = probe(t, harness, { status: null, error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) });
    assert.throws(p.run, /^Error: probe \([\w-]+\): timed out/);
    assert.deepEqual(p.calls[1].args, ['rm', '-f', 'p-1']);
  }
});

test('vibeAnswer reads the last assistant message of vibe -p --output json', () => {
  assert.equal(vibeAnswer(vibeOutput('OK')), 'OK');
  assert.equal(vibeAnswer(JSON.stringify([{ type: 'message', role: 'assistant', content: 'O' }, { type: 'message', role: 'assistant', content: 'OK' }])), 'OK');
  assert.equal(vibeAnswer(JSON.stringify([{ type: 'message', role: 'user', content: 'OK' }])), null);
  assert.equal(vibeAnswer('Error: no API key'), null);
});

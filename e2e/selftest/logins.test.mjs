import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { walk } from '../lib/fsutil.mjs';
import { stageCredentials } from '../local/session.mjs';
import { e2eBlock } from './project.mjs';
import { stageLogins } from './logins.mjs';

const entry = (integrationID, key) => ({ id: `cred_${integrationID}`, integrationID, label: 'API key', active: true, value: { type: 'key', key } });
const EXPORT = [entry('openrouter', 'or-key-1'), entry('mistral', 'mi-key-2')];
const CODEX = { auth_mode: 'chatgpt', tokens: { access_token: 'cx-acc-3', refresh_token: 'cx-ref-4' } };
// What the maintainer's own shell may hold.
const SHELL = { PATH: '/bin', HOME: '/home/me', DOCKER_HOST: 'unix:///x', MISTRAL_API_KEY: 'shell-mistral', OPENAI_API_KEY: 'shell-openai',
  CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_SUBAGENT_MODEL: 'shell-model' };

function logins(t, { claude = 'export CLAUDE_CODE_OAUTH_TOKEN="cl-tok-5"\n', codex = JSON.stringify(CODEX), opencode = JSON.stringify(EXPORT) } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'adw-logins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = { '.env': claude, 'codex.json': codex, 'oc.json': opencode };
  for (const [name, text] of Object.entries(files)) if (text !== null) writeFileSync(path.join(root, name), text);
  const config = { ...loadConfig(), root, auth: { claudeEnvFile: '.env', codexAuthJson: path.join(root, 'codex.json'), opencodeCredentials: path.join(root, 'oc.json') } };
  const dir = path.join(root, 'jobs');
  return { config, dir, stage: (harness, env = SHELL) => stageLogins({ config, harness, dir, env }) };
}

test('stageLogins: only vibe gets the Mistral key; OpenCode only its model\'s provider', (t) => {
  const { config, stage } = logins(t);
  assert.equal(config.harnesses.opencode.model.split('/')[0], 'mistral');
  for (const harness of ['claude-code', 'codex', 'opencode', 'vibe']) {
    const s = stage(harness);
    assert.equal(s.env.MISTRAL_API_KEY, harness === 'vibe' ? 'mi-key-2' : undefined, harness);
    assert.equal(s.values.includes('mi-key-2'), ['opencode', 'vibe'].includes(harness), harness);
    assert.ok(!s.values.includes('or-key-1'), harness);
    if (harness === 'opencode') {
      assert.deepEqual(JSON.parse(readFileSync(path.join(s.home, '.config/adw/opencode-credentials.json'), 'utf8')), [EXPORT[1]]);
    }
    s.cleanup();
  }
});

test('stageLogins: the caller\'s environment stays, its own harness logins do not', (t) => {
  const { stage } = logins(t);
  const { env } = stage('codex');
  assert.deepEqual(env, { PATH: '/bin', HOME: '/home/me', DOCKER_HOST: 'unix:///x', CLAUDE_CODE_OAUTH_TOKEN: 'cl-tok-5' });
});

test('stageLogins: the core finds every login it needs, and only those of the run', (t) => {
  const { config, stage } = logins(t);
  const files = { 'claude-code': [], codex: ['.codex/auth.json'], opencode: ['.config/adw/opencode-credentials.json'], vibe: [] };
  for (const harness of Object.keys(files)) {
    const s = stage(harness);
    const creds = stageCredentials({ harnesses: [harness, 'claude-code'], env: s.env, home: s.home });
    assert.deepEqual(creds.missing, [], harness);
    assert.deepEqual(walk(s.home).map((f) => path.relative(s.home, f)), files[harness], harness);
    assert.deepEqual(creds.secrets.filter((v) => !s.values.includes(v)), [], harness);
    for (const name of e2eBlock({ config, task: 'demo-todo', harness }).env) assert.ok(s.env[name], `${harness} ${name}`);
    s.cleanup();
  }
  const { env } = stage('claude-code');
  assert.equal(env.CLAUDE_CODE_SUBAGENT_MODEL, config.harnesses['claude-code'].subagentModel);
});

// Windows has no POSIX file modes.
test('stageLogins: copies are private, and cleanup may run twice', { skip: process.platform === 'win32' && 'no POSIX file modes on Windows' }, (t) => {
  const { stage } = logins(t);
  const s = stage('codex');
  const file = path.join(s.home, '.codex/auth.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(s.home).mode & 0o777, 0o700);
  s.cleanup();
  s.cleanup();
  assert.equal(existsSync(s.home), false);
});

test('stageLogins: a missing or unusable login is named without its content, and nothing stays staged', (t) => {
  const throws = (over, harness, re) => {
    const { stage, dir } = logins(t, over);
    assert.throws(() => stage(harness), (e) => re.test(e.message) && !/key-|cx-|not-json/.test(e.message), `${harness} ${re}`);
    assert.deepEqual(walk(dir), []);
  };
  throws({ claude: '' }, 'codex', /CLAUDE_CODE_OAUTH_TOKEN/);
  throws({ codex: null }, 'codex', /codex\.json/);
  throws({ codex: 'not-json cx-1' }, 'codex', /codex\.json is not valid JSON/);
  throws({ opencode: null }, 'opencode', /oc\.json/);
  throws({ opencode: JSON.stringify([EXPORT[0]]) }, 'opencode', /oc\.json.*mistral/);
  throws({ opencode: JSON.stringify([EXPORT[0]]) }, 'vibe', /oc\.json.*mistral/);
  // Another harness's login does not matter.
  const { stage } = logins(t, { codex: null, opencode: null });
  assert.equal(stage('claude-code').env.CLAUDE_CODE_OAUTH_TOKEN, 'cl-tok-5');
});

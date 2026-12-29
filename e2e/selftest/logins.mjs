// The logins of one self-test run, staged where `adw e2e` looks for a customer's: login files below a home folder of
// their own, tokens in the environment. Only what the harness under test and the judges (Claude) need.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PROXY_VARS, devcontainerConfig } from '../../agent-src/lib/container.mjs';
import { authFile, claudeToken, mistralKey, openCodeExport, secretLeaves } from '../lib/secrets.mjs';
import { AUTH_ENV, OPENCODE_LOGIN } from '../local/session.mjs';
import { selectedFor } from './project.mjs';

const SUBAGENT_MODEL = 'CLAUDE_CODE_SUBAGENT_MODEL';

// What the devcontainer.json of a demo project would copy from the caller's shell into the container (CONTEXT7_API_KEY, …),
// read from the config init writes, so that a variable added there is covered too. Proxies have to get through.
function shellNames(config, harness) {
  const written = Object.values(config.tasks).map(({ stack }) => devcontainerConfig({ name: 'demo', stack, harnesses: selectedFor(harness), backend: 'file' }));
  return [...JSON.stringify(written).matchAll(/\$\{localEnv:([^:}]+)/g)].map((m) => m[1]).filter((n) => !PROXY_VARS.includes(n));
}

// The user info of a proxy URL, whole and its password, as written and decoded. A user name on its own is a token; one before a
// password is no secret.
function proxySecrets(url) {
  const userInfo = /^(?:[a-z][\w+.-]*:\/\/)?(.+)@/i.exec(url ?? '')?.[1].replace(/:$/, '');
  if (!userInfo) return [];
  const password = userInfo.includes(':') ? userInfo.slice(userInfo.indexOf(':') + 1) : '';
  let decoded = password;
  try { decoded = decodeURIComponent(password); } catch { /* not percent-encoded */ }
  return [...new Set([userInfo, password, decoded])].filter(Boolean);
}

// `env` in the result is the whole environment for runE2e: the caller's (docker needs PATH, HOME, proxies, …) without the
// logins and keys a container could get from it, plus the staged ones. `values` are the secrets to redact; `cleanup` removes
// the copies.
// A missing or unusable login throws, naming the file but never its content.
export function stageLogins({ config, harness, dir, env: callerEnv = process.env }) {
  const home = path.join(dir, '.secrets');
  const cleanup = () => rmSync(home, { recursive: true, force: true });
  const env = { ...callerEnv };
  for (const name of [...Object.values(AUTH_ENV).flat(), SUBAGENT_MODEL, ...shellNames(config, harness)]) delete env[name];
  const values = PROXY_VARS.flatMap((name) => proxySecrets(env[name]));
  const stage = (rel, value) => {
    const to = path.join(home, rel);
    mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    writeFileSync(to, JSON.stringify(value), { mode: 0o600 });
    chmodSync(to, 0o600);
    values.push(...secretLeaves(value));
  };
  // The entries of the maintainer's OpenCode export for one provider.
  const openCodeLogin = (provider) => {
    const file = authFile(config.auth.opencodeCredentials, config.root);
    if (!existsSync(file)) throw new Error(`login missing: ${file}`);
    const entries = openCodeExport(readFileSync(file, 'utf8'), file).filter((e) => e?.integrationID === provider);
    if (!entries.length) throw new Error(`login missing: ${file} has none for ${provider}`);
    return entries;
  };

  cleanup();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    const token = claudeToken(config, callerEnv);
    if (!token) throw new Error(`login missing: put CLAUDE_CODE_OAUTH_TOKEN into ${config.auth.claudeEnvFile}`);
    env.CLAUDE_CODE_OAUTH_TOKEN = token;
    values.push(token);
    const { model, subagentModel } = config.harnesses[harness];
    if (subagentModel) env[SUBAGENT_MODEL] = subagentModel;
    if (harness === 'codex') {
      const file = authFile(config.auth.codexAuthJson, config.root);
      if (!existsSync(file)) throw new Error(`login missing: ${file}`);
      let auth;
      // The parse error would quote the file.
      try { auth = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error(`${file} is not valid JSON`); }
      stage('.codex/auth.json', auth);
    } else if (harness === 'opencode') stage(OPENCODE_LOGIN, openCodeLogin(model.split('/')[0]));
    else if (harness === 'vibe') {
      // Vibe bills the Mistral API key of the OpenCode login.
      const key = mistralKey(openCodeLogin('mistral'));
      if (!key) throw new Error(`login missing: ${config.auth.opencodeCredentials} has no API key for mistral`);
      env.MISTRAL_API_KEY = key;
      values.push(key);
    }
    return { home, env, values, cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}

// The agent under test: an acpx session in a dev container of its own (devcontainer up on the trial's work tree, then
// docker exec), on the project's Dev Container image plus the e2e layer (image.mjs). Its id label, and in compose mode
// its compose project, are per trial, and so are its state volumes.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { walk } from '../lib/fsutil.mjs';
import { isCliQuota } from '../lib/llm.mjs';
import { dockerExecArgs, launchEnv, removeDevcontainer, trialIdLabel, upDevcontainer, writeInContainer } from './devcontainer.mjs';
import { VIBE_SESSIONS } from '../lib/metrics.mjs';
import { OPENCODE_CREDENTIALS, openCodeExport, removeOpenCodeDbCredentials, scrubSecretsInTree, secretLeaves } from '../lib/secrets.mjs';

const HOME = '/home/dev';
const CLI = { 'claude-code': 'claude', codex: 'codex', opencode: 'opencode', vibe: 'vibe' };
const OPENCODE_MODEL_FILE = `${HOME}/.adw-e2e/opencode.json`;
const CLAUDE_SETTINGS = `${HOME}/.claude/settings.json`;

// Each harness's session logs (default locations in the container) → the layout metrics.mjs/ccusage.mjs read.
const LOGS = {
  'claude-code': { from: `${HOME}/.claude/projects`, to: 'agent/sessions/projects' },
  codex: { from: `${HOME}/.codex/sessions`, to: 'agent/sessions' },
  opencode: { from: `${HOME}/.local/share/opencode`, to: 'agent/opencode/xdg-data/opencode' },
  // Only the session store: Vibe's plugin store beside it is read-only, which makes docker cp fail on the host.
  vibe: { from: `${HOME}/.vibe/logs/session/unified`, to: VIBE_SESSIONS },
};

// Env names a harness may log in with; only the agent's own go into its container.
export const AUTH_ENV = {
  'claude-code': ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'],
  codex: ['OPENAI_API_KEY'],
  opencode: [],
  vibe: ['MISTRAL_API_KEY'],
};

// The staged env names (creds.envNames) that `harnesses` log in with.
export const authEnvNames = (creds, harnesses) => creds.envNames.filter((n) => harnesses.some((h) => AUTH_ENV[h]?.includes(n)));

// No config/data dir overrides: adw-configure (the postStartCommand) configures MCP and tools in the default homes.
// `cli` is the image's own claude/codex (resolved in the container), which the adapters run instead of their bundled ones.
// The model: claude-agent-acp takes it from ANTHROPIC_MODEL (as Harbor also sets it), else settings.json (writeModelConfig),
// codex-acp only from CODEX_CONFIG (it ignores argv), opencode from an OPENCODE_CONFIG file, since the image's
// wrapper overwrites OPENCODE_CONFIG_CONTENT, vibe-acp from VIBE_ACTIVE_MODEL (ACP's set_config_option would persist it
// into config.toml). Vibe runs without the Mistral account's connectors (mail, chat, … as tools) and telemetry.
export function acpCommand(harness, model, { cli = null } = {}) {
  if (harness === 'claude-code') {
    return ['env', '-u', 'CLAUDECODE', ...(model ? [`ANTHROPIC_MODEL=${model}`] : []), ...(cli ? [`CLAUDE_CODE_EXECUTABLE=${cli}`] : []), 'claude-agent-acp'];
  }
  if (harness === 'codex') {
    return ['env', 'NO_BROWSER=1', 'INITIAL_AGENT_MODE=agent-full-access', ...(model ? [`CODEX_CONFIG=${JSON.stringify({ model: model.split('/').at(-1) })}`] : []),
      ...(cli ? [`CODEX_PATH=${cli}`] : []), 'codex-acp'];
  }
  if (harness === 'opencode') return ['env', ...(model ? [`OPENCODE_CONFIG=${OPENCODE_MODEL_FILE}`] : []), 'opencode', 'acp'];
  if (harness === 'vibe') return ['env', 'VIBE_ENABLE_CONNECTORS=false', 'VIBE_ENABLE_TELEMETRY=false', ...(model ? [`VIBE_ACTIVE_MODEL=${model}`] : []), 'vibe-acp'];
  throw new Error(`unknown harness: ${harness}`);
}

export const acpxConfig = ([command, ...args], timeoutSec = 1800) => ({
  agents: { target: { command, args } }, defaultAgent: 'target', defaultPermissions: 'approve-all', ttl: 0, timeout: timeoutSec, format: 'quiet',
});

// The OpenCode 2 login: an `opencode auth export` file, relative to the home directory.
export const OPENCODE_LOGIN = '.config/adw/opencode-credentials.json';
export const OPENCODE_LOGIN_HELP = 'No OpenCode login file (~/.config/adw/opencode-credentials.json); providers then come from e2e.env only. To use an OpenCode login: ./adw.sh opencode auth login, then rerun adw e2e and let it copy the login from the dev container, or with OpenCode 2 on the host: (umask 077; mkdir -p ~/.config/adw && opencode auth export > ~/.config/adw/opencode-credentials.json)';

// Vibe's login: an API key (vibe --setup writes it to ~/.vibe/.env). A browser sign-in (OIDC) stays in the dev container.
export const VIBE_KEY_MISSING = 'MISTRAL_API_KEY (e2e.env) or ~/.vibe/.env';
export const VIBE_OIDC_HINT = "Vibe's browser sign-in (OIDC) is not carried into trials: give Vibe a Mistral API key (./adw.sh vibe --setup, or MISTRAL_API_KEY in .adw/.env)";

// MISTRAL_API_KEY in dotenv text (python-dotenv quotes it); null when unset or empty.
export function vibeApiKey(text) {
  const m = String(text).match(/^[ \t]*(?:export[ \t]+)?MISTRAL_API_KEY[ \t]*=[ \t]*(.*)$/m);
  if (!m) return null;
  let v = m[1].trim();
  const q = v.match(/^(['"])(.*)\1$/);
  v = q ? q[2] : v.replace(/[ \t]+#.*$/, '');
  return v || null;
}

// Vibe's auth_mechanism.json records a browser sign-in.
export function vibeOidc(text) {
  try { return JSON.parse(text)?.mechanism === 'oidc'; } catch { return false; }
}

const kebab = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Compose project names allow [a-z0-9_-]; the repo part gives way so the trial id survives the 63-char cap.
export function composeProject(root, trialId) {
  const id = kebab(String(trialId));
  const name = kebab(path.basename(path.resolve(root))).slice(0, 63 - 'adw-e2e-'.length - id.length - 1).replace(/-+$/, '');
  return `adw-e2e-${name}-${id}`;
}

// Which logins exist for each harness; copies nothing. `secrets` are the values to scrub from collected logs.
// A login missing under `home` is looked up under `fallbackHome` (a copy taken from the project's own dev container).
// `env` holds values read from login files that go in by name like envNames (Vibe's key); `missing` entries may carry a `hint`.
export function stageCredentials({ harnesses, env = process.env, home = homedir(), fallbackHome = null }) {
  const out = { envNames: [], env: {}, authFiles: [], secrets: [], missing: [] };
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const authFile = (harness, rel, to = path.posix.join(HOME, rel)) => {
    const from = [home, fallbackHome].filter(Boolean).map((h) => path.join(h, rel)).find((f) => existsSync(f));
    if (!from) return false;
    out.authFiles.push({ harness, from, to });
    const text = readFileSync(from, 'utf8');
    out.secrets.push(...secretLeaves(harness === 'opencode' ? openCodeExport(text, from) : JSON.parse(text)));
    return true;
  };
  for (const harness of new Set(harnesses)) {
    if (harness === 'claude-code') {
      const provider = ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'].find((n) => env[n]);
      if (env.CLAUDE_CODE_OAUTH_TOKEN) {
        out.envNames.push('CLAUDE_CODE_OAUTH_TOKEN');
        out.secrets.push(env.CLAUDE_CODE_OAUTH_TOKEN);
      } else if (provider) out.envNames.push(provider);
      else out.missing.push({ harness, what: 'CLAUDE_CODE_OAUTH_TOKEN, CLAUDE_CODE_USE_BEDROCK or CLAUDE_CODE_USE_VERTEX' });
    } else if (harness === 'codex') {
      if (authFile(harness, '.codex/auth.json')) continue;
      if (env.OPENAI_API_KEY) {
        out.envNames.push('OPENAI_API_KEY');
        out.secrets.push(env.OPENAI_API_KEY);
      } else out.missing.push({ harness, what: '~/.codex/auth.json or OPENAI_API_KEY' });
    } else if (harness === 'opencode') {
      // Optional: opencode providers may be configured by env alone.
      authFile(harness, OPENCODE_LOGIN, OPENCODE_CREDENTIALS);
    } else if (harness === 'vibe') {
      // The key goes in by name at docker exec, never as a file: vibe-acp needs it in its environment.
      const homes = [home, fallbackHome].filter(Boolean).map((h) => path.join(h, '.vibe'));
      const key = env.MISTRAL_API_KEY || homes.map((d) => vibeApiKey(read(path.join(d, '.env')))).find(Boolean);
      if (key) {
        out.envNames.push('MISTRAL_API_KEY');
        if (!env.MISTRAL_API_KEY) out.env.MISTRAL_API_KEY = key;
        out.secrets.push(key);
      } else if (homes.some((d) => vibeOidc(read(path.join(d, 'auth_mechanism.json'))))) {
        out.missing.push({ harness, what: VIBE_KEY_MISSING, hint: VIBE_OIDC_HINT });
      } else out.missing.push({ harness, what: VIBE_KEY_MISSING });
    } else throw new Error(`unknown harness: ${harness}`);
  }
  return out;
}

// `host:container` mounts of the logins `harnesses` need.
export const authMounts = (creds, harnesses) => creds.authFiles.filter((f) => harnesses.includes(f.harness)).map((f) => `${f.from}:${f.to}`);

const defaultExec = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

// 1 when a socket listens on `port` in /proc/net/tcp(6) text (state 0A), else 0.
export function listening(procNetTcp, port) {
  const hex = port.toString(16).toUpperCase().padStart(4, '0');
  return procNetTcp.split('\n').some((l) => { const f = l.trim().split(/\s+/); return f[3] === '0A' && f[1]?.endsWith(`:${hex}`); }) ? 1 : 0;
}

// `exec` has spawnSync's signature. Starts the trial's dev container on `work` (devcontainer up: its postStartCommand,
// adw-configure, has run when it returns), stages the agent's auth and opens the acpx session. `devcontainer` and `tag`
// are ensureE2eImage's; the override config goes below `containerDir`. `origin` and `host` (the sandbox's bare remotes) are
// mounted at their host paths: the clone's remote URLs then work in the container too.
export function startSession({ root, work, origin = null, host = null, harness, model, project, creds, envNames = [], exec = defaultExec, env = process.env,
  turnTimeoutSec = 1800, devcontainer, tag, containerDir, warn = (m) => console.warn(m) }) {
  const label = `agent (${harness})`;
  const idLabel = trialIdLabel(project);
  // The docker client's env: `docker exec -e NAME` copies the values from it; a key read from a login file joins it.
  const lenv = { ...launchEnv(root, env), ...creds.env };
  const dexec = (cmd, args, opts = {}) => exec(cmd, args, { ...opts, env: lenv });
  const run = (args, opts = {}) => {
    const r = dexec('docker', args, opts);
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`docker ${args[0]} failed (exit ${r.status}): ${String(r.stderr ?? '').trim().slice(-500)}`);
    return String(r.stdout ?? '');
  };
  let containerId = null; let user; let execArgs;
  const inAgent = (argv, opts) => run(execArgs(argv), opts);
  // Without it acpx starts Claude on the project's settings only: no MCP server or plugin that adw-configure registers
  // for the user, and the model in the settings.json below is ignored.
  const acpxEnv = harness === 'claude-code' ? { ACPX_CLAUDE_INCLUDE_USER_SETTINGS: '1' } : {};
  const acpxArgs = (args, opts) => execArgs(['acpx', ...args], { ...opts, env: acpxEnv });
  const writeIn = (to, input) => writeInContainer({ exec: dexec, containerId, user, to, input });
  const dir = path.join(containerDir, project);
  const teardown = () => removeDevcontainer({ containerId, composeProject: project, idLabel, checkout: work, dir, exec: dexec, warn });

  // Logins go in by name at every exec, never into the container config, so their values never reach argv or a file.
  const names = [...authEnvNames(creds, [harness]), ...envNames];
  try {
    const c = upDevcontainer({ dir, checkout: work, devcontainer, tag, idLabel, composeProject: project,
      mounts: [origin, host].filter(Boolean).map((r) => `source=${r},target=${r},type=bind`), env: lenv, exec });
    ({ containerId } = c);
    user = c.remoteUser;
    execArgs = dockerExecArgs({ containerId, user, workspace: c.remoteWorkspaceFolder, envNames: names });
    // Auth files by stdin into the default homes, owned by the user, mode 600.
    for (const f of creds.authFiles.filter((a) => a.harness === harness)) {
      writeIn(f.to, readFileSync(f.from));
      if (harness === 'opencode') inAgent(['sh', '-c', 'cd /tmp && opencode auth import --standalone "$1"; rc=$?; rm -f "$1"; exit $rc', 'sh', f.to]);
    }
    if (harness === 'claude-code') {
      // Merged after startup, so whatever the image or the project put there stays. claude-agent-acp starts a session
      // without a configured mode in Auto, whose classifier denies what acpx's approve-all would allow: start in Manual.
      const raw = inAgent(['sh', '-c', 'cat "$1" 2>/dev/null || true', 'sh', CLAUDE_SETTINGS]).trim();
      const current = raw ? JSON.parse(raw) : {};
      const settings = { ...current, ...(model ? { model } : {}), permissions: { defaultMode: 'default', ...current.permissions } };
      writeIn(CLAUDE_SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
    }
    if (model && harness === 'opencode') writeIn(OPENCODE_MODEL_FILE, `${JSON.stringify({ model })}\n`);
    // Only the claude and codex adapters run a CLI of their own; opencode and vibe are their own ACP servers.
    const cli = ['claude-code', 'codex'].includes(harness) ? inAgent(['sh', '-c', `command -v ${CLI[harness]}`]).trim() : null;
    writeFileSync(path.join(work, '.acpxrc.json'), `${JSON.stringify(acpxConfig(acpCommand(harness, model, { cli }), turnTimeoutSec), null, 2)}\n`);
    run(acpxArgs(['sessions', 'ensure']));
  } catch (e) {
    teardown();
    throw e;
  }

  return {
    // The agent's final message of the turn; acpx's own timeout fires first, ours is the backstop.
    prompt(text) {
      const r = dexec('docker', acpxArgs(['prompt', text], { interactive: true }), { input: '', timeout: (turnTimeoutSec + 60) * 1000 });
      if (r.error?.code === 'ETIMEDOUT') return Promise.reject(new Error(`${label}: timed out after ${turnTimeoutSec} s`));
      if (r.error) return Promise.reject(new Error(`${label}: ${r.error.message}`));
      if (r.status !== 0) {
        const detail = [r.stdout, r.stderr].map((s) => String(s ?? '').trim()).filter(Boolean).join(' | ');
        return Promise.reject(new Error(`${label}:${isCliQuota(harness, detail) ? ' quota:' : ''} exit ${r.status}: ${detail.slice(-500)}`));
      }
      return Promise.resolve(String(r.stdout).trim());
    },
    // Copies the harness's logs into <trialDir>/agent, drops auth copies (opencode.db credentials too), scrubs secrets;
    // always tears down.
    close(trialDir) {
      const { from, to } = LOGS[harness];
      const agentDir = path.join(trialDir, 'agent');
      let scrubbed = null;
      try {
        dexec('docker', acpxArgs(['sessions', 'close']));
        if (dexec('docker', execArgs(['test', '-d', from])).status === 0) {
          mkdirSync(path.join(trialDir, to), { recursive: true });
          run(['cp', `${containerId}:${from}/.`, path.join(trialDir, to)]);
        }
      } finally {
        // Also after a failed copy: a partial one may already hold auth copies or secrets.
        try {
          if (existsSync(agentDir)) {
            for (const f of walk(agentDir).filter((f) => path.basename(f) === 'auth.json')) rmSync(f, { force: true });
            // A failure must not skip the log scrub below.
            try { removeOpenCodeDbCredentials(agentDir); } catch (e) { warn(`! opencode.db credential removal failed: ${e.message}`); }
            scrubbed = scrubSecretsInTree(agentDir, creds.secrets);
          }
        } finally {
          teardown();
        }
      }
      return scrubbed;
    },
    appListening: (port) => listening(inAgent(['sh', '-c', 'cat /proc/net/tcp /proc/net/tcp6 2>/dev/null; true']), port),
    cliVersion: (h) => inAgent([CLI[h], '--version']).trim(),
  };
}

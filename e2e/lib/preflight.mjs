import { execFileSync, spawnSync } from 'node:child_process';
import { harnessVersion } from './config.mjs';
import { trialEnv } from './secrets.mjs';

const defaultExec = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// The answer in `vibe -p --output json` (a JSON array of session entries): the last assistant message's text, else null.
export function vibeAnswer(stdout) {
  let entries;
  try { entries = JSON.parse(stdout); } catch { return null; }
  if (!Array.isArray(entries)) return null;
  const last = entries.findLast((e) => e?.type === 'message' && e.role === 'assistant');
  if (!last) return null;
  return typeof last.content === 'string' ? last.content
    : (Array.isArray(last.content) ? last.content.map((c) => c?.text ?? '').join('') : null);
}

// Vibe is no host prerequisite: its probe runs in the task's test image, the key passed by name from the env (never on
// the command line), with the Mistral account's connectors (mail, chat, …) and telemetry off as in the trials.
function vibeProbe(h, { env, image, spawn }) {
  const r = spawn('docker', ['run', '--rm', '-e', 'MISTRAL_API_KEY', '-e', `VIBE_ACTIVE_MODEL=${h.model}`,
    '-e', 'VIBE_ENABLE_CONNECTORS=false', '-e', 'VIBE_ENABLE_TELEMETRY=false', '--entrypoint', 'bash', image, '-c',
    'vibe -p "Reply with exactly: OK" --output json --max-turns 1 --trust'],
  { encoding: 'utf8', timeout: 180000, env: { ...process.env, ...env } });
  if (r.error) return r.error.message;
  // An unknown model only earns a notice on stderr, and Vibe answers with its default model: fail on it.
  const fallback = (r.stderr ?? '').match(/^Model .* is not available.*$/m)?.[0];
  if (fallback) return fallback;
  const answer = vibeAnswer(r.stdout ?? '');
  if (r.status === 0 && /OK/.test(answer ?? '')) return null;
  return answer?.trim() || `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').at(-1) || `exit ${r.status}`;
}

// One-line model probe through the host CLI of each harness (vibe: in `image`); returns an error string or null.
// Each probe gets the staged env its harness's trials get (trialEnv): only Vibe's sees the Mistral key.
export function defaultProbe(harness, config, { env = {}, model, image, spawn = spawnSync } = {}) {
  const h = { ...config.harnesses[harness], ...(model ? { model } : {}) };
  env = trialEnv(env, harness);
  if (harness === 'vibe') return vibeProbe(h, { env, image, spawn });
  const [cmd, args] = harness === 'claude-code' ? ['claude', ['-p', '--model', h.model, 'Antworte nur mit OK']]
    : harness === 'codex' ? ['codex', ['exec', '--skip-git-repo-check', '-m', h.model.split('/').pop(), 'Antworte nur mit OK']]
      : ['opencode', ['run', '--standalone', '-m', h.model, 'Antworte nur mit OK']];
  const r = spawn(cmd, args, { encoding: 'utf8', timeout: 180000, env: { ...process.env, ...env } });
  if (r.error) return r.error.message;
  const out = `${r.stdout}${r.stderr}`;
  return r.status === 0 && /OK/.test(out) && !/not supported|error/i.test(out.split('OK')[1] ?? '') ? null
    : (out.match(/"message":"([^"]+)"/)?.[1] ?? out.trim().split('\n').at(-1) ?? `exit ${r.status}`);
}

export function runPreflight({ config, harnesses, tasks, exec = defaultExec, env = {}, probe = (h, model, image) => defaultProbe(h, config, { env, model, image }), authPresent,
  platform = process.platform, root = config.root }) {
  if (platform === 'win32') {
    return { ok: false, problems: ['native Windows is not supported: run the E2E self-test inside WSL2 (see docs/adw-e2e/README.md)'], warnings: [] };
  }
  const problems = [];
  const warnings = [];
  const drive = root.match(/^\/mnt\/[a-z](\/|$)/i)?.[0];
  if (drive) warnings.push(`repo lives on a Windows drive (${drive.replace(/\/$/, '')}): clone it inside the WSL filesystem — file modes and CRLF line endings break the task`);
  const tryExec = (cmd, args) => {
    try { return exec(cmd, args).trim(); } catch (e) { problems.push(`${cmd} ${args[0]}: ${e.message.split('\n')[0]}`); return null; }
  };
  const harborOut = tryExec('harbor', ['--version']);
  const harbor = harborOut?.match(/\d+\.\d+\.\d+/)?.[0] ?? harborOut;
  if (harborOut && harbor !== config.harbor.version) problems.push(`harbor ${harbor} installed, ${config.harbor.version} required (uv tool install harbor==${config.harbor.version})`);
  tryExec('docker', ['info', '--format', '{{.ServerVersion}}']);
  const images = [];
  const versions = ['claude', 'codex', 'opencode', ...(harnesses.includes('vibe') ? ['vibe'] : [])].map((c) => `${c} --version`).join('; ');
  for (const image of new Set(tasks.map((t) => config.tasks[t].baseImage))) {
    if (!tryExec('docker', ['image', 'inspect', '--format', '{{.Id}}', image])) continue;
    images.push(image);
    const out = tryExec('docker', ['run', '--rm', '--entrypoint', 'bash', image, '-c', versions]) ?? '';
    for (const h of harnesses) {
      const v = harnessVersion(config, h);
      if (!out.includes(v)) problems.push(`${h}: ${image} does not carry pinned ${v} (rebuild with node docker/build.mjs)`);
    }
  }
  // The simulated user, the verifier and the review judge always run on Claude, whichever harnesses are selected.
  const claudeOk = authPresent('claude-code');
  if (!claudeOk) problems.push('claude: login missing (needed by simulated user, verifier and review)');
  else {
    const probed = new Map();
    for (const [label, model] of [['simulated user', config.simulatedUser.model], ['verifier', config.verifier.model], ['review', config.review.model]]) {
      if (!probed.has(model)) probed.set(model, probe('claude-code', model));
      const err = probed.get(model);
      if (err) problems.push(`${label} model ${model}: probe failed: ${err}`);
    }
  }
  for (const h of harnesses) {
    if (h === 'claude-code' && !claudeOk) continue;
    if (!authPresent(h)) { problems.push(`${h}: login missing`); continue; }
    // The vibe probe needs a task image; a missing one is reported above.
    if (h === 'vibe' && !images.length) continue;
    const err = h === 'vibe' ? probe(h, undefined, images[0]) : probe(h);
    if (err) problems.push(`${h}: model probe failed: ${err}`);
  }
  return { ok: problems.length === 0, problems, warnings };
}

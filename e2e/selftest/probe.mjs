// One short call of the harness under test with its own model and login, as its trials use them: a retired model or a dead
// login fails before a run is spent on it. The core probes only the answerer and the judges.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dockerRunArgs, exitText, isCliQuota, throwIfInterrupted } from '../lib/llm.mjs';
import { probeModel } from '../local/cli.mjs';
import { AUTH_ENV, authEnvNames, authMounts, stageCredentials } from '../local/session.mjs';
import { dockerRunner } from './bench.mjs';

const TIMEOUT_MS = 180_000;

// Throws what is wrong, worded like callLlm's errors, so an interrupt and a usage limit stay recognisable. `env` and `home`
// are stageLogins'; of its logins the container gets only the harness's own.
export function probeAgent({ config, harness, layer, env, home, uid, gid, name, exec }) {
  const { model } = config.harnesses[harness];
  const creds = stageCredentials({ harnesses: [harness], env, home });
  const foreign = Object.entries(AUTH_ENV).filter(([h]) => h !== harness).flatMap(([, names]) => names);
  const run = dockerRunner({ exec, env: Object.fromEntries(Object.entries(env).filter(([n]) => !foreign.includes(n))) });
  const buildArgs = dockerRunArgs({ image: layer.tag, uid, gid, envNames: authEnvNames(creds, [harness]), authMounts: authMounts(creds, [harness]) });
  const checkout = mkdtempSync(path.join(tmpdir(), 'adw-probe-'));
  try {
    if (harness === 'vibe') probeVibe({ model, buildArgs, name, checkout, run });
    // Codex takes the model without its provider, as in the session.
    else probeModel({ harness, model: harness === 'codex' ? model.split('/').at(-1) : model, buildArgs, name, checkout, run });
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
}

// callLlm has no Vibe, which runs only as the agent. As in its trials without the Mistral account's connectors and telemetry.
function probeVibe({ model, buildArgs, name, checkout, run }) {
  const label = 'probe (vibe):';
  const r = run('docker', buildArgs({ name, checkout, argv: ['vibe', '-p', 'Reply with exactly: OK', '--output', 'json', '--max-turns', '1', '--trust'],
    env: { VIBE_ACTIVE_MODEL: model, VIBE_ENABLE_CONNECTORS: 'false', VIBE_ENABLE_TELEMETRY: 'false' } }), { timeout: TIMEOUT_MS });
  if (r.error?.code === 'ETIMEDOUT') throw new Error(`${label} timed out after ${TIMEOUT_MS / 1000} s`);
  if (r.error) throw new Error(`${label} ${r.error.message}`);
  throwIfInterrupted(r);
  // An unknown model only earns a notice on stderr, and Vibe answers with its default model: fail on it.
  const fallback = /^Model .* is not available.*$/m.exec(r.stderr ?? '')?.[0];
  if (fallback) throw new Error(`${label} ${fallback}`);
  if (r.status !== 0) {
    const detail = [r.stdout, r.stderr].map((s) => String(s ?? '').trim()).filter(Boolean).join(' | ').slice(-500);
    throw new Error(`${label}${isCliQuota('vibe', detail) ? ' quota:' : ''} ${exitText(r)}: ${detail}`);
  }
  const answer = vibeAnswer(r.stdout);
  if (!/OK/.test(answer ?? '')) throw new Error(`${label} ${answer ? `answered "${answer.trim().slice(0, 300)}"` : 'no answer in its output'}`);
}

// The answer in `vibe -p --output json` (a JSON array of session entries): the last assistant message's text, else null.
export function vibeAnswer(stdout) {
  let entries;
  try { entries = JSON.parse(stdout); } catch { return null; }
  if (!Array.isArray(entries)) return null;
  const content = entries.findLast((e) => e?.type === 'message' && e.role === 'assistant')?.content;
  return Array.isArray(content) ? content.map((c) => c?.text ?? '').join('') : content ?? null;
}

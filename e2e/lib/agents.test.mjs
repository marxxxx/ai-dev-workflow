import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { harnessVersion, loadConfig } from './config.mjs';

// The Python of the installed Harbor CLI (the shebang of `harbor` on PATH), or null without one.
function harborPython() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const bin = path.join(dir, 'harbor');
    if (!existsSync(bin)) continue;
    try {
      const python = readFileSync(realpathSync(bin), 'utf8').split('\n')[0].match(/^#!(\S*python\S*)$/)?.[1];
      if (python && existsSync(python)) return python;
    } catch { /* not a script */ }
  }
  return null;
}

const python = harborPython();

// A trial fails at its creation when Harbor cannot drive the agent through the ACP bridge (e.g. a missing
// capabilities.bridges); this catches it without a container or a model call.
test('Harbor can create the ACP bridge for every E2E harness agent', { skip: !python && 'Harbor is not installed' }, () => {
  const config = loadConfig();
  const entries = Object.entries(config.harnesses).map(([harness, h]) => ({ harness, agent: h.agent, model: h.model,
    kwargs: { version: harnessVersion(config, harness), ...h.agentKwargs } }));
  const r = spawnSync(python, [path.join(config.root, 'e2e/agents/acp_target_check.py')], { input: JSON.stringify(entries), encoding: 'utf8',
    timeout: 60000, env: { ...process.env, PYTHONPATH: path.join(config.root, 'e2e'), PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), Object.fromEntries(entries.map(({ harness }) => [harness, 'ok'])));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// The version option is validated before install.sh touches the system, so a bad value is safe to run here.
for (const id of ['claude-code', 'codex', 'opencode', 'mistral-vibe']) {
  for (const bad of ['1.0"x', 'a b', '$(id)', "x'y", '1;2']) {
    test(`${id} rejects version option ${JSON.stringify(bad)}`, () => {
      const r = spawnSync('bash', [join(here, 'src', id, 'install.sh')], { env: { ...process.env, VERSION: bad }, encoding: 'utf8' });
      assert.equal(r.status, 1);
      assert.match(r.stderr, new RegExp(`adw ${id}: invalid version option`));
      assert.ok(r.stderr.includes(bad));
    });
  }
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.mjs';
import { SHARED, seedRepo, selectTasks, taskDir, taskNames, tasksRoot } from './tasks.mjs';

test('selectTasks defaults to all tasks, keeps a requested subset and rejects unknown names', () => {
  const config = { tasks: { a: {}, b: {} } };
  assert.deepEqual(selectTasks(config, []), ['a', 'b']);
  assert.deepEqual(selectTasks(config, ['b']), ['b']);
  assert.deepEqual(selectTasks(config, ['b', 'a', 'b']), ['b', 'a']);
  assert.throws(() => selectTasks(config, ['b', 'nope']), /unknown task: nope \(known: a, b\)/);
});

test('every configured task has its seed repo and a patch for every calibration variant', () => {
  const config = loadConfig();
  const expected = JSON.parse(readFileSync(path.join(tasksRoot(config), SHARED, 'calibration/expected.json'), 'utf8'));
  for (const name of taskNames(config)) {
    assert.ok(existsSync(path.join(seedRepo(config, name), 'AGENTS.md')), `${name}: seed repo`);
    for (const variant of Object.keys(expected)) assert.ok(existsSync(path.join(taskDir(config, name), `calibration/${variant}.patch`)), `${name}: ${variant}`);
  }
});

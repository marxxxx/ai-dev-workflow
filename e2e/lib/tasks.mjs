// The self-test's tasks: e2e/tasks/<name>/ holds what is stack-specific (the seed repo and the calibration patches),
// e2e/tasks/_shared/ what every task shares.
import path from 'node:path';

export const SHARED = '_shared';
export const tasksRoot = (config) => path.join(config.root, 'e2e', 'tasks');
export const taskNames = (config) => Object.keys(config.tasks);
export const taskDir = (config, name) => path.join(tasksRoot(config), name);
export const seedRepo = (config, name) => path.join(taskDir(config, name), 'repo');

export function selectTasks(config, requested = []) {
  const known = taskNames(config);
  const unknown = requested.filter((t) => !known.includes(t));
  if (unknown.length) throw new Error(`unknown task: ${unknown.join(', ')} (known: ${known.join(', ')})`);
  return requested.length ? [...new Set(requested)] : known;
}

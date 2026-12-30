// The result folders of the self-test, <results>/<ts>/<task>/<harness>/: writing, comparing, and what is read across them.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findCalibration } from '../lib/calibration.mjs';
import { compareRuns } from '../lib/compare.mjs';
import { loadCriteria } from '../lib/criteria.mjs';
import { renderCompare, renderRunReport, renderSummary } from '../lib/report.mjs';
import { redactSecrets, scanForSecrets } from '../lib/secrets.mjs';
import { SHARED, tasksRoot } from '../lib/tasks.mjs';

// A command the user has to change; run.mjs exits with 2.
export const usageError = (message) => Object.assign(new Error(message), { usage: true });

export const resultsRoot = (config) => path.resolve(config.root, config.resultsDir);
export const jobsRoot = (config) => path.resolve(config.root, config.jobsDir);
export const sharedFile = (config, ...parts) => path.join(tasksRoot(config), SHARED, ...parts);
export const criteriaOf = (config) => loadCriteria(sharedFile(config, 'acceptance-criteria.md'));

// Every task has calibrations of its own: the verifier hash is the same for all, the stack is not.
export const calibrationDir = (config, task) => path.join(resultsRoot(config), 'calibration', task);
export const calibrationOf = (config, task, hash) => findCalibration({ dir: calibrationDir(config, task), hash });

// Every text file under the results goes through it, so known secret values never reach disk.
export const resultWriter = (secrets) => (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, redactSecrets(text, secrets));
};
export const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export const readRun = (dir) => JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8'));
export function writeRun(dir, record, write) {
  write(path.join(dir, 'run.json'), json(record));
  write(path.join(dir, 'report.md'), renderRunReport(record));
}

// summary.md covers every task × harness of one result set.
export function writeSummary(outRoot, write) {
  const runs = readdirSync(outRoot, { withFileTypes: true }).filter((t) => t.isDirectory())
    .flatMap((t) => readdirSync(path.join(outRoot, t.name)).map((h) => path.join(outRoot, t.name, h)))
    .filter((d) => existsSync(path.join(d, 'run.json'))).map(readRun);
  write(path.join(outRoot, 'summary.md'), renderSummary(runs));
}

// The last line of defence: what is wrong with `dir`, or null.
export function leaksIn(dir, secrets) {
  const leaks = scanForSecrets(dir, secrets);
  return leaks.length ? `secrets found in results despite redaction:\n${leaks.join('\n')}` : null;
}

// Writes compare.md into `cand` and returns the line for the terminal.
export function compareDirs({ base, cand, thresholds, write = resultWriter([]) }) {
  const [b, c] = [base, cand].map(readRun);
  for (const [dir, r] of [[base, b], [cand, c]]) {
    if (r.schema !== 2) throw usageError(`${dir}: schema ${r.schema ?? 1} runs cannot be compared (no bundles to re-verify)`);
  }
  if (!b.task || b.task !== c.task) {
    throw usageError(`only runs of the same task can be compared: ${base} is ${b.task ?? '(no task)'}, ${cand} is ${c.task ?? '(no task)'}`);
  }
  const result = compareRuns(b, c, thresholds);
  write(path.join(cand, 'compare.md'), renderCompare({ task: c.task, harness: c.harness, base, cand, result, calibrated: Boolean(c.calibration) }));
  return `${c.task} · ${c.harness}: ${result.verdict} (${path.join(cand, 'compare.md')})`;
}

#!/usr/bin/env node
// ADW E2E self-test CLI: argument parsing and dispatch, the commands are in e2e/selftest. See docs/adw-e2e/README.md.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from './lib/config.mjs';
import { isInterrupt } from './lib/llm.mjs';
import { runPreflight } from './lib/preflight.mjs';
import { renderRunReport } from './lib/report.mjs';
import { selectTasks } from './lib/tasks.mjs';
import { exitOnSignal } from './selftest/bench.mjs';
import { calibrate, verify } from './selftest/judge.mjs';
import { stageLogins } from './selftest/logins.mjs';
import { JUDGE } from './selftest/project.mjs';
import { compareDirs, jobsRoot, readRun, usageError } from './selftest/results.mjs';
import { runSelftest } from './selftest/run.mjs';

const USAGE = 'usage: node e2e/run.mjs preflight [--harness h]... | run [--harness h]... [--task t]... [--repetitions n] | verify <harnessDir> [--trial id] | calibrate [--task t]... [--runs n] | compare <baseDir> <candDir> | report <harnessDir>';
const config = loadConfig();

function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { harness: { type: 'string', multiple: true }, task: { type: 'string', multiple: true },
      repetitions: { type: 'string' }, trial: { type: 'string' }, runs: { type: 'string' } } });
  } catch (e) { throw usageError(e.message); }
  const { positionals: [command, ...rest], values } = parsed;
  const known = Object.keys(config.harnesses);
  const harnesses = values.harness?.length ? [...new Set(values.harness)] : known;
  const unknown = harnesses.filter((h) => !known.includes(h));
  if (unknown.length) throw usageError(`unknown harness: ${unknown.join(', ')} (known: ${known.join(', ')})`);
  let tasks;
  try { tasks = selectTasks(config, values.task); } catch (e) { throw usageError(e.message); }
  const count = (name, fallback) => {
    if (values[name] !== undefined && !/^[1-9]\d*$/.test(values[name])) throw usageError(`--${name} must be a positive integer, got "${values[name]}"`);
    return Number(values[name] ?? fallback);
  };
  return { command, rest: rest.map((dir) => path.resolve(dir)), harnesses, tasks, repetitions: count('repetitions', config.repetitions), runs: count('runs', 2), trialId: values.trial };
}

// Whether everything is there for `harnesses` and the judges; the logins are staged to check them, and removed.
function preflight(harnesses) {
  const loginProblem = (harness) => {
    try { stageLogins({ config, harness, dir: path.join(jobsRoot(config), 'preflight') }).cleanup(); return null; } catch (e) { return e.message; }
  };
  const { ok, problems, warnings } = runPreflight({ config, harnesses, loginProblem });
  for (const w of warnings) console.warn(`! ${w}`);
  for (const p of problems) console.error(`✗ ${p}`);
  console.log(ok ? 'preflight ok' : 'preflight failed');
  return ok;
}

async function main({ command, rest, harnesses, tasks, repetitions, runs, trialId }) {
  if (command === 'preflight' && !rest.length) return preflight(harnesses) ? 0 : 1;
  if (command === 'run' && !rest.length) return preflight(harnesses) ? runSelftest({ config, harnesses, tasks, repetitions }) : 1;
  if (command === 'verify' && rest.length === 1) return preflight([JUDGE]) ? verify({ config, harnessDir: rest[0], trialId }) : 1;
  if (command === 'calibrate' && !rest.length) return preflight([JUDGE]) ? calibrate({ config, tasks, runs }) : 1;
  if (command === 'compare' && rest.length === 2) {
    console.log(compareDirs({ base: rest[0], cand: rest[1], thresholds: config.thresholds }));
    return 0;
  }
  if (command === 'report' && rest.length === 1) {
    writeFileSync(path.join(rest[0], 'report.md'), renderRunReport(readRun(rest[0])));
    return 0;
  }
  console.error(USAGE);
  return 2;
}

exitOnSignal();
let code;
try { code = await main(parse(process.argv.slice(2))); } catch (e) {
  console.error(`✗ ${e.message}${isInterrupt(e) ? ': stopped, nothing written for the interrupted trial' : ''}`);
  code = isInterrupt(e) ? 130 : e.usage ? 2 : 1;
}
process.exit(code);

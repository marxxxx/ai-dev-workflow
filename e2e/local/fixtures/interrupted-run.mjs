// e2e/local/fixtures/interrupted-run.mjs <step> <report file>: `runE2e` with real signal handling, blocked in one step by a
// child that ends on Ctrl-C the way Docker's client does in `docker exec`: status 0 and no output. Reports what ran at its exit.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { postVerify } from '../../lib/postverify.mjs';
import { confirmAcceptance } from '../acceptance.mjs';
import { runConversation } from '../answerer.mjs';
import { runE2e } from '../cli.mjs';
import { opts, project, stubs } from './run.mjs';

const [step, report] = process.argv.slice(2);
// The caller looks there for what the run left, once the last exit hook ran, and removes it; the project is there, too.
process.env.TMPDIR = path.dirname(report);
const root = project(step === 'own tests' ? { testCommand: 'npm test' } : {}, { keep: true });
const ran = [];
let blocked = false;
const block = () => {
  if (blocked) return;
  blocked = true;
  const r = spawnSync('sh', ['-c', 'trap "exit 0" INT TERM; : > "$1"; i=0; while [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; exit 9', 'sh', `${report}.ready`], { encoding: 'utf8' });
  if (r.status !== 0 || r.stdout) throw new Error(`the child was not interrupted: ${r.status}`);
};
// `fn` under `name` in the report; the step under test blocks first (once), then returns or throws what the real one makes
// of an empty output.
const at = (name, fn) => (...args) => {
  ran.push(name);
  if (name === step) block();
  return fn(...args);
};
const empty = (name) => () => { if (name === step) throw new Error('answer holds no JSON object; answer was empty'); };

const s = stubs(root);
const { deps } = s;
const { exec, probeModel, startSession, ensureE2eImage, draftAcceptance } = deps;
Object.assign(deps, {
  exec: at('docker', exec),
  importTicket: at('ticket', () => { if (step === 'ticket') throw new Error('gh: no JSON'); return { title: 'T', body: 'B' }; }),
  ensureE2eImage: at('image', (a) => { empty('image')(); return ensureE2eImage(a); }),
  probeModel: at('probe', (a) => { empty('probe')(); return probeModel(a); }),
  startSession: at('up', (a) => {
    empty('up')();
    return { ...startSession(a), prompt: at('agent', async () => (step === 'agent' ? '' : 'A question?')) };
  }),
  makeDecide: () => at('answerer', () => {
    empty('answerer')();
    return step === 'human' ? { action: 'askHuman', question: 'Q?' } : step === 'agent' ? { action: 'continue' } : { action: 'done', stuck: false };
  }),
  askHuman: at('human', async () => { empty('human')(); return 'x'; }),
  runConversation,
  draftAcceptance: at('draft', (a) => { empty('draft')(); return draftAcceptance(a); }),
  buildLocalTrialRecord: at('record', deps.buildLocalTrialRecord),
  postVerify: (a) => postVerify({ ...a, deps: {
    checkoutBundle: (bundle, dir) => { mkdirSync(dir, { recursive: true }); return { diff: '' }; },
    runVerifier: at('verifier', () => ({ criteria: null, error: 'answer was empty' })),
    runReview: at('review', () => ({ scores: {}, reasons: {}, error: 'answer was empty' })),
  } }),
});
// The own tests are a plain docker exec: the first with `bash -lc`.
deps.exec = (cmd, args, o) => { if (args.includes('-lc')) { ran.push('own tests'); if (step === 'own tests') block(); } return exec(cmd, args, o); };
// The real question on the terminal, which blocks nothing: it is asked when confirmAcceptance returns its promise.
if (step === 'confirm') {
  delete deps.prompt;
  deps.confirmAcceptance = (a) => {
    ran.push('confirm');
    const confirmed = confirmAcceptance(a);
    writeFileSync(`${report}.ready`, '');
    return confirmed;
  };
}
// The real ones: this is what the test is about.
delete deps.onSignal;
delete deps.exit;

process.on('exit', (code) => {
  const removed = s.exec.filter((c) => c.argv.includes('down')).length > 0;
  writeFileSync(report, JSON.stringify({ code, ran, root, removed, said: s.out.at(-1) }));
});
process.exit((await runE2e(opts(root, step === 'ticket' ? { ticketFile: null } : {}), deps)).code);

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHILD = fileURLToPath(new URL('./fixtures/interrupted-run.mjs', import.meta.url));
const RESULTS = ['run.json', 'acceptance.md', 'acceptance.json', 'review.json', 'own-tests.txt'];
const posix = { skip: process.platform === 'win32' && 'no POSIX signals on Windows' };

// Runs the steps up to `step`, then sends its process group `signal` once, as a terminal's Ctrl-C does.
async function interrupted(t, step, signal) {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-interrupt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const report = path.join(dir, 'report.json');
  const p = spawn(process.execPath, [CHILD, step, report], { detached: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  p.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((resolve) => p.on('close', resolve));
  let done = false;
  closed.then(() => { done = true; });
  for (let i = 0; i < 800 && !done && !existsSync(`${report}.ready`); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(existsSync(`${report}.ready`), `${step} never started: ${stderr}`);
  process.kill(-p.pid, signal);
  await closed;
  assert.ok(existsSync(report), stderr);
  const r = JSON.parse(readFileSync(report, 'utf8'));
  const e2e = path.join(r.root, '.adw/e2e');
  const written = (existsSync(e2e) ? readdirSync(e2e, { recursive: true }) : []).map((f) => path.basename(f)).filter((f) => RESULTS.includes(f));
  return { ...r, written, temp: readdirSync(dir).filter((f) => f.startsWith('adw-') && f !== path.basename(r.root)) };
}

// Docker's client (29.8) ends an interrupted `docker exec` with status 0 and no output, so no result tells.
test('one Ctrl-C ends the run in the step it hits, also when the child reports success', { ...posix, concurrency: true }, async (t) => {
  const steps = ['ticket', 'image', 'probe', 'up', 'agent', 'answerer', 'human', 'own tests', 'draft', 'confirm', 'record', 'verifier', 'review'];
  await Promise.all([...steps.map((step) => [step, 'SIGINT']), ['agent', 'SIGTERM']].map(([step, signal]) => t.test(`${step}, ${signal}`, async (t2) => {
    const r = await interrupted(t2, step, signal);
    assert.equal(r.code, 130, JSON.stringify(r));
    assert.match(r.said, /^✗ interrupted: /);
    assert.equal(r.ran.at(-1), step, `ran on: ${r.ran.join(', ')}`);
    // Criteria the human accepted belong to the ticket: they stay.
    const accepted = ['record', 'verifier', 'review'].includes(step) ? ['acceptance.md'] : [];
    assert.deepEqual(r.written, accepted, 'nothing is written for the interrupted trial');
    assert.deepEqual(r.temp, [], 'nothing stays in the temp folder');
    if (['up', 'agent', 'answerer', 'human'].includes(step)) assert.ok(r.removed, 'the session\'s container is removed');
  })));
});

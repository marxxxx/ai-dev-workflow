// e2e/selftest/fixtures/trial.mjs: a trial folder of `adw e2e` as the core leaves it, built in a temp dir for tests
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const TICKET = [
  '---', 'title: "Due dates"', 'status: review', '---', '', 'Scope.',
  '', '---', '## Approved Spec', 'x'.repeat(420),
  '', '---', '## Implementation Summary', 'End-to-end: tested with Playwright',
  '', '---', '## Cost Summary', '|a|', '',
].join('\n');
export const BRANCH = '1_due_dates';
export const PR = { tool: 'gh', branch: BRANCH, draft: true, title: '1: Due dates', base: 'main', head: null };

export const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
  { encoding: 'utf8', stdio: 'pipe' });
export const put = (dir, file, text) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};

// work/ and origin.git as createSandbox leaves them, before the agent does anything.
export function makeEmptyTrial(trialDir) {
  const work = path.join(trialDir, 'work');
  git('init', '-q', '--template=', '-b', 'main', work);
  git('init', '-q', '--bare', '--template=', path.join(trialDir, 'origin.git'));
  git('-C', work, 'remote', 'add', 'origin', path.join(trialDir, 'origin.git'));
  return work;
}

// A finished claude-code trial that passes every internal check. `ticket` is the final ticket file, `prs` what the agent
// opened, `files` are further files of its branch.
export function makeTrial(trialDir, { ticket = TICKET, prs = [PR], files = {} } = {}) {
  const work = makeEmptyTrial(trialDir);
  const commit = (message, branch, all) => {
    for (const [file, text] of Object.entries(all)) put(work, file, text);
    git('-C', work, 'add', '-A');
    git('-C', work, 'commit', '-qm', message);
    git('-C', work, 'push', '-q', 'origin', branch);
  };
  const harnesses = ['codex', 'claude-code'];
  commit('e2e setup', 'main', { '.adw/project.json': JSON.stringify({ harnesses }), '.claude/skills/adw/SKILL.md': 'adw',
    '.agents/skills/adw/SKILL.md': 'adw', '.agents/skills/adw/agents/openai.yaml': 'a: 1',
    '.tickets/issues/1_due_dates.md': '---\nstatus: new\n---\n\nScope.\n' });
  git('-C', work, 'checkout', '-qb', BRANCH);
  commit('due dates', BRANCH, { '.tickets/issues/1_due_dates.md': ticket, 'src/app.mjs': 'export {};\n',
    [`docs/screenshots/${BRANCH}/01-list.png`]: 'png', '.adw/project.json': JSON.stringify({ harnesses, agentDev: { discardPlan: true } }), ...files });
  git('init', '-q', '--bare', '--template=', path.join(trialDir, 'host.git'));
  git('-C', work, 'push', '-q', path.join(trialDir, 'host.git'), BRANCH);
  git('-C', path.join(trialDir, 'origin.git'), 'bundle', 'create', '-q', path.join(trialDir, 'pr-head.bundle'), 'main', BRANCH);
  put(work, '.git/adw-e2e/pr.jsonl', prs.map((p) => `${JSON.stringify(p)}\n`).join(''));
  put(trialDir, 'facts.json', JSON.stringify({ appPort: 3000, appListening: 0 }));
  const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  put(trialDir, 'agent/sessions/projects/p/s.jsonl', [
    use('mcp__playwright__browser_navigate', { url: 'http://localhost:3000/' }),
    use('Read', { file_path: '/workspace/.claude/skills/show-me/SKILL.md' }),
  ].map((e) => JSON.stringify(e)).join('\n'));
  return work;
}

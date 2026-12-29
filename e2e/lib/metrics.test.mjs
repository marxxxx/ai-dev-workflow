import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { targetTokens, userTokens, durations, errors, e2ePerformed, showMeRead, softSignals, toolCalls, toolUsage, vibeEvents } from './metrics.mjs';
import { makeClaudeTrial, makeCodexTrial, makeOpenCodeTrial, makeVibeTrial, RESULT, VIBE_FIXTURE, vibeEffect, writeVibeSession } from './fixtures/make.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));

test('claude tokens dedupe message ids and include subagents', () => {
  const dir = makeClaudeTrial(tmp());
  try {
    assert.deepEqual(targetTokens('claude-code', dir),
      { input: 16, output: 130, cacheRead: 1600, cacheWrite: 55, total: 1801 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('codex tokens use the last token_count event of a rollout', () => {
  const dir = makeCodexTrial(tmp());
  try {
    assert.deepEqual(targetTokens('codex', dir),
      { input: 100, output: 50, cacheRead: 900, cacheWrite: 0, total: 1050 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('codex tokens sum the last token_count of every rollout file (subagent sessions)', () => {
  const dir = makeCodexTrial(tmp());
  try {
    const total = { input_tokens: 200, cached_input_tokens: 150, output_tokens: 5, total_tokens: 205 };
    const line = (o) => `${JSON.stringify(o)}\n`;
    writeFileSync(path.join(dir, 'agent/sessions/2026/10/10/rollout-2.jsonl'),
      line({ type: 'session_meta', payload: { source: { subagent: {} } } }) +
      line({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: total } } }));
    assert.deepEqual(targetTokens('codex', dir),
      { input: 150, output: 55, cacheRead: 1050, cacheWrite: 0, total: 1255 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opencode tokens sum assistant messages, reasoning counts as output', () => {
  const dir = makeOpenCodeTrial(tmp());
  try {
    assert.deepEqual(targetTokens('opencode', dir),
      { input: 150, output: 35, cacheRead: 700, cacheWrite: 7, total: 892 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('missing session data yields null tokens', () => {
  const dir = tmp();
  try { assert.equal(targetTokens('codex', dir), null); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

test('durations come from result.json phases', () => {
  assert.deepEqual(durations(RESULT), { setup: 14, agent: 360, verifier: 1, total: 403 });
});

test('userTokens reads agent_result', () => {
  assert.deepEqual(userTokens(RESULT), { total: 235649 + 2072 });
});

test('errors count tool errors and detect bridge failure', () => {
  const c = makeClaudeTrial(tmp()), o = makeOpenCodeTrial(tmp());
  try {
    assert.deepEqual(errors('claude-code', c, RESULT), { harbor: null, bridge: null, tool: 1, timeout: false, quota: false });
    const e = errors('opencode', o, { ...RESULT, exception_info: { exception_type: 'AgentTimeoutError', exception_message: 'x' } });
    assert.equal(e.bridge, 'BRIDGE FAILURE: Token refresh failed: 401');
    assert.equal(e.tool, 1);
    assert.equal(e.timeout, true);
    assert.equal(e.harbor, 'AgentTimeoutError');
  } finally { rmSync(c, { recursive: true, force: true }); rmSync(o, { recursive: true, force: true }); }
});

test('errors flag a usage-limit rejection of the subscription as quota', () => {
  const c = makeClaudeTrial(tmp());
  try {
    appendFileSync(path.join(c, 'user-agent/claude-code.txt'),
      `${JSON.stringify({ type: 'result', is_error: true, api_error_status: 429, api_error: 'usage_limit_reached', result: "You've hit your session limit" })}\n`);
    assert.equal(errors('claude-code', c, RESULT).quota, true);
  } finally { rmSync(c, { recursive: true, force: true }); }
});

test('errors flag a Codex usage-limit rejection in the ACP bridge trajectory as quota', () => {
  const c = makeCodexTrial(tmp());
  try {
    assert.equal(errors('codex', c, RESULT).quota, false);
    writeFileSync(path.join(c, 'agent/bridge-trajectory.json'), JSON.stringify([{ jsonrpc: '2.0', id: 3, error: { code: -32603,
      message: 'Internal error', data: { message: 'Your workspace is out of credits.', codexErrorInfo: 'usageLimitExceeded' } } }], null, 2));
    assert.equal(errors('codex', c, RESULT).quota, true);
  } finally { rmSync(c, { recursive: true, force: true }); }
});

test('e2ePerformed detects Playwright navigation to the app port in every harness', () => {
  const dirs = [['claude-code', makeClaudeTrial(tmp())], ['codex', makeCodexTrial(tmp())], ['opencode', makeOpenCodeTrial(tmp())],
    ['vibe', makeVibeTrial(tmp())]];
  try {
    for (const [h, d] of dirs) {
      assert.equal(e2ePerformed(h, d, 3000), 1, h);
      assert.equal(e2ePerformed(h, d, 4000), 0, h);
      assert.equal(e2ePerformed(h, d, 30001), 0, h);
      assert.equal(e2ePerformed(h, d, 300), 0, h);
    }
  } finally { for (const [, d] of dirs) rmSync(d, { recursive: true, force: true }); }
});

test('showMeRead detects a read of the show-me SKILL.md in every harness', () => {
  const makers = [['claude-code', makeClaudeTrial], ['codex', makeCodexTrial], ['opencode', makeOpenCodeTrial], ['vibe', makeVibeTrial]];
  const dirs = [];
  try {
    for (const [h, make] of makers) {
      const without = make(tmp());
      const withRead = make(tmp(), { read: '.agents/skills/show-me/SKILL.md' });
      const other = make(tmp(), { read: '.agents/skills/adw/SKILL.md' });
      dirs.push(without, withRead, other);
      assert.equal(showMeRead(h, without), 0, h);
      assert.equal(showMeRead(h, withRead), 1, h);
      assert.equal(showMeRead(h, other), 0, h);
    }
  } finally { for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
});

test('claude superpowersActive needs the plugin\'s skills in the session\'s skill listing, not text about them', () => {
  const dir = makeClaudeTrial(tmp());
  const add = (event) => appendFileSync(path.join(dir, 'agent/sessions/projects/-workspace/abc.jsonl'), `${JSON.stringify(event)}\n`);
  const listing = (names) => ({ type: 'attachment', attachment: { type: 'skill_listing', isInitial: true, skillCount: names.length, names,
    content: names.map((n) => `- ${n}: Use it with superpowers:brainstorming.`).join('\n') } });
  try {
    assert.deepEqual(softSignals('claude-code', dir), { superpowersActive: false });
    // The project's own skills name superpowers' ones, and the agent finds the plugin's files on disk.
    add(listing(['adw', 'code-review']));
    add({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1',
      content: '/opt/superpowers/skills/using-superpowers/SKILL.md\nYou have superpowers.\n- superpowers:using-superpowers: Use when …' }] } });
    assert.deepEqual(softSignals('claude-code', dir), { superpowersActive: false });
    add(listing(['adw', 'superpowers:brainstorming', 'superpowers:using-superpowers']));
    assert.deepEqual(softSignals('claude-code', dir), { superpowersActive: true });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('e2ePerformed ignores navigation to another host on the same port', () => {
  const dir = makeClaudeTrial(tmp());
  try {
    const nav = (url) => `${JSON.stringify({ type: 'assistant', message: { id: 'n', content: [{ type: 'tool_use', name: 'mcp__playwright__browser_navigate', input: { url } }] } })}\n`;
    writeFileSync(path.join(dir, 'agent/sessions/projects/-workspace/abc.jsonl'), nav('http://gitea:3000/adw/demo-todo'));
    assert.equal(e2ePerformed('claude-code', dir, 3000), 0);
    writeFileSync(path.join(dir, 'agent/sessions/projects/-workspace/abc.jsonl'), nav('http://0.0.0.0:3000/'));
    assert.equal(e2ePerformed('claude-code', dir, 3000), 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('e2ePerformed counts page.goto in a browser_run_code call', () => {
  const claude = makeClaudeTrial(tmp());
  try {
    const run = (code) => `${JSON.stringify({ type: 'assistant', message: { id: 'r', content: [{ type: 'tool_use', name: 'mcp__playwright__browser_run_code_unsafe', input: { code } }] } })}\n`;
    writeFileSync(path.join(claude, 'agent/sessions/projects/-workspace/abc.jsonl'), run("async (page) => { await page.goto('http://localhost:5000/users'); }"));
    assert.equal(e2ePerformed('claude-code', claude, 5000), 1);
    assert.equal(e2ePerformed('claude-code', claude, 3000), 0);
  } finally { rmSync(claude, { recursive: true, force: true }); }
});

test('e2ePerformed reads codex Playwright MCP calls from the completed items: code loaded from a file, URL in the result', () => {
  const dir = tmp();
  try {
    const s = path.join(dir, 'agent/sessions/2026/11/19');
    mkdirSync(s, { recursive: true });
    const mcp = (args, result) => `${JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'McpToolCall',
      server: 'playwright', tool: 'browser_run_code_unsafe', arguments: args, status: 'completed', result } } })}\n`;
    // The exec text only reads the code from a file; the URL shows up in the MCP call's arguments.
    writeFileSync(path.join(s, 'rollout-1.jsonl'),
      `${JSON.stringify({ type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec',
        input: 'const c=await tools.exec_command({cmd:"cat /tmp/t.js"});await tools.mcp__playwright__browser_run_code_unsafe({code:c.output})' } })}\n`
      + mcp({ code: "async (page) => { await page.goto(origin + '/users'); }" }, { content: [{ type: 'text', text: '### Page\n- Page URL: http://localhost:5000/users' }] }));
    assert.equal(e2ePerformed('codex', dir, 5000), 1, 'URL in the result');
    writeFileSync(path.join(s, 'rollout-1.jsonl'), mcp({ code: "async (page) => page.goto('http://127.0.0.1:5000')" }, null));
    assert.equal(e2ePerformed('codex', dir, 5000), 1, 'URL in the arguments');
    assert.equal(e2ePerformed('codex', dir, 3000), 0, 'another port');
    writeFileSync(path.join(s, 'rollout-1.jsonl'), `${JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'McpToolCall',
      server: 'serena', tool: 'search_for_pattern', arguments: { pattern: 'localhost:5000' } } } })}\n`);
    assert.equal(e2ePerformed('codex', dir, 5000), 0, 'only Playwright calls count');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const SERVERS = ['serena', 'playwright', 'context7'];

test('toolUsage counts claude built-ins and MCP calls per server, listing unused servers', () => {
  const dir = makeClaudeTrial(tmp());
  try {
    appendFileSync(path.join(dir, 'agent/sessions/projects/-workspace/abc.jsonl'),
      `${JSON.stringify({ type: 'assistant', message: { id: 'm3', content: [
        { type: 'tool_use', name: 'mcp__acp__Bash', input: {} }, { type: 'tool_use', name: 'Skill', input: {} },
        { type: 'tool_use', name: 'mcp__playwright__browser_navigate', input: {} }, { type: 'tool_use', name: 'mcp__other__ping', input: {} }] } })}\n`);
    assert.deepEqual(toolUsage('claude-code', dir, SERVERS), {
      builtin: { Bash: 1, Skill: 1 },
      mcp: { serena: {}, playwright: { browser_navigate: 2 }, context7: {}, other: { ping: 1 } } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('toolUsage reads codex MCP calls from completed items, also inside code-mode exec', () => {
  const dir = makeCodexTrial(tmp());
  try {
    const item = (i) => `${JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: i } })}\n`;
    appendFileSync(path.join(dir, 'agent/sessions/2026/10/10/rollout-1.jsonl'),
      item({ type: 'McpToolCall', server: 'serena', tool: 'initial_instructions' }) +
      item({ type: 'McpToolCall', server: 'serena', tool: 'find_symbol' }) +
      item({ type: 'CommandExecution', command: ['bash'] }) + item({ type: 'FileChange' }) +
      item({ type: 'AgentMessage' }) + item({ type: 'Reasoning' }) + item({ type: 'UserMessage' }));
    assert.deepEqual(toolUsage('codex', dir, SERVERS), {
      builtin: { CommandExecution: 1, FileChange: 1 },
      mcp: { serena: { initial_instructions: 1, find_symbol: 1 }, playwright: {}, context7: {} } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opencode superpowersActive needs a successful superpowers skill call', () => {
  const cases = [
    [[], false],
    [[{ id: 'superpowers:brainstorming', status: 'error' }], false],
    [[{ id: 'adw', status: 'completed' }], false],
    [[{ id: 'brainstorming', status: 'completed' }], true],
    [[{ id: 'writing-plans', status: 'completed' }], true],
  ];
  for (const [skills, expected] of cases) {
    const dir = makeOpenCodeTrial(tmp(), { skills });
    try { assert.equal(softSignals('opencode', dir).superpowersActive, expected, JSON.stringify(skills)); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('toolUsage counts the MCP calls inside opencode Code Mode execute calls', () => {
  const dir = makeOpenCodeTrial(tmp());
  try {
    assert.deepEqual(toolUsage('opencode', dir, SERVERS), {
      builtin: { shell: 1, execute: 1 }, mcp: { serena: {}, playwright: { browser_navigate: 1 }, context7: {} } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opencode tool calls come from session_part in message and part order', () => {
  const dir = makeOpenCodeTrial(tmp(), { read: '.agents/skills/show-me/SKILL.md' });
  try { assert.deepEqual(toolCalls('opencode', dir).map((c) => c.name), ['execute', 'shell', 'execute', 'read']); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opencode databases before 2.4.4 still give their tool calls from session_message content', () => {
  const dir = makeOpenCodeTrial(tmp(), { layout: 'content', read: '.agents/skills/show-me/SKILL.md', skills: [{ id: 'brainstorming', status: 'completed' }] });
  try {
    assert.deepEqual(toolCalls('opencode', dir).map((c) => c.name), ['execute', 'shell', 'execute', 'skill', 'read']);
    assert.equal(e2ePerformed('opencode', dir, 3000), 1);
    assert.equal(showMeRead('opencode', dir), 1);
    assert.equal(softSignals('opencode', dir).superpowersActive, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('toolUsage of a trial without session logs lists the configured servers unused', () => {
  const dir = tmp();
  try { assert.deepEqual(toolUsage('codex', dir, ['serena']), { builtin: {}, mcp: { serena: {} } }); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe events: every session in start order, the snapshot plus only the journal records after it', () => {
  const events = vibeEvents(VIBE_FIXTURE);
  const sessions = [...new Set(events.map((e) => e.sessionId))];
  assert.deepEqual(sessions, ['e822b500-cb10-22f3-ec49-9509cde801b6', 'child-f92a894ce93a7a9c49a098a9']);
  assert.equal(events.length, 17 + 1 + 20);
  const ids = events.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'a journal record the snapshot already holds is not read again');
  const bash = events.filter((e) => e.detail?.toolName === 'file_system.bash' && e.sessionId.startsWith('e822'));
  assert.deepEqual(bash.map((e) => e.state.status), ['completed'], 'replace_entry replaces the appended entry');
  assert.equal(events.find((e) => e.detail?.toolName === 'mcp_context7.resolve_library_id').state.status, 'completed',
    'the pre-snapshot record that logged it running is not replayed');
});

test('vibe events of a session without a snapshot come from its journal', () => {
  const dir = makeVibeTrial(tmp(), { fixture: false });
  try {
    writeVibeSession(dir, 'a', { snapshot: false, journal: [vibeEffect('file_system.bash', { command: 'ls' })] });
    assert.deepEqual(vibeEvents(dir).map((e) => e.detail.toolName), ['file_system.bash']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const rec = (sequence, ...delta) => `${JSON.stringify({ payload: { delta }, sequence, type: 'projection_delta' })}\n`;

test('vibe journal replay drops an entry remove_entry removes', () => {
  const dir = makeVibeTrial(tmp(), { fixture: false });
  try {
    const s = writeVibeSession(dir, 'a', { entries: [vibeEffect('file_system.bash', { command: 'ls' }, 'completed', 'e1')] });
    writeFileSync(path.join(s, 'journal/0000000000000006.jsonl'),
      rec(6, { op: 'append_entry', entry: vibeEffect('mcp_playwright.browser_navigate', { url: 'http://localhost:3000/' }, 'running', 'open') })
      + rec(7, { op: 'remove_entry', id: 'open' }, { op: 'set_envelope', state: {} }));
    assert.deepEqual(vibeEvents(dir).map((e) => e.id), ['e1']);
    assert.equal(e2ePerformed('vibe', dir, 3000), 0);
    assert.deepEqual(toolUsage('vibe', dir, ['playwright']), { builtin: { 'file_system.bash': 1 }, mcp: { playwright: {} } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe journal replay: set_history_entries replaces the whole list, session_relocated deltas count too', () => {
  const dir = makeVibeTrial(tmp(), { fixture: false });
  try {
    const s = writeVibeSession(dir, 'a', { entries: [vibeEffect('file_system.bash', { command: 'ls' }, 'completed', 'e1')] });
    writeFileSync(path.join(s, 'journal/0000000000000006.jsonl'),
      rec(6, { op: 'set_history_entries', entries: [vibeEffect('skill.read', { name: 'superpowers:brainstorming' }, 'completed', 'e2')] })
      + `${JSON.stringify({ payload: { delta: [{ op: 'append_entry', entry: vibeEffect('file_system.read_file', { path: 'x' }, 'completed', 'e3') }] },
        sequence: 7, type: 'session_relocated' })}\n`);
    assert.deepEqual(vibeEvents(dir).map((e) => e.id), ['e2', 'e3']);
    assert.equal(softSignals('vibe', dir).superpowersActive, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe tokens sum the token_usage of a session with meta.json and the journal usage of one without; cached input counts as cache read', () => {
  // root e822…: meta.json; child-f92a…: a real subagent session without meta.json, 27 action_results in its journal of which 7 carry usage.
  assert.deepEqual(targetTokens('vibe', VIBE_FIXTURE),
    { input: (105211 - 91136) + (128906 - 102400), output: 691 + 5913, cacheRead: 91136 + 102400, cacheWrite: 0, total: 105902 + 134819 });
  const dir = tmp();
  try { assert.equal(targetTokens('vibe', dir), null); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe tokens of a session without meta.json count each LLM result once, although the journal echoes it as core_input', () => {
  const dir = tmp();
  try {
    const s = writeVibeSession(dir, 'child-x', { snapshot: false });
    rmSync(path.join(s, 'meta.json'));
    const usage = (n) => ({ cache_write_tokens: 0, cached_input_tokens: n * 10, input_tokens: n * 100, output_tokens: n, reasoning_tokens: 0, total_tokens: n * 100 + n });
    const result = (id, n) => ({ action_id: id, result: { parts: [], usage: usage(n) }, type: 'completion_succeeded' });
    const records = [
      { sequence: 1, type: 'action_result', payload: { action_id: 'a1', result: result('a1', 1), state: 'succeeded' } },
      { sequence: 2, type: 'core_input', payload: { input: { command: { action_id: 'a1', result: { parts: [], usage: usage(1) } } } } },
      { sequence: 3, type: 'action_result', payload: { action_id: 'a2', result: result('a2', 2), state: 'succeeded' } },
      { sequence: 4, type: 'action_result', payload: { action_id: 'a3', result: { action_id: 'a3', result: { type: 'completion_failed' } }, state: 'failed' } },
    ];
    writeFileSync(path.join(s, 'journal/0000000000000001.jsonl'), records.map((r) => `${JSON.stringify(r)}\n`).join(''));
    assert.deepEqual(targetTokens('vibe', dir), { input: 300 - 30, output: 3, cacheRead: 30, cacheWrite: 0, total: 303 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe tokens of a session without meta.json whose early journal Vibe pruned come from its listing-summary total', () => {
  const dir = tmp();
  try {
    const s = writeVibeSession(dir, 'child-x', { snapshot: false });
    rmSync(path.join(s, 'meta.json'));
    const usage = { cache_write_tokens: 0, cached_input_tokens: 10, input_tokens: 100, output_tokens: 1, reasoning_tokens: 0, total_tokens: 101 };
    const kept = { sequence: 900, type: 'action_result', payload: { action_id: 'a9', result: { action_id: 'a9', result: { parts: [], usage } }, state: 'succeeded' } };
    writeFileSync(path.join(s, 'journal/0000000000000900.jsonl'), `${JSON.stringify(kept)}\n`);
    const tokenUsage = { inputTokens: 5000, outputTokens: 50, totalTokens: 5050, cachedInputTokens: 4000 };
    writeFileSync(path.join(s, 'listing-summary.json'), JSON.stringify({ entry: { session: { id: 'child-x', tokenUsage } } }));
    assert.deepEqual(targetTokens('vibe', dir), { input: 1000, output: 50, cacheRead: 4000, cacheWrite: 0, total: 5050 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe sessions: a meta-less child whose parent is not in the store does not throw and sorts last', () => {
  const dir = tmp();
  try {
    writeVibeSession(dir, 'root', { start: '2026-12-17T12:00:00+00:00', entries: [vibeEffect('skill.read', { name: 'a' }, 'completed', 'r1')] });
    const orphan = writeVibeSession(dir, 'aaa-orphan', { entries: [vibeEffect('skill.read', { name: 'b' }, 'completed', 'o1')] });
    rmSync(path.join(orphan, 'meta.json'));
    writeFileSync(path.join(orphan, 'listing-summary.json'), JSON.stringify({ entry: { session: { id: 'aaa-orphan', parentSessionId: 'gone' } } }));
    assert.deepEqual(vibeEvents(dir).map((e) => e.id), ['r1', 'o1']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe sessions: one without meta.json starts at its listing-summary createdAt, after its parent, never first', () => {
  const dir = tmp();
  try {
    writeVibeSession(dir, 'zzz-root', { start: '2026-12-17T12:00:00+00:00', entries: [vibeEffect('skill.read', { name: 'a' }, 'completed', 'r1')] });
    const child = writeVibeSession(dir, 'aaa-child', { entries: [vibeEffect('skill.read', { name: 'b' }, 'completed', 'c1')] });
    rmSync(path.join(child, 'meta.json'));
    writeFileSync(path.join(child, 'listing-summary.json'), JSON.stringify({ entry: { session: { id: 'aaa-child', createdAt: Date.parse('2026-12-17T12:30:00Z'), parentSessionId: 'zzz-root' } } }));
    assert.deepEqual(vibeEvents(dir).map((e) => e.id), ['r1', 'c1']);
    writeFileSync(path.join(child, 'listing-summary.json'), JSON.stringify({ entry: { session: { id: 'aaa-child', parentSessionId: 'zzz-root' } } }));
    assert.deepEqual(vibeEvents(dir).map((e) => e.id), ['r1', 'c1'], 'no start at all: after its parent');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe tool calls are the projection effects with their input', () => {
  const dir = makeVibeTrial(tmp());
  const calls = toolCalls('vibe', dir);
  rmSync(dir, { recursive: true, force: true });
  const names = calls.map((c) => c.name);
  assert.deepEqual(names.slice(0, 7), ['skill.read', 'skill.read', 'search_tool_functions', 'search_tool_functions',
    'mcp_context7.resolve_library_id', 'file_system.read_file', 'file_system.bash']);
  assert.equal(names.length, 7 + 10 + 1, 'the real subagent session adds 3 read_file and 7 bash calls');
  assert.equal(names.at(-1), 'mcp_playwright.browser_navigate');
  assert.ok(calls.some((c) => c.name === 'file_system.bash' && /"command":"git /.test(c.text)), 'the review subagent ran git');
  assert.ok(calls.some((c) => c.name === 'mcp_context7.resolve_library_id' && c.text === JSON.stringify({ libraryName: 'react', query: 'hooks' })));
});

test('vibe toolUsage groups mcp_<server>.<tool> calls by server and counts built-ins by Vibe name', () => {
  const trial = makeVibeTrial(tmp());
  const usage = toolUsage('vibe', trial, SERVERS);
  rmSync(trial, { recursive: true, force: true });
  assert.deepEqual(usage, {
    builtin: { 'skill.read': 2, search_tool_functions: 2, 'file_system.read_file': 4, 'file_system.bash': 8 },
    mcp: { serena: {}, playwright: { browser_navigate: 1 }, context7: { resolve_library_id: 1 } } });
  const dir = tmp();
  try { assert.deepEqual(toolUsage('vibe', dir, ['serena']), { builtin: {}, mcp: { serena: {} } }); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

test('vibe errors count failed tool calls and flag a Mistral rate limit or allowance as quota', () => {
  const dir = makeVibeTrial(tmp());
  const trajectory = (error) => writeFileSync(path.join(dir, 'agent/bridge-trajectory.json'), JSON.stringify([{ jsonrpc: '2.0', id: 4, error }], null, 2));
  try {
    assert.deepEqual(errors('vibe', dir, RESULT), { harbor: null, bridge: null, tool: 1, timeout: false, quota: false });
    trajectory({ code: -31001, message: "You're out of Vibe allowance.", data: { reason: 'usage_limit' } });
    assert.equal(errors('vibe', dir, RESULT).quota, true, 'ACP error -31001');
    trajectory({ code: -32603, message: 'Internal error', data: { message: 'Rate limit exceeded' } });
    assert.equal(errors('vibe', dir, RESULT).quota, false, 'the rate-limit words alone, as in tool output');
    trajectory({ code: -32603, message: "You're out of Vibe allowance." });
    assert.equal(errors('vibe', dir, RESULT).quota, false, 'the allowance words alone');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const store = makeVibeTrial(tmp());
  try {
    writeVibeSession(store, 'r', { entries: [{ id: 'turn-error', type: 'message', role: 'assistant', error: { code: 'completion_rate_limited' } }] });
    assert.equal(errors('vibe', store, RESULT).quota, true, 'a rate-limited turn in the session store');
  } finally { rmSync(store, { recursive: true, force: true }); }
});

test('the Vibe quota patterns apply to vibe trials only', () => {
  const dirs = [['claude-code', makeClaudeTrial(tmp())], ['codex', makeCodexTrial(tmp())], ['opencode', makeOpenCodeTrial(tmp())]];
  try {
    for (const [h, d] of dirs) {
      mkdirSync(path.join(d, 'agent'), { recursive: true });
      writeFileSync(path.join(d, 'agent/bridge-trajectory.json'), JSON.stringify([{ jsonrpc: '2.0', id: 4, error: { code: -31001,
        message: 'Rate limit exceeded', data: { reason: 'usage_limit' } } }], null, 2));
      assert.equal(errors(h, d, RESULT).quota, false, h);
    }
  } finally { for (const [, d] of dirs) rmSync(d, { recursive: true, force: true }); }
});

test('vibe superpowersActive needs a completed skill.read of an entry skill, namespaced or not', () => {
  const cases = [
    [[], false],
    [[{ name: 'superpowers:brainstorming', status: 'failed' }], false],
    [[{ name: 'hello', status: 'completed' }], false],
    [[{ name: 'superpowers:test-driven-development', status: 'completed' }], false],
    [[{ name: 'superpowers:brainstorming', status: 'completed' }], true],
    [[{ name: 'superpowers:writing-plans', status: 'completed' }], true],
    [[{ name: 'brainstorming', status: 'completed' }], true],
  ];
  for (const [skills, expected] of cases) {
    const dir = makeVibeTrial(tmp(), { fixture: false, skills });
    try { assert.equal(softSignals('vibe', dir).superpowersActive, expected, JSON.stringify(skills)); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
  assert.equal(softSignals('vibe', VIBE_FIXTURE).superpowersActive, true, 'the spike session loaded superpowers:brainstorming');
});

test('vibe showMeRead also counts show-me loaded through skill.read', () => {
  const dir = makeVibeTrial(tmp(), { fixture: false, skills: [{ name: 'show-me', status: 'completed' }] });
  try { assert.equal(showMeRead('vibe', dir), 1); } finally { rmSync(dir, { recursive: true, force: true }); }
});

// e2e/lib/fixtures/make.mjs: builds fixture trial dirs in a temp dir for tests
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const line = (o) => `${JSON.stringify(o)}\n`;

// `read`: a file path the agent reads with the harness's own tool, as its trajectory records it.
export function makeClaudeTrial(dir, { read } = {}) {
  const s = path.join(dir, 'agent/sessions/projects/-workspace');
  mkdirSync(path.join(s, 'abc/subagents'), { recursive: true });
  const usage = (i, o, cr, cc) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cc });
  writeFileSync(path.join(s, 'abc.jsonl'),
    line({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', usage: usage(10, 100, 1000, 50),
      content: [{ type: 'tool_use', name: 'mcp__playwright__browser_navigate', input: { url: 'http://localhost:3000/' } }] } }) +
    line({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', usage: usage(10, 100, 1000, 50), content: [] } }) +
    line({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'Exit code 1' }] } }) +
    line({ type: 'assistant', message: { id: 'm2', model: 'claude-opus-5-5', usage: usage(5, 20, 500, 0),
      content: [{ type: 'text', text: 'done' }] } }) +
    (read ? line({ type: 'assistant', message: { id: 'm3', model: 'claude-opus-5-5', usage: usage(0, 0, 0, 0),
      content: [{ type: 'tool_use', name: 'Read', input: { file_path: `/workspace/${read}` } }] } }) : '') +
    'not json\n');
  writeFileSync(path.join(s, 'abc/subagents/agent-1.jsonl'),
    line({ type: 'assistant', message: { id: 's1', model: 'claude-sonnet-5-5', usage: usage(1, 10, 100, 5), content: [] } }));
  writeUserLog(dir, false);
  return dir;
}

export function makeCodexTrial(dir, { read } = {}) {
  const s = path.join(dir, 'agent/sessions/2026/10/10');
  mkdirSync(s, { recursive: true });
  const total = (i, c, o) => ({ input_tokens: i, cached_input_tokens: c, output_tokens: o, total_tokens: i + o });
  writeFileSync(path.join(s, 'rollout-1.jsonl'),
    line({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: total(100, 80, 10) } } }) +
    line({ type: 'response_item', payload: { type: 'function_call', name: 'mcp__playwright__browser_navigate', arguments: '{"url":"http://127.0.0.1:3000"}' } }) +
    line({ type: 'response_item', payload: { type: 'function_call_output', output: 'failed to parse function arguments: unknown field' } }) +
    (read ? line({ type: 'response_item', payload: { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: `sed -n '1,200p' ${read}` }) } }) : '') +
    line({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: total(1000, 900, 50) } } }));
  writeUserLog(dir, false);
  return dir;
}

// OpenCode 2: messages in session_message, MCP tools run inside Code Mode's `execute`. Since 2.4.4 a message's parts
// (text, reasoning, tool calls) live in session_part and its `content` stays empty; `layout: 'content'` writes the
// earlier 2.x shape, with the parts in `content`.
export function makeOpenCodeTrial(dir, { read, skills = [], layout = 'parts' } = {}) {
  const d = path.join(dir, 'agent/opencode/xdg-data/opencode');
  mkdirSync(d, { recursive: true });
  const db = new DatabaseSync(path.join(d, 'opencode.db'));
  db.exec('create table session_message (id text, session_id text, type text, seq integer, data text);');
  if (layout === 'parts') {
    db.exec('create table session_part (message_id text, session_id text, ordinal integer, type text, call_id text, data text);');
  }
  const msg = db.prepare('insert into session_message values (?, ?, ?, ?, ?)');
  const part = layout === 'parts' ? db.prepare('insert into session_part values (?, ?, ?, ?, ?, ?)') : null;
  const tool = (name, status, input) => ({ type: 'tool', name, state: { status, input } });
  const message = (id, seq, type, data, parts = []) => {
    msg.run(id, 's', type, seq, JSON.stringify(part ? { ...data, ...(type === 'assistant' ? { content: [] } : {}) } : { ...data, content: parts }));
    // Inserted in reverse, so only an `order by ordinal` gives the call order.
    if (part) parts.map((p, ordinal) => [p, ordinal]).reverse()
      .forEach(([p, ordinal]) => part.run(id, 's', ordinal, p.type, p.type === 'tool' ? `c${id}-${ordinal}` : null, JSON.stringify(p)));
  };
  message('1', 1, 'user', { text: 'hi' });
  message('2', 2, 'assistant', { tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 400, write: 0 } } }, [
    tool('execute', 'completed', { code: 'return await tools.playwright.browser_navigate({ url: "http://localhost:3000" })' }),
    tool('shell', 'error', { command: 'x' }),
  ]);
  message('3', 3, 'assistant', { tokens: { input: 50, output: 10, reasoning: 0, cache: { read: 300, write: 7 } } }, [
    { type: 'text', text: 'ok' },
    tool('execute', 'completed', { code: 'return await search("symbol")' }),
    ...skills.map(({ id, status }) => tool('skill', status, { id })),
    ...(read ? [tool('read', 'completed', { path: `/workspace/${read}` })] : []),
  ]);
  db.close();
  writeUserLog(dir, true);
  return dir;
}

// Vibe: a trial's session store (VIBE_HOME under the agent logs dir). fixtures/vibe holds two sessions of a real trial.
// Root e822b500… (trimmed spike session): skill.read hello and superpowers:brainstorming, an MCP call
// mcp_context7.resolve_library_id, a failed read_file; journal segment 1 keeps one real pre-snapshot record.
// child-f92a894c… is a real subagent session (a code review, 10 bash/read_file calls) as Vibe stores one: no meta.json,
// listing-summary.json instead, its usage in the journal; the journal keeps only the action_result records with their
// message parts emptied, and its generation 124 only the manifest and the two projection chunks it names.
// Still synthetic: its recovery segment 69 (a file_system.bash call appended running, then
// replaced completed). Playwright calls are not in the fixture: `navigate`.
export const VIBE_FIXTURE = fileURLToPath(new URL('./vibe', import.meta.url));
export const VIBE_UNIFIED = 'agent/vibe-home/logs/session/unified';

// A projection `effect` entry of a tool call, as the session store keeps it.
let effects = 0;
export const vibeEffect = (toolName, input, status = 'completed', id = `effect-synthetic-${++effects}`) => ({
  createdAt: 1797511599000, detail: { input, kind: 'tool', toolName }, generationStatus: status === 'running' ? 'in_progress' : 'completed',
  id, sessionId: 'synthetic', state: { status, ...(status === 'failed' ? { error: { code: 'tool_failed', message: 'x' } } : {}) },
  title: toolName, toolCallId: id, type: 'effect', updatedAt: 1797511599000 });

// One session: `entries` in a snapshot (CURRENT → manifest → projection chunk), `journal` as append_entry records after it.
// `snapshot: false` is a session that ended before its first snapshot: no CURRENT, everything in the journal.
export function writeVibeSession(dir, id, { start = '2026-12-17T12:47:00+00:00', entries = [], journal = [], snapshot = true } = {}) {
  const s = path.join(dir, VIBE_UNIFIED, id);
  mkdirSync(path.join(s, 'journal'), { recursive: true });
  const seq = snapshot ? 5 : 0;
  if (snapshot) {
    mkdirSync(path.join(s, 'chunks'), { recursive: true });
    mkdirSync(path.join(s, 'generations/0000000000000005'), { recursive: true });
    writeFileSync(path.join(s, 'chunks/c1.json'), JSON.stringify(entries));
    writeFileSync(path.join(s, 'CURRENT'), JSON.stringify({ generation: '0000000000000005', session_id: id, snapshot_sequence: seq }));
    writeFileSync(path.join(s, 'generations/0000000000000005/manifest.json'), JSON.stringify({ generation: '0000000000000005',
      projection_state: { chunks: ['c1'] }, recovery_journal_segment: { first_sequence: seq + 1, path: 'journal/0000000000000006.jsonl' }, snapshot_sequence: seq }));
  }
  const records = journal.map((entry, i) => ({ payload: { delta: [{ entry, op: 'append_entry' }] }, sequence: seq + 1 + i, type: 'projection_delta' }));
  writeFileSync(path.join(s, `journal/${String(seq + 1).padStart(16, '0')}.jsonl`), records.map(line).join(''));
  writeFileSync(path.join(s, 'meta.json'), JSON.stringify({ session_id: id, start_time: start, child_sessions: [] }));
  return s;
}

// `fixture: false` starts from an empty store; `navigate` (default: with the fixture) adds a session with a Playwright
// navigation to localhost:3000. `read` (a file read with read_file) and `skills` ({name, status} skill.read
// calls) go into an extra session after the fixture's.
export function makeVibeTrial(dir, { read, skills = [], fixture = true, navigate = fixture } = {}) {
  if (fixture) cpSync(VIBE_FIXTURE, dir, { recursive: true });
  else mkdirSync(path.join(dir, VIBE_UNIFIED), { recursive: true });
  if (read || skills.length) {
    writeVibeSession(dir, 'ffffffff-0000-4000-8000-000000000001', { entries: [
      ...skills.map(({ name, status }) => vibeEffect('skill.read', { name }, status)),
      ...(read ? [vibeEffect('file_system.read_file', { path: `/workspace/${read}` })] : []),
    ] });
  }
  if (navigate) {
    writeVibeSession(dir, 'ffffffff-0000-4000-8000-000000000002', { start: '2026-12-18T00:00:00+00:00', entries: [
      vibeEffect('mcp_playwright.browser_navigate', { url: 'http://localhost:3000/' })] });
  }
  return dir;
}

function writeUserLog(dir, bridgeFailure) {
  mkdirSync(path.join(dir, 'user-agent'), { recursive: true });
  writeFileSync(path.join(dir, 'user-agent/claude-code.txt'),
    line({ type: 'assistant', message: { content: [{ type: 'text', text: bridgeFailure ? 'BRIDGE FAILURE: Token refresh failed: 401' : 'Danke!' }] } }));
}

export const RESULT = {
  started_at: '2026-10-10T11:46:00Z', finished_at: '2026-10-10T11:52:43Z',
  environment_setup: { started_at: '2026-10-10T11:46:01Z', finished_at: '2026-10-10T11:46:15Z' },
  agent_execution: { started_at: '2026-10-10T11:46:39Z', finished_at: '2026-10-10T11:52:39Z' },
  verifier: { started_at: '2026-10-10T11:52:42Z', finished_at: '2026-10-10T11:52:43Z' },
  agent_result: { n_input_tokens: 235649, n_cache_tokens: 224706, n_output_tokens: 2072 },
  exception_info: null,
};

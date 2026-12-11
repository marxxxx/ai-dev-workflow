// e2e/lib/fixtures/make.mjs: builds fixture trial dirs in a temp dir for tests
import { mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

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

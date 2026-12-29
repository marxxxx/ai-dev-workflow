// Host-side metrics from a Harbor trial directory. Target tokens come from the agent's native
// session logs, because Harbor's own numbers cover the simulated user or only the last turn.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { readJsonl, walk } from './fsutil.mjs';

const zero = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
const finish = (t) => ({ ...t, total: t.input + t.output + t.cacheRead + t.cacheWrite });

export function claudeEvents(trialDir) {
  return walk(path.join(trialDir, 'agent/sessions/projects'))
    .filter((f) => f.endsWith('.jsonl')).flatMap(readJsonl);
}
export function codexEvents(trialDir) {
  return walk(path.join(trialDir, 'agent/sessions'))
    .filter((f) => /rollout-.*\.jsonl$/.test(f)).sort().flatMap(readJsonl);
}
// OpenCode 2 keeps messages in session_message. Since 2.4.4 a message's parts (text, reasoning, tool calls) live in
// session_part and its `content` stays empty; earlier 2.x versions hold them in `content`.
function openCodeRows(trialDir) {
  const file = path.join(trialDir, 'agent/opencode/xdg-data/opencode/opencode.db');
  if (!existsSync(file)) return { messages: [], parts: [] };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const messages = db.prepare('select type, data from session_message order by seq').all()
      .map((r) => ({ ...JSON.parse(r.data), role: r.type }));
    const hasParts = db.prepare("select 1 from sqlite_master where type = 'table' and name = 'session_part'").get();
    const parts = hasParts
      ? db.prepare('select p.data from session_part p join session_message m on m.id = p.message_id order by m.seq, p.ordinal').all()
        .map((r) => JSON.parse(r.data))
      : messages.flatMap((m) => m.content ?? []);
    return { messages, parts };
  } finally { db.close(); }
}

// Every opencode tool call as {name, status, input}.
function openCodeTools(trialDir) {
  return openCodeRows(trialDir).parts.filter((c) => c.type === 'tool')
    .map((c) => ({ name: c.name, status: c.state?.status, input: c.state?.input ?? {} }));
}

// Vibe keeps one store per session (subagents are child sessions) under VIBE_HOME, which the Harbor agent puts in the
// agent logs dir: CURRENT → generations/<g>/manifest.json → projection_state.chunks (chunks/<id>.json, JSON arrays of
// entries) is a snapshot up to snapshot_sequence. The journal segments (journal/<first sequence>.jsonl) log every
// record; the snapshot already holds the earlier ones, so only the segments from the manifest's recovery_journal_segment
// on are replayed (a session cut off before its next snapshot; without a snapshot, all of them). Replay folds the
// projection ops of projection_delta and session_relocated records as Vibe's apply_projection_delta does: append_entry
// (an id already present is replaced), replace_entry and remove_entry by id, set_history_entries replaces the list.
export const VIBE_SESSIONS = 'agent/vibe-home/logs/session/unified';
const VIBE_PROJECTION_RECORDS = new Set(['projection_delta', 'session_relocated']);
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

function vibeSession(dir) {
  const current = readJson(path.join(dir, 'CURRENT'));
  const manifest = current?.generation ? readJson(path.join(dir, 'generations', String(current.generation), 'manifest.json')) : null;
  const isEntry = (e) => e && typeof e === 'object';
  let entries = (manifest?.projection_state?.chunks ?? []).flatMap((c) => readJson(path.join(dir, 'chunks', `${c}.json`)) ?? []).filter(isEntry);
  const after = manifest?.snapshot_sequence ?? 0;
  const from = manifest?.recovery_journal_segment?.first_sequence ?? 0;
  const records = walk(path.join(dir, 'journal')).filter((f) => /^\d+\.jsonl$/.test(path.basename(f)) && Number.parseInt(path.basename(f), 10) >= from)
    .flatMap(readJsonl).filter((r) => VIBE_PROJECTION_RECORDS.has(r.type) && r.sequence > after).sort((a, b) => a.sequence - b.sequence);
  for (const d of records.flatMap((r) => r.payload?.delta ?? [])) {
    if (d.op === 'set_history_entries') entries = (d.entries ?? []).filter(isEntry);
    else if (d.op === 'remove_entry') entries = entries.filter((e) => e.id !== d.id);
    else if ((d.op === 'append_entry' || d.op === 'replace_entry') && isEntry(d.entry)) {
      const at = entries.findIndex((e) => e.id === (d.id ?? d.entry.id));
      if (at >= 0) entries[at] = d.entry; else entries.push(d.entry);
    }
  }
  const meta = readJson(path.join(dir, 'meta.json'));
  const listing = readJson(path.join(dir, 'listing-summary.json'))?.entry?.session;
  return { meta: meta ?? {}, entries, usage: meta ? meta.token_usage : journalUsage(dir, listing), listing };
}

// A subagent session has no meta.json: its usage is in the journal, on the action_result record of each LLM turn
// (payload.result.result.usage; the core_input record after it echoes it, so each action_id counts once), and in its
// listing-summary tokenUsage. Vibe prunes journal segments older than its last snapshots, so a long session's journal
// sum falls short; the listing total may lag the last turn. The larger of the two is used.
function journalUsage(dir, listing) {
  const byAction = new Map();
  for (const r of walk(path.join(dir, 'journal')).filter((f) => /^\d+\.jsonl$/.test(path.basename(f))).flatMap(readJsonl)) {
    const usage = r.type === 'action_result' ? r.payload?.result?.result?.usage : null;
    if (usage) byAction.set(r.payload.action_id ?? r.sequence, usage);
  }
  const sum = (k) => [...byAction.values()].reduce((n, u) => n + (u[k] ?? 0), 0);
  const journal = byAction.size
    ? { input_tokens: sum('input_tokens'), output_tokens: sum('output_tokens'), total_tokens: sum('total_tokens'), cached_input_tokens: sum('cached_input_tokens') }
    : undefined;
  const t = listing?.tokenUsage;
  const listed = t ? { input_tokens: t.inputTokens, output_tokens: t.outputTokens, total_tokens: t.totalTokens, cached_input_tokens: t.cachedInputTokens } : undefined;
  if (!journal || !listed) return journal ?? listed;
  return (listed.total_tokens ?? 0) > journal.total_tokens ? listed : journal;
}

// Every session, in start order (a subagent starts after its parent). A session without meta.json starts at its
// listing-summary createdAt, failing that right after its parent (parentSessionId), failing that last.
function vibeSessions(trialDir) {
  const root = path.join(trialDir, VIBE_SESSIONS);
  let ids;
  try { ids = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
  const sessions = ids.map((id) => ({ id, ...vibeSession(path.join(root, id)) }));
  const own = (s) => Date.parse(s.meta?.start_time) || s.listing?.createdAt;
  const start = (s, depth = 0) => own(s) ?? (depth < 8 && s.listing?.parentSessionId
    ? start(sessions.find((p) => p.id === s.listing.parentSessionId) ?? {}, depth + 1) ?? Infinity : Infinity);
  const rank = (s) => (own(s) === undefined && s.listing?.parentSessionId ? 1 : 0);
  return sessions.sort((a, b) => start(a) - start(b) || rank(a) - rank(b) || a.id.localeCompare(b.id));
}
export function vibeEvents(trialDir) {
  return vibeSessions(trialDir).flatMap((s) => s.entries);
}

// Every vibe tool call (a projection effect) as {name, status, input}: MCP tools are mcp_<server>.<tool>.
function vibeTools(trialDir) {
  return vibeEvents(trialDir).filter((e) => e?.type === 'effect' && e.detail?.toolName)
    .map((e) => ({ name: e.detail.toolName, status: e.state?.status, input: e.detail.input ?? {} }));
}

// The entry skills the adw skill names; loading one of them is the proof that superpowers is active.
export const SUPERPOWERS_ENTRY_SKILLS = ['brainstorming', 'writing-plans'];

export function targetTokens(harness, trialDir) {
  if (harness === 'claude-code') {
    const events = claudeEvents(trialDir);
    if (!events.length) return null;
    const seen = new Set(); const t = zero();
    for (const e of events) {
      const m = e.message;
      if (e.type !== 'assistant' || !m?.usage || seen.has(m.id)) continue;
      seen.add(m.id);
      t.input += m.usage.input_tokens ?? 0; t.output += m.usage.output_tokens ?? 0;
      t.cacheRead += m.usage.cache_read_input_tokens ?? 0; t.cacheWrite += m.usage.cache_creation_input_tokens ?? 0;
    }
    return finish(t);
  }
  if (harness === 'codex') {
    // One rollout per session; subagents get their own file, so sum the last cumulative total of each.
    const t = zero(); let any = false;
    for (const f of walk(path.join(trialDir, 'agent/sessions')).filter((f) => /rollout-.*\.jsonl$/.test(f))) {
      const last = readJsonl(f)
        .filter((e) => e.type === 'event_msg' && e.payload?.type === 'token_count' && e.payload.info)
        .at(-1)?.payload.info.total_token_usage;
      if (!last) continue;
      any = true;
      t.input += last.input_tokens - last.cached_input_tokens; t.output += last.output_tokens;
      t.cacheRead += last.cached_input_tokens;
    }
    return any ? finish(t) : null;
  }
  if (harness === 'opencode') {
    const msgs = openCodeRows(trialDir).messages.filter((m) => m.role === 'assistant');
    if (!msgs.length) return null;
    const t = zero();
    for (const { tokens: k = {} } of msgs) {
      t.input += k.input ?? 0; t.output += (k.output ?? 0) + (k.reasoning ?? 0);
      t.cacheRead += k.cache?.read ?? 0; t.cacheWrite += k.cache?.write ?? 0;
    }
    return finish(t);
  }
  if (harness === 'vibe') {
    // Each session's total (input includes the cached part; a subagent has a session of its own, see journalUsage).
    const usages = vibeSessions(trialDir).map((s) => s.usage).filter(Boolean);
    if (!usages.length) return null;
    const t = zero();
    for (const u of usages) {
      t.input += (u.input_tokens ?? 0) - (u.cached_input_tokens ?? 0); t.output += u.output_tokens ?? 0;
      t.cacheRead += u.cached_input_tokens ?? 0;
    }
    return finish(t);
  }
  throw new Error(`unknown harness: ${harness}`);
}

export function userTokens(result) {
  const a = result.agent_result ?? {};
  return { total: (a.n_input_tokens ?? 0) + (a.n_output_tokens ?? 0) };
}

const secs = (p) => (p?.started_at && p?.finished_at
  ? Math.round((new Date(p.finished_at) - new Date(p.started_at)) / 1000) : null);

export function durations(result) {
  return { setup: secs(result.environment_setup), agent: secs(result.agent_execution),
    verifier: secs(result.verifier), total: secs(result) };
}

// Every tool call as {name, text}: the e2e detector and error counter read only this shape.
export function toolCalls(harness, trialDir) {
  if (harness === 'claude-code') {
    return claudeEvents(trialDir).flatMap((e) => (e.type === 'assistant' ? e.message?.content ?? [] : [])
      .filter((c) => c.type === 'tool_use').map((c) => ({ name: c.name, text: JSON.stringify(c.input) })));
  }
  if (harness === 'codex') {
    return codexEvents(trialDir).filter((e) => e.type === 'response_item' && ['function_call', 'custom_tool_call'].includes(e.payload?.type))
      .map((e) => ({ name: e.payload.name ?? '', text: String(e.payload.arguments ?? e.payload.input ?? '') }));
  }
  if (harness === 'vibe') return vibeTools(trialDir).map((c) => ({ name: c.name, text: JSON.stringify(c.input) }));
  return openCodeTools(trialDir).map((c) => ({ name: c.name, text: JSON.stringify(c.input) }));
}

// Codex runs MCP tools inside its code-mode exec, so its calls come from the completed items.
const CODEX_NON_TOOL_ITEMS = new Set(['UserMessage', 'AgentMessage', 'Reasoning', 'SubAgentActivity']);

// Calls per tool name: built-ins, and MCP tools grouped by server. Every configured server is
// listed, so an unused one shows up with no calls. OpenCode 2 calls MCP tools from Code Mode's
// `execute` code (`tools.<server>.<tool>(…)`); an execute without one counts as a built-in.
// A server with `codemode: false` exposes its tools directly, which OpenCode 2 names `<server>_<tool>`; only the
// configured server names can split those.
const CODE_MODE_CALL = /\btools(?:\.([\w$]+)|\[["']([^"']+)["']\])\.([\w$]+)\s*\(/g;
export function toolUsage(harness, trialDir, servers) {
  const usage = { builtin: {}, mcp: Object.fromEntries(servers.map((s) => [s, {}])) };
  const count = (bucket, name) => { bucket[name] = (bucket[name] ?? 0) + 1; };
  const mcp = (server, tool) => count(usage.mcp[server] ??= {}, tool);
  if (harness === 'codex') {
    for (const e of codexEvents(trialDir)) {
      const item = e.payload?.type === 'item_completed' ? e.payload.item : null;
      if (item?.type === 'McpToolCall') mcp(item.server, item.tool);
      else if (item?.type && !CODEX_NON_TOOL_ITEMS.has(item.type)) count(usage.builtin, item.type);
    }
    return usage;
  }
  if (harness === 'vibe') {
    for (const { name } of vibeTools(trialDir)) {
      const [, server, tool] = name.match(/^mcp_([^.]+)\.(.+)$/) ?? [];
      if (server) mcp(server, tool); else count(usage.builtin, name);
    }
    return usage;
  }
  const prefixes = [...servers].sort((a, b) => b.length - a.length);
  for (const { name, text } of toolCalls(harness, trialDir)) {
    if (harness === 'opencode' && name === 'execute') {
      const code = JSON.parse(text).code ?? '';
      const calls = [...code.matchAll(CODE_MODE_CALL)];
      if (!calls.length) count(usage.builtin, name);
      for (const [, server, quoted, tool] of calls) mcp(server ?? quoted, tool);
      continue;
    }
    const parts = harness === 'claude-code' ? name.match(/^mcp__(.+?)__(.+)$/)?.slice(1) : null;
    const server = harness === 'opencode' ? prefixes.find((s) => name.startsWith(`${s}_`)) : parts?.[0];
    if (!server || server === 'acp') count(usage.builtin, parts?.[1] ?? name); // the ACP bridge serves Claude's built-ins
    else mcp(server, parts?.[1] ?? name.slice(server.length + 1));
  }
  return usage;
}

function toolErrorCount(harness, trialDir) {
  if (harness === 'claude-code') {
    return claudeEvents(trialDir).flatMap((e) => (e.type === 'user' && Array.isArray(e.message?.content) ? e.message.content : []))
      .filter((c) => c.type === 'tool_result' && c.is_error).length;
  }
  if (harness === 'codex') {
    return codexEvents(trialDir).filter((e) => e.payload?.type === 'function_call_output'
      && /^(failed to|error:|Exit code [1-9])/i.test(String(e.payload.output ?? ''))).length;
  }
  if (harness === 'vibe') return vibeTools(trialDir).filter((c) => c.status === 'failed').length;
  return openCodeTools(trialDir).filter((c) => c.status === 'error').length;
}

const VIBE_QUOTA = /"code":\s*-31001\b|"usage_limit"|completion_rate_limited|"(?:status|code)":\s*429\b/;
export function errors(harness, trialDir, result) {
  const log = path.join(trialDir, 'user-agent/claude-code.txt');
  const text = existsSync(log) ? readFileSync(log, 'utf8') : '';
  const bridge = text.match(/BRIDGE FAILURE:[^"\\]*/)?.[0].trim() ?? null;
  const type = result.exception_info?.exception_type ?? null;
  // A usage-limit rejection of a subscription (the simulated user's Claude one, or the target
  // agent's via the ACP bridge) voids the trial. Vibe answers a Mistral rate limit (429) or a spent allowance with ACP
  // error -31001 (code only: the message texts also occur in tool output) and marks the turn
  // completion_rate_limited in its session store.
  const trajectory = existsSync(path.join(trialDir, 'agent/bridge-trajectory.json'))
    ? readFileSync(path.join(trialDir, 'agent/bridge-trajectory.json'), 'utf8') : '';
  const quota = text.includes('"api_error":"usage_limit_reached"') || /"codexErrorInfo":\s*"usageLimitExceeded"/.test(trajectory)
    || (harness === 'vibe' && (VIBE_QUOTA.test(trajectory) || JSON.stringify(vibeEvents(trialDir)).includes('"completion_rate_limited"')));
  return { harbor: type, bridge, tool: toolErrorCount(harness, trialDir), timeout: /Timeout/i.test(type ?? ''), quota };
}

// A Playwright navigation (browser_navigate, or page.goto in browser_run_code[_unsafe]) to the app port. Codex runs MCP tools
// from its code-mode exec, whose text may only load the code from a file: its completed Playwright items count with their
// arguments and result (which names the page URL).
const PLAYWRIGHT_NAV = /browser_(navigate|run_code)/;
export function e2ePerformed(harness, trialDir, port) {
  const url = new RegExp(`(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0):${port}(?!\\d)`);
  const codexMcp = harness === 'codex' ? codexEvents(trialDir).map((e) => (e.payload?.type === 'item_completed' ? e.payload.item : null))
    .filter((i) => i?.type === 'McpToolCall' && i.server === 'playwright')
    .map((i) => ({ name: i.tool ?? '', text: JSON.stringify([i.arguments ?? null, i.result ?? null]) })) : [];
  return [...toolCalls(harness, trialDir), ...codexMcp].some((c) => PLAYWRIGHT_NAV.test(c.name + c.text) && url.test(c.text)) ? 1 : 0;
}

// The adw skill's spec/plan review hook: the agent read show-me's SKILL.md (user-invoked only, so read as a file).
// Vibe may also load it with its skill tool (skill.read), which names the skill instead of the file.
export function showMeRead(harness, trialDir) {
  return toolCalls(harness, trialDir).some((c) => /show-me[\\/]+SKILL\.md/.test(c.text)
    || (harness === 'vibe' && c.name === 'skill.read' && JSON.parse(c.text).name === 'show-me')) ? 1 : 0;
}

export function softSignals(harness, trialDir) {
  if (harness === 'opencode') {
    // The superpowers plugin injects its bootstrap per request and never stores it, so look for a skill call.
    return { superpowersActive: openCodeTools(trialDir).some((t) => t.name === 'skill' && t.status === 'completed' && SUPERPOWERS_ENTRY_SKILLS.includes(t.input?.id)) };
  }
  if (harness === 'vibe') {
    // A skill the model loads, or the user invokes as /name, is a skill.read effect; superpowers' skills are namespaced.
    return { superpowersActive: vibeTools(trialDir).some((t) => t.name === 'skill.read' && t.status === 'completed'
      && SUPERPOWERS_ENTRY_SKILLS.includes(String(t.input.name ?? '').replace(/^superpowers:/, ''))) };
  }
  if (harness === 'claude-code') {
    // The skills Claude Code offers the session; a plugin's are namespaced. The name alone also occurs in files the agent reads.
    return { superpowersActive: claudeEvents(trialDir).some((e) => e.attachment?.type === 'skill_listing'
      && (e.attachment.names ?? []).some((n) => n.startsWith('superpowers:'))) };
  }
  return { superpowersActive: JSON.stringify(codexEvents(trialDir)).includes('using-superpowers') };
}

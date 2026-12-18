// Exits 0 once vibe-acp, asked for a new session in the given folder (argv[2]), reports the folder trusted and
// offers the Superpowers skill superpowers:brainstorming; 1 otherwise, with what it saw. session/new refuses to
// start without credentials but makes no model call and does not check the key, so a placeholder key stands in for
// a login (and no real one is ever used). Connectors stay off, as in the trials. Used by all-harnesses.sh.
const { spawn } = require('node:child_process');

const cwd = process.argv[2];
const vibe = spawn('vibe-acp', [], {
  cwd,
  detached: true,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, MISTRAL_API_KEY: 'adw-fixture-not-a-key', VIBE_ENABLE_CONNECTORS: 'false' },
});
let stderr = '';
let buffer = '';
const pending = new Map();
const commands = new Set();
const problems = [];
vibe.stderr.on('data', chunk => { stderr += chunk; });
vibe.stdout.on('data', chunk => {
  buffer += chunk;
  for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (!line.trim()) continue;
    let message;
    // A throw here would skip the cleanup below: the line is recorded instead.
    try { message = JSON.parse(line); } catch { problems.push(`vibe-acp printed a non-JSON line: ${line.slice(0, 200)}`); continue; }
    if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    const update = message.method === 'session/update' ? message.params?.update : undefined;
    if (update?.sessionUpdate === 'available_commands_update') for (const { name } of update.availableCommands ?? []) commands.add(name);
  }
});
let id = 0;
const call = (method, params) => new Promise((resolve, reject) => {
  id += 1;
  pending.set(id, message => (message.error ? reject(new Error(`${method}: ${JSON.stringify(message.error)}`)) : resolve(message.result)));
  vibe.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const exited = new Promise(resolve => {
  vibe.on('exit', (code, signal) => resolve(`vibe-acp exited (${signal ?? code})`));
  vibe.on('error', error => resolve(`vibe-acp could not start (${error.message})`));
});
// Writing to a vibe-acp that is gone fails through exited, not as an uncaught EPIPE.
vibe.stdin.on('error', () => {});
// A request fails when vibe-acp exits or does not answer in time, so the probe never hangs.
const request = (method, params, ms = 60_000) => {
  let timer;
  return Promise.race([
    call(method, params),
    exited.then(reason => { throw new Error(`${method}: ${reason}`); }),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${method}: no answer within ${ms / 1000} s`)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

(async () => {
  try {
    await request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const session = await request('session/new', { cwd, mcpServers: [] });
    const trust = session?._meta?.workspace_trust?.status;
    if (trust !== 'trusted') problems.push(`workspace trust of ${cwd} is ${trust}`);
    for (let waited = 0; waited < 30_000 && !commands.has('superpowers:brainstorming'); waited += 500) await sleep(500);
    if (!commands.has('superpowers:brainstorming')) problems.push(`no superpowers:brainstorming among ${[...commands].join(', ') || 'no commands'}`);
  } catch (error) {
    problems.push(error.message);
  } finally {
    // The session's MCP servers are in vibe-acp's process group.
    try { process.kill(-vibe.pid, 'SIGTERM'); } catch { /* gone */ }
  }
  if (problems.length) {
    console.error(`${problems.join('; ')}\n${stderr.trim()}`);
    process.exit(1);
  }
})();

// Ticketing outputs: the resolved include fragment + the azure-devops ado MCP merges (.mcp.json, .codex/config.toml, .vibe/config.toml).

import fs from 'node:fs';
import path from 'node:path';
import { ADO_MCP_PACKAGE, SRC_DIR, bannerText } from './constants.mjs';
import { normalizeLF, dq } from './serialize.mjs';
import { substituteTokens } from './tokens.mjs';

/**
 * Render the resolved ticketing include — the runtime single-source-of-truth that
 * every agent/skill body points at. Selects the github/file variant per config and
 * substitutes global tokens. Returns null when no ticketing backend is configured.
 */
export function renderTicketingInclude(config, globalTokens) {
  const includePath = config.ticketing?.includePath;
  const backend = config.ticketing?.backend;
  if (!includePath || !backend) return null;
  const src = path.join(SRC_DIR, 'includes', `ticketing-${backend}.md`);
  if (!fs.existsSync(src)) {
    throw new Error(`ticketing backend "${backend}" selected but agent-src/includes/ticketing-${backend}.md not found`);
  }
  const fragment = normalizeLF(fs.readFileSync(src, 'utf8'));
  let content = substituteTokens(fragment, globalTokens, null, `includes/ticketing-${backend}.md`);
  content = `<!-- ${bannerText()} -->\n` + content;
  if (!content.endsWith('\n')) content += '\n';
  return { path: includePath, content, plain: true };
}

/**
 * For the azure-devops backend, merge the `ado` MCP server entry into the project's
 * .mcp.json, preserving any other servers and `inputs`. Returns null for other backends.
 * Reads current disk so `check` can re-merge and diff. Not banner-stamped — .mcp.json is
 * partly user-owned; the merge is keyed on the `ado` server name only.
 */
export function renderMcpJson(config, projectRoot) {
  if (config.ticketing?.backend !== 'azure-devops') return null;
  const org = config.ticketing?.azureDevOps?.organization;
  if (!org) {
    throw new Error('ticketing.azureDevOps.organization is required for the azure-devops backend');
  }
  const mcpPath = path.join(projectRoot, '.mcp.json');
  let doc = { mcpServers: {}, inputs: [] };
  if (fs.existsSync(mcpPath)) {
    try {
      doc = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
    } catch (e) {
      throw new Error(`.mcp.json is not valid JSON: ${e.message}`);
    }
    if (!doc.mcpServers || typeof doc.mcpServers !== 'object') doc.mcpServers = {};
  }
  doc.mcpServers.ado = {
    type: 'stdio',
    command: 'npx',
    args: ['-y', ADO_MCP_PACKAGE, org, '-d', 'core', 'work', 'work-items'],
  };
  return { path: '.mcp.json', content: JSON.stringify(doc, null, 2) + '\n', merged: true };
}

export const CODEX_ADO_BEGIN = '# BEGIN ai-dev-workflow managed mcp_servers.ado';
const CODEX_ADO_END = '# END ai-dev-workflow managed mcp_servers.ado';

/** True when adw's BEGIN marker has no END marker after it: a merge would not know where the user's lines resume. */
function unterminatedBlock(content, begin, end) {
  let open = false;
  for (const line of normalizeLF(content || '').split('\n')) {
    if (line.trim() === begin) open = true;
    else if (line.trim() === end) open = false;
  }
  return open;
}

const unterminatedNote = (file) =>
  `Note: ${file} has adw's BEGIN marker without its END marker, so adw left the file unchanged; restore the END marker or remove adw's block and run generate again.`;

export function renderCodexAdoMcpBlock(org) {
  return [
    CODEX_ADO_BEGIN,
    '[mcp_servers.ado]',
    'command = "npx"',
    `args = [${['-y', ADO_MCP_PACKAGE, org, '-d', 'core', 'work', 'work-items'].map(dq).join(', ')}]`,
    CODEX_ADO_END,
  ].join('\n');
}

export function mergeCodexAdoMcpBlock(existingContent, org) {
  if (unterminatedBlock(existingContent, CODEX_ADO_BEGIN, CODEX_ADO_END)) return existingContent;
  const lines = normalizeLF(existingContent || '').split('\n');
  const kept = [];
  let skippingManaged = false;
  let skippingAdoTable = false;

  for (const line of lines) {
    if (line.trim() === CODEX_ADO_BEGIN) {
      skippingManaged = true;
      skippingAdoTable = false;
      continue;
    }
    if (skippingManaged) {
      if (line.trim() === CODEX_ADO_END) skippingManaged = false;
      continue;
    }
    if (/^\s*\[mcp_servers\.ado\]\s*(?:#.*)?$/.test(line)) {
      skippingAdoTable = true;
      continue;
    }
    if (skippingAdoTable && /^\s*\[/.test(line)) {
      skippingAdoTable = false;
    }
    if (skippingAdoTable) continue;
    kept.push(line);
  }

  let prefix = kept.join('\n').replace(/\s+$/u, '');
  const block = renderCodexAdoMcpBlock(org);
  if (prefix.length > 0) prefix += '\n\n';
  return `${prefix}${block}\n`;
}

export function renderCodexAdoMcpToml(config, projectRoot) {
  if (config.ticketing?.backend !== 'azure-devops') return null;
  const org = config.ticketing?.azureDevOps?.organization;
  if (!org) {
    throw new Error('ticketing.azureDevOps.organization is required for the azure-devops backend');
  }
  const configPath = path.join(projectRoot, '.codex', 'config.toml');
  const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
  const out = { path: path.posix.join('.codex', 'config.toml'), content: mergeCodexAdoMcpBlock(existing, org), merged: true };
  if (unterminatedBlock(existing, CODEX_ADO_BEGIN, CODEX_ADO_END)) out.note = unterminatedNote('.codex/config.toml');
  return out;
}

export const VIBE_ADO_BEGIN = '# BEGIN ai-dev-workflow managed mcp_servers ado';
const VIBE_ADO_END = '# END ai-dev-workflow managed mcp_servers ado';
const VIBE_CONFIG = path.posix.join('.vibe', 'config.toml');

export function renderVibeAdoMcpBlock(org) {
  return [
    VIBE_ADO_BEGIN,
    '[[mcp_servers]]',
    'name = "ado"',
    'transport = "stdio"',
    'command = "npx"',
    `args = [${['-y', ADO_MCP_PACKAGE, org, '-d', 'core', 'work', 'work-items'].map(dq).join(', ')}]`,
    VIBE_ADO_END,
  ].join('\n');
}

/**
 * Put adw's managed `[[mcp_servers]]` block into a Vibe config, keeping every other line: replaced in place
 * (lines after it belong to that array element in TOML), appended when missing. A user's own `[[mcp_servers]]`
 * table named `ado` is kept and reported as `foreignAdo`. When the file defines `mcp_servers` statically (an
 * inline array, a plain or dotted table), appending would make it invalid TOML: the file is returned unchanged
 * with `staticServers`. A BEGIN marker without its END marker also returns it unchanged, with `unterminated`.
 */
export function mergeVibeAdoMcpBlock(existingContent, org) {
  if (unterminatedBlock(existingContent, VIBE_ADO_BEGIN, VIBE_ADO_END)) {
    return { content: existingContent, foreignAdo: false, staticServers: false, unterminated: true };
  }
  const block = renderVibeAdoMcpBlock(org);
  const kept = [];
  let skippingManaged = false;
  let replaced = false;
  let inServer = false;
  let topLevel = true;
  let seenArray = false;
  let foreignAdo = false;
  let staticServers = false;
  for (const line of normalizeLF(existingContent || '').split('\n')) {
    if (line.trim() === VIBE_ADO_BEGIN) {
      skippingManaged = true;
      seenArray = true;
      if (!replaced) kept.push(...block.split('\n'));
      replaced = true;
      continue;
    }
    if (skippingManaged) {
      if (line.trim() === VIBE_ADO_END) { skippingManaged = false; inServer = false; topLevel = false; }
      continue;
    }
    if (/^\s*\[/.test(line)) {
      topLevel = false;
      inServer = /^\s*\[\[\s*mcp_servers\s*\]\]\s*(?:#.*)?$/.test(line);
      if (inServer) seenArray = true;
      else if (/^\s*\[\s*mcp_servers\s*\]/.test(line) || (!seenArray && /^\s*\[\s*mcp_servers\s*\./.test(line))) staticServers = true;
    } else if (topLevel && /^\s*mcp_servers\s*[.=]/.test(line)) {
      staticServers = true;
    } else if (inServer && /^\s*name\s*=\s*["']ado["']\s*(?:#.*)?$/.test(line)) {
      foreignAdo = true;
    }
    kept.push(line);
  }
  if (staticServers) return { content: existingContent, foreignAdo: false, staticServers: true };
  if (replaced) return { content: kept.join('\n'), foreignAdo, staticServers: false };
  let prefix = kept.join('\n').replace(/\s+$/u, '');
  if (prefix.length > 0) prefix += '\n\n';
  return { content: `${prefix}${block}\n`, foreignAdo, staticServers: false };
}

export function renderVibeAdoMcpToml(config, projectRoot) {
  if (config.ticketing?.backend !== 'azure-devops') return null;
  const org = config.ticketing?.azureDevOps?.organization;
  if (!org) {
    throw new Error('ticketing.azureDevOps.organization is required for the azure-devops backend');
  }
  const configPath = path.join(projectRoot, VIBE_CONFIG);
  const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
  const { content, foreignAdo, staticServers, unterminated } = mergeVibeAdoMcpBlock(existing, org);
  const out = { path: VIBE_CONFIG, content, merged: true };
  if (unterminated) {
    out.note = unterminatedNote('.vibe/config.toml');
  } else if (staticServers) {
    out.note = `Note: .vibe/config.toml defines mcp_servers without [[mcp_servers]] tables, so adw cannot add its "ado" server; write your servers as [[mcp_servers]] tables and run generate again.`;
  } else if (foreignAdo) {
    out.note = `Note: .vibe/config.toml defines an "ado" MCP server outside adw's managed block; remove yours so Vibe loads only adw's.`;
  }
  return out;
}

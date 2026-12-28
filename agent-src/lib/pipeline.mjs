// Orchestration: renderAll (config → tokens → units → outputs), plus writeAll / checkAll.

import fs from 'node:fs';
import path from 'node:path';
import { KNOWN_PLATFORMS } from './constants.mjs';
import { loadConfig, buildGlobalTokens, screenshotsDir } from './config.mjs';
import { loadUnits } from './units.mjs';
import { substituteManifestStrings, resolveBody } from './tokens.mjs';
import { renderTicketingInclude, renderMcpJson, renderCodexAdoMcpToml, renderVibeAdoMcpToml, CODEX_ADO_BEGIN, VIBE_ADO_BEGIN } from './ticketing.mjs';
import { renderCostInclude } from './cost.mjs';
import { renderLaunchers } from './launchers.mjs';
import { HARNESS_IDS, harnessOfPlatform } from './harnesses.mjs';
import { hasPackageBanner } from './upgrade.mjs';
import { RENDERERS, smokeCheck } from './renderers.mjs';

/**
 * Add an output, tagged with `owners` (harness ids; [] = shared). The single place that enforces unique
 * paths: a path declared twice with identical content becomes one output owned by the union (table order).
 */
export function addOutput(outputs, byPath, out) {
  const existing = byPath.get(out.path);
  if (!existing) {
    const added = { ...out, owners: HARNESS_IDS.filter((h) => (out.owners || []).includes(h)) };
    byPath.set(out.path, added);
    outputs.push(added);
    return;
  }
  if (existing.content !== out.content) throw new Error(`Duplicate output path declared: ${out.path}`);
  existing.owners = HARNESS_IDS.filter((h) => existing.owners.includes(h) || (out.owners || []).includes(h));
}

export function renderAll(projectRoot) {
  const config = loadConfig(projectRoot);
  if (config.ticketing?.backend === 'azure-devops' && !config.ticketing?.azureDevOps?.organization) {
    throw new Error('ticketing.azureDevOps.organization is required for the azure-devops backend');
  }
  if (config.ticketing?.backend === 'gitea' && !config.ticketing?.gitea?.login) {
    throw new Error('ticketing.gitea.login is required for the gitea backend (the `tea login add` profile name)');
  }
  screenshotsDir(config); // throws on an invalid agentDev.screenshots
  const globalTokens = buildGlobalTokens(config);
  const units = loadUnits(projectRoot);
  for (const unit of units) substituteManifestStrings(unit, globalTokens);

  const outputs = []; // { path, content, owners }
  const byPath = new Map();

  // The resolved ticketing include — referenced at runtime by every body.
  const ticketing = renderTicketingInclude(config, globalTokens);
  if (ticketing) {
    if (/\{\{.*?\}\}/.test(ticketing.content)) {
      throw new Error(`Ticketing include: unresolved placeholder in ${ticketing.path}`);
    }
    addOutput(outputs, byPath, ticketing);
  }

  // The resolved cost include — the adw skill's single source of truth for the ccusage cost total.
  const cost = renderCostInclude(config, globalTokens);
  if (cost) {
    if (/\{\{.*?\}\}/.test(cost.content)) {
      throw new Error(`Cost include: unresolved placeholder in ${cost.path}`);
    }
    addOutput(outputs, byPath, cost);
  }

  // The azure-devops backend also owns the `ado` entry in .mcp.json (non-destructive merge).
  const mcp = renderMcpJson(config, projectRoot);
  if (mcp) {
    addOutput(outputs, byPath, { ...mcp, owners: ['claude-code'] });
  }

  // The azure-devops backend also owns the Codex project-local `ado` MCP server config.
  const codexAdoMcp = renderCodexAdoMcpToml(config, projectRoot);
  if (codexAdoMcp) {
    addOutput(outputs, byPath, { ...codexAdoMcp, owners: ['codex'] });
  }

  // ...and the `ado` server in Vibe's project config (loaded only in a trusted folder).
  const vibeAdoMcp = renderVibeAdoMcpToml(config, projectRoot);
  if (vibeAdoMcp) {
    addOutput(outputs, byPath, { ...vibeAdoMcp, owners: ['vibe'] });
  }

  for (const unit of units) {
    const platforms = unit.manifest.platforms || {};
    for (const platform of Object.keys(platforms)) {
      if (!KNOWN_PLATFORMS.includes(platform)) {
        throw new Error(`Unit ${unit.kind}/${unit.name}: unknown platform "${platform}"`);
      }
    }
    // Validate declared overlays exist (every overlay file under overlays/ keys a known platform).
    for (const overlayPlatform of Object.keys(unit.overlays)) {
      if (!KNOWN_PLATFORMS.includes(overlayPlatform)) {
        throw new Error(`Unit ${unit.kind}/${unit.name}: overlay for unknown platform "${overlayPlatform}"`);
      }
    }

    for (const platform of Object.keys(platforms)) {
      const render = RENDERERS[unit.kind][platform];
      if (!render) throw new Error(`No renderer for ${unit.kind}/${platform}`);
      const body = resolveBody(unit, platform, globalTokens);
      for (const out of render(unit, body)) {
        if (/\{\{.*?\}\}/.test(out.content)) {
          throw new Error(`Unit ${unit.kind}/${unit.name} (${platform}): unresolved placeholder in ${out.path}`);
        }
        smokeCheck(out, platform, unit);
        addOutput(outputs, byPath, { ...out, owners: [harnessOfPlatform(platform)] });
      }
    }
  }
  for (const out of renderLaunchers(projectRoot)) {
    addOutput(outputs, byPath, out);
  }
  return outputs;
}

export function writeAll(outputs, projectRoot) {
  for (const out of outputs) {
    const abs = path.join(projectRoot, out.path);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, out.content);
    if (out.mode) fs.chmodSync(abs, out.mode);
  }
  console.log(`Generated ${outputs.length} file(s) from agent-src/.`);
}

/** Split outputs by the project's selection: shared outputs and those of a selected harness are written. */
export function partitionOutputs(outputs, selected) {
  const write = [];
  const unselected = [];
  for (const out of outputs) {
    (out.owners.length === 0 || out.owners.some((h) => selected.includes(h)) ? write : unselected).push(out);
  }
  return { write, unselected };
}

/**
 * Delete the files of unselected outputs that carry this package's banner, then their directories
 * while empty (never the project root). Merged files (.mcp.json, .codex/config.toml, .vibe/config.toml) are never touched.
 * Returns project-relative paths: `deleted`, `kept` (no banner: not ours) and `merged` (left alone, and
 * still holding the ado entry), plus `owners` (path → harness ids) for each deleted file.
 */
export function removeUnselected(unselected, projectRoot, { dryRun = false } = {}) {
  const deleted = [];
  const kept = [];
  const merged = [];
  const owners = {};
  const root = path.resolve(projectRoot);
  for (const out of unselected) {
    const abs = path.join(root, out.path);
    if (!fs.existsSync(abs)) continue;
    if (out.merged) { if (holdsAdoEntry(abs)) merged.push(out.path); continue; }
    if (!hasPackageBanner(fs.readFileSync(abs, 'utf8'))) { kept.push(out.path); continue; }
    deleted.push(out.path);
    owners[out.path] = out.owners;
    if (dryRun) continue;
    fs.rmSync(abs);
    for (let dir = path.dirname(abs); dir !== root && dir.startsWith(root + path.sep); dir = path.dirname(dir)) {
      if (fs.readdirSync(dir).length) break;
      fs.rmdirSync(dir);
    }
  }
  return { deleted, kept, merged, owners };
}

/** Whether a merged file (.mcp.json, .codex/config.toml, .vibe/config.toml) still holds adw's azure-devops "ado" entry. */
function holdsAdoEntry(abs) {
  const text = fs.readFileSync(abs, 'utf8');
  if (abs.endsWith('.toml')) return text.includes(CODEX_ADO_BEGIN) || text.includes(VIBE_ADO_BEGIN);
  try { return Boolean(JSON.parse(text)?.mcpServers?.ado); } catch { return false; }
}

/** `harness codex is not selected` / `harnesses a, b are not selected`. */
export function unselectedReason(owners) {
  return owners.length > 1 ? `harnesses ${owners.join(', ')} are not selected` : `harness ${owners[0]} is not selected`;
}

/** Write the selected outputs, remove the others' files and print what happened. Returns the unselected outputs' result. */
export function writeSelected(outputs, projectRoot, selected, { dryRun = false } = {}) {
  const { write, unselected } = partitionOutputs(outputs, selected);
  if (!dryRun) writeAll(write, projectRoot);
  for (const out of write) if (out.note) console.warn(out.note);
  const result = removeUnselected(unselected, projectRoot, { dryRun });
  for (const rel of result.deleted) console.log(`${dryRun ? 'Would delete' : 'Deleted'} ${rel} (${unselectedReason(result.owners[rel])})`);
  for (const rel of result.kept) console.warn(`Kept ${rel}: not generated by adw, left in place.`);
  for (const rel of result.merged) console.warn(`Note: ${rel} still holds the azure-devops "ado" entry for an unselected harness; remove it yourself if you no longer need it.`);
  return { write, ...result };
}

export function checkAll(outputs, projectRoot, { unselected = [] } = {}) {
  const stale = [];
  for (const out of outputs) {
    const abs = path.join(projectRoot, out.path);
    const onDisk = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (onDisk !== out.content) {
      stale.push({ path: out.path, missing: onDisk === null });
    }
  }
  const leftovers = unselected
    .filter((o) => !o.merged && fs.existsSync(path.join(projectRoot, o.path))
      && hasPackageBanner(fs.readFileSync(path.join(projectRoot, o.path), 'utf8')))
    .map((o) => o.path);
  if (stale.length === 0 && leftovers.length === 0) {
    console.log(`--check: ${outputs.length} file(s) up to date.`);
    return 0;
  }
  console.error(`--check: ${stale.length + leftovers.length} file(s) stale, missing or of an unselected harness:`);
  for (const s of stale) console.error(`  ${s.missing ? '[missing]' : '[stale]  '} ${s.path}`);
  for (const rel of leftovers) console.error(`  [unselected] ${rel}`);
  console.error('Run `node agent-src/generate.mjs` to regenerate.');
  return 1;
}

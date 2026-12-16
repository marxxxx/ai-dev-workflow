// Orchestration: renderAll (config → tokens → units → outputs), plus writeAll / checkAll.

import fs from 'node:fs';
import path from 'node:path';
import { KNOWN_PLATFORMS } from './constants.mjs';
import { loadConfig, buildGlobalTokens } from './config.mjs';
import { loadUnits } from './units.mjs';
import { substituteManifestStrings, resolveBody } from './tokens.mjs';
import { renderTicketingInclude, renderMcpJson, renderCodexAdoMcpToml } from './ticketing.mjs';
import { renderCostInclude } from './cost.mjs';
import { renderLaunchers } from './launchers.mjs';
import { HARNESS_IDS, harnessOfPlatform } from './harnesses.mjs';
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

  // The resolved cost include — agent-dev's single source of truth for the ccusage cost total.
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

export function checkAll(outputs, projectRoot) {
  const stale = [];
  for (const out of outputs) {
    const abs = path.join(projectRoot, out.path);
    const onDisk = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (onDisk !== out.content) {
      stale.push({ path: out.path, missing: onDisk === null });
    }
  }
  if (stale.length === 0) {
    console.log(`--check: ${outputs.length} file(s) up to date.`);
    return 0;
  }
  console.error(`--check: ${stale.length} file(s) stale or missing:`);
  for (const s of stale) console.error(`  ${s.missing ? '[missing]' : '[stale]  '} ${s.path}`);
  console.error('Run `node agent-src/generate.mjs` to regenerate.');
  return 1;
}

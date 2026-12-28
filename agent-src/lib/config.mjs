// Config I/O + the two config sources merged into the flat {{token}} namespace.

import fs from 'node:fs';
import path from 'node:path';
import { SRC_DIR, PROJECT_FILE } from './constants.mjs';
import { HARNESS_TABLE } from './harnesses.mjs';

/** Read and parse a JSON file. Returns null when absent unless `required`. */
export function readJson(absPath, label, required) {
  if (!fs.existsSync(absPath)) {
    if (required) throw new Error(`${label} not found at ${absPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(absPath, 'utf8'));
  } catch (e) {
    throw new Error(`${label} is not valid JSON: ${e.message}`);
  }
}

/**
 * Merge the two config sources into the single object the token builder consumes:
 *   - workflow states/artifacts and ticketing.includePath come from the package
 *     (ai-workflow.json) — they are skill-coupled and must not be reconfigured per project.
 *   - project/repository/git identity and the ticketing backend choice come from the
 *     project (.adw/project.json).
 * The package wins on `workflow` and on `ticketing.includePath`; the project owns the rest of
 * `ticketing` (backend, github/file sub-configs). .adw/project.json may be absent on a
 * fresh/unmigrated repo, in which case only the package-owned config is returned.
 */
export function loadConfig(projectRoot) {
  const pkg = readJson(path.join(SRC_DIR, 'config', 'ai-workflow.json'), 'agent-src/config/ai-workflow.json', true);
  const project = readJson(path.join(projectRoot, PROJECT_FILE), PROJECT_FILE, false) || {};
  return {
    ...project,
    workflow: pkg.workflow,
    ticketing: { ...(project.ticketing || {}), includePath: pkg.ticketing?.includePath },
    cost: { ...(project.cost || {}), includePath: pkg.cost?.includePath },
  };
}

/**
 * The folder the adw skill commits a visual change's end-to-end screenshots to (`agentDev.screenshots`),
 * or null when the project turned them off. The skill reads the key itself at run time; `generate` and `check`
 * call this to reject a value the skill could not follow, `adw e2e` to know where screenshots belong.
 */
export function screenshotsDir(project) {
  const value = project?.agentDev?.screenshots;
  if (value === undefined) return 'docs/screenshots';
  if (value === false) return null;
  const dir = typeof value === 'string' && value ? path.posix.normalize(value).replace(/\/$/, '') : '';
  if (!dir || dir === '.' || dir === '..' || dir.startsWith('../') || dir.startsWith('/') || /^[a-z]:|\\/i.test(dir)) {
    throw new Error(`agentDev.screenshots in ${PROJECT_FILE} must be a folder inside the project (such as "docs/screenshots") or false, got ${JSON.stringify(value)}`);
  }
  return dir;
}

/** Azure DevOps process template → work-item types + workflow-state→board-state map. */
const AZURE_TEMPLATES = {
  basic: {
    featureType: 'Issue',
    bugType: 'Issue',
    stateMapping: {
      'new': 'To Do', 'in-progress': 'Doing', 'review': 'Doing',
    },
  },
  scrum: {
    featureType: 'Product Backlog Item',
    bugType: 'Bug',
    stateMapping: {
      'new': 'New', 'in-progress': 'Committed', 'review': 'Committed',
    },
  },
};

export function azureMapping(template) {
  const m = AZURE_TEMPLATES[template];
  if (!m) throw new Error(`unknown Azure process template "${template}" (expected basic|scrum)`);
  return structuredClone(m);
}

/** Assemble the project-owned .adw/project.json object from flat interview answers. */
export function buildProjectConfig(a) {
  const ticketing = { backend: a.backend };
  if (a.backend === 'file') {
    ticketing.file = { dir: a.file.dir, metadataFile: a.file.metadataFile };
  } else if (a.backend === 'gitea') {
    ticketing.gitea = { login: a.gitea.login };
  } else if (a.backend === 'azure-devops') {
    const m = azureMapping(a.azure.processTemplate);
    ticketing.azureDevOps = {
      organization: a.azure.organization,
      project: a.azure.project,
      featureType: m.featureType,
      bugType: m.bugType,
      processTemplate: a.azure.processTemplate,
      stateMapping: m.stateMapping,
    };
  }
  return {
    project: { name: a.name },
    repository: { slug: a.repoSlug },
    ticketing,
    git: { prTarget: a.prTarget },
    ...(a.harnesses ? { harnesses: a.harnesses } : {}),
  };
}

/**
 * Flatten the structured config into the dotted `{{token}}` namespace shared by
 * every unit body and manifest string. Status tokens resolve to the GitHub label
 * or the file-frontmatter value depending on the selected backend.
 */
export function buildGlobalTokens(config) {
  const c = config || {};
  const t = {};
  const put = (k, v) => { if (v != null) t[k] = String(v); };

  put('project.name', c.project?.name);
  put('repo.slug', c.repository?.slug);

  const backend = c.ticketing?.backend || 'github';
  put('ticketing.backend', backend);
  put('ticketing.include', c.ticketing?.includePath);
  put('ticketing.dir', c.ticketing?.file?.dir);
  put('ticketing.metadataFile', c.ticketing?.file?.metadataFile);
  put('ticketing.gitea.login', c.ticketing?.gitea?.login);
  put('ticketing.azure.organization', c.ticketing?.azureDevOps?.organization);
  put('ticketing.azure.project', c.ticketing?.azureDevOps?.project);
  put('ticketing.azure.featureType', c.ticketing?.azureDevOps?.featureType || 'Issue');
  put('ticketing.azure.bugType', c.ticketing?.azureDevOps?.bugType || 'Issue');

  put('git.prTarget', c.git?.prTarget);

  // Cost accounting: the include path is package-owned (always present). The include tells the adw skill
  // how to total the run's ccusage sessions and post the cost summary.
  put('cost.include', c.cost?.includePath);

  for (const [k, v] of Object.entries(c.workflow?.artifacts || {})) put(`artifact.${k}`, v);
  const usesTagLabels = backend === 'github' || backend === 'gitea' || backend === 'azure-devops';
  const azMap = c.ticketing?.azureDevOps?.stateMapping || {};
  for (const s of c.workflow?.states || []) {
    put(`status.${s.id}`, usesTagLabels ? s.label : s.frontmatter);
    put(`azureState.${s.id}`, azMap[s.id] || s.azureState);
  }

  // Per render platform: each harness reads the show-me copy at its own path.
  t['showMe.skill'] = Object.fromEntries(Object.values(HARNESS_TABLE).map((h) => [h.platform, h.showMe]));

  // Free-form escape hatch: config.tokens overrides any derived token.
  for (const [k, v] of Object.entries(c.tokens || {})) put(k, v);

  return t;
}

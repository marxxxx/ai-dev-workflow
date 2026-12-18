// Local E2E config: package defaults deep-merged with the project's .adw/project.json `.e2e`, then the CLI harness/model.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_HARNESSES, HARNESSES } from '../lib/llm.mjs';
import { LANGUAGES } from './language.mjs';
import { PROJECT_FILE } from '../../agent-src/lib/constants.mjs';
import { selectedHarnesses } from '../../agent-src/lib/harnesses.mjs';

const DEFAULTS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'defaults.json'), 'utf8'));
const ROLES = ['answerer', 'verifier', 'review'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Objects merge key by key; arrays and scalars from the override replace.
function merge(base, over) {
  if (!isObject(base) || !isObject(over)) return over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in base ? merge(base[k], v) : v;
  return out;
}

function checkHarness(name, harness, valid = HARNESSES) {
  if (harness != null && !valid.includes(harness)) throw new Error(`e2e.${name}.harness must be one of ${valid.join(', ')}`);
}

// The harness a role without its own runs on: the agent's, or for an agent that runs only as the agent under test (vibe)
// the first other harness the project selected, in table order; null when there is none.
export const defaultRoleHarness = (agentHarness, selected) =>
  (HARNESSES.includes(agentHarness) ? agentHarness : HARNESSES.find((h) => selected.includes(h)) ?? null);

export function loadLocalConfig(projectRoot, { harness, model } = {}) {
  const root = resolve(projectRoot);
  const file = join(root, PROJECT_FILE);
  const projectFile = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const project = projectFile.e2e ?? {};
  for (const key of Object.keys(project)) if (!(key in DEFAULTS)) throw new Error(`unknown e2e setting: ${key}`);
  const merged = merge(DEFAULTS, project);
  if (!Array.isArray(merged.secretEnv) || !merged.secretEnv.every((n) => typeof n === 'string')) throw new Error('e2e.secretEnv must be an array of strings');
  const stray = merged.secretEnv.filter((n) => !merged.env.includes(n));
  if (stray.length) throw new Error(`e2e.secretEnv names must also be listed in e2e.env: ${stray.join(', ')}`);

  if (merged.language !== null && !LANGUAGES.includes(merged.language)) throw new Error(`e2e.language must be one of ${LANGUAGES.join(', ')} or null`);

  const agent = { harness: harness ?? merged.agent.harness, model: model ?? merged.agent.model };
  checkHarness('agent', agent.harness, AGENT_HARNESSES);
  for (const role of ROLES) checkHarness(role, merged[role].harness);
  if (!agent.harness) throw new Error('no agent harness: pass one or set e2e.agent.harness');
  const selected = selectedHarnesses(projectFile);
  if (!selected.includes(agent.harness)) throw new Error(`harness ${agent.harness} is not in ${PROJECT_FILE} "harnesses"`);

  // A role without its own harness follows the agent's harness (defaultRoleHarness); without its own model, that CLI's
  // default model (null).
  const fallback = defaultRoleHarness(agent.harness, selected);
  const roles = {};
  for (const role of ROLES) {
    const r = merged[role];
    if (r.harness && !selected.includes(r.harness)) {
      throw new Error(`e2e.${role}.harness ${r.harness} is not in ${PROJECT_FILE} "harnesses": the ${role} runs in the project's image, which has only the selected harnesses`);
    }
    const harness = r.harness ?? fallback;
    if (!harness) throw new Error(`no harness for the ${role}: Vibe runs only as the agent under test; add a second harness to ${PROJECT_FILE} "harnesses" so its CLI is in the project's image`);
    roles[role] = { ...r, harness, model: r.model ?? null };
  }
  return { root, ...merged, agent, ...roles };
}

// Judges running on the agent's own harness+model: the report warns that they grade their own work.
export function selfJudged(config) {
  return ['verifier', 'review'].filter((r) => config[r].harness === config.agent.harness && config[r].model === config.agent.model);
}

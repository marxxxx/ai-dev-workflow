// Migration of an old Docker Compose setup (`.adw/compose*.yml`, written by earlier `adw init`) to
// a Dev Container. `classify` reads what `docker compose … config --no-interpolate --format json`
// prints for the overlays the old launcher stacked and sorts every element into adw standard
// (dropped or translated), project-specific (carried over) or unknown (reported; the old files
// then stay). It works on the meaning of the config, not its text, and never reads a host value:
// `${VAR}` references stay references. `translate` turns the classification into the Dev Container
// files: devcontainer.json alone (image shape) or with a .devcontainer/compose.yml (compose shape,
// when the project runs services of its own).

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  DEVCONTAINER_IGNORES, HARNESSES, UPGRADE_ORIGIN, devcontainerConfig, ensureLine, loadFeaturesConfig, maskSlug,
  renderContainerTemplate, renderDevcontainerFiles,
} from './container.mjs';
import {
  CERTS_DIR, COMPOSE_FILES, DEVCONTAINER_COMPOSE, DEVCONTAINER_DIR, DEVCONTAINER_DOCKERFILE, DEVCONTAINER_FILE,
  ENV_FILE, LAUNCHERS, LEGACY_HOME, PACKAGE_SPEC, PROJECT_FILE, README_FILE,
} from './constants.mjs';
import { isOldLauncher } from './launchers.mjs';
import { readJson } from './config.mjs';
import { isUsableCaDir, loadEnv, syncCerts } from '../container/launch.mjs';

export const DEV_SERVICE = 'ai-dev-workflow';
const DIND_SERVICE = 'docker';

/** Environment the old templates set; the Dev Container provides it or no longer needs it. */
export const STANDARD_ENV = [
  'PROJECT_ROOT', 'HOST_UID', 'HOST_GID', 'AZURE_TENANT_ID', 'CONTEXT7_API_KEY',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'DOCKER_HOST', 'TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE', 'TESTCONTAINERS_HOST_OVERRIDE',
  'AGENT_TOOLSTACK_ONLY',
];

/** The capabilities the old templates added back after `cap_drop: [ALL]`. */
export const STANDARD_CAPS = ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'KILL', 'SETUID', 'SETGID'];

// Keys the Dev Container drops whatever their value; the other standard keys only while they keep
// the template's value (a reference to the same host variable, or the dind overlay's literal).
const OBSOLETE_ENV = ['PROJECT_ROOT', 'HOST_UID', 'HOST_GID', 'AGENT_TOOLSTACK_ONLY'];
const DIND_ENV = {
  DOCKER_HOST: 'unix:///run/dind/docker.sock',
  TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: '/run/dind/docker.sock',
  TESTCONTAINERS_HOST_OVERRIDE: 'localhost',
};
const STANDARD_TOP_VOLUMES = ['agent-home', 'docker-data', 'docker-socket'];
const PROXY_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'];
const GIB = 1024 ** 3;
const ADW_IMAGE = /^marxx\/ai-dev-workflow:([\w.-]+)(@sha256:[0-9a-f]+)?$/;
const DIND_IMAGE = /^docker:[^@\s]*dind/;
const DIND_COMMAND = ['dockerd', '--host=unix:///run/dind/docker.sock'];
const DIND_HEALTH_TEST = ['CMD', 'docker', '--host', 'unix:///run/dind/docker.sock', 'info'];

/**
 * A service `environment` as one map. Compose prints a map, or a `KEY=VALUE` list once overlays
 * merge. A key without a value passes the host variable through; it becomes the reference `${KEY}`.
 */
export function envMap(environment) {
  const out = {};
  if (Array.isArray(environment)) {
    for (const entry of environment) {
      const i = entry.indexOf('=');
      if (i < 0) out[entry] = `\${${entry}}`;
      else out[entry.slice(0, i)] = entry.slice(i + 1);
    }
  } else {
    for (const [k, v] of Object.entries(environment ?? {})) out[k] = v === null ? `\${${k}}` : String(v);
  }
  return out;
}

/** Whether `value` is exactly one reference to the variable `name` (`${NAME}`, `${NAME:-x}`, …). */
const isVarRef = (value, name) => new RegExp(`^\\$\\{${name}(?:[:?+-][^}]*)?\\}$`).test(value);

/** Whether `value` of the standard key `key` is what the templates set, so dropping it loses nothing. */
function isStandardValue(key, value) {
  return OBSOLETE_ENV.includes(key) || DIND_ENV[key] === value || isVarRef(value, key);
}

/** A Compose size (`1gb`, `1g`, `1024m`, `1073741824`) in bytes; NaN when it is none. */
export function parseSize(value) {
  if (typeof value === 'number') return value;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kmg]?)b?\s*$/i.exec(String(value));
  if (!m) return NaN;
  return Number(m[1]) * 1024 ** ' kmg'.indexOf(m[2].toLowerCase() || ' ');
}

/**
 * A port of the config in the short syntax `[ip:]published:target[/proto]`; null when it has more.
 * Compose prints objects, but keeps every entry a string once one holds an interpolation.
 */
function portString(p) {
  if (typeof p === 'string') return p;
  const { host_ip: ip, published, target, protocol = 'tcp', mode = 'ingress', ...rest } = p;
  if (Object.keys(rest).length || mode !== 'ingress' || target === undefined) return null;
  const proto = protocol === 'tcp' ? '' : `/${protocol}`;
  const host = published ? `${ip ? `${ip}:` : ''}${published}:` : '';
  return `${host}${target}${proto}`;
}

/** `extra_hosts` (list, or map of host → address or addresses) as `host:address` entries. */
function hostEntries(extraHosts) {
  if (Array.isArray(extraHosts)) return [...extraHosts];
  return Object.entries(extraHosts ?? {}).flatMap(([h, a]) => [a].flat().map((x) => `${h}:${x}`));
}

/** The stack an adw image reference means, or null when it is no adw image. */
function stackOf(ref) {
  const inner = /^\$\{AGENT_IMAGE:?-(.*)\}$/.exec(ref ?? '')?.[1] ?? ref;
  const tag = ADW_IMAGE.exec(inner ?? '')?.[1];
  if (!tag) return null;
  if (/^node(-|$)/.test(tag)) return 'node';
  if (/^dotnet(-|$)/.test(tag)) return 'dotnet';
  return 'generic';
}

/** A mount source relative to `root` (Compose prefixes uninterpolated relative paths with it). */
function withoutRoot(source, root) {
  if (root && source.startsWith(root) && /^[/\\]/.test(source.slice(root.length))) {
    return source.slice(root.length + 1);
  }
  return source;
}

/** Whether a mount is the standard one at `target` whose source is the variable `name`. */
function isVarMount(m, target, name, root) {
  return m.target === target && typeof m.source === 'string' && isVarRef(withoutRoot(m.source, root), name);
}

const describe = (m, root) => `${m.type} ${withoutRoot(m.source ?? '', root) || '(anonymous)'} → ${m.target}`;

/** Unknown messages for the parts of a mount that a Dev Container mount cannot carry. */
function mountProblems(m, at, root) {
  const out = [];
  if (typeof m.source === 'string' && m.source.includes('$')) {
    out.push(`${at}: ${describe(m, root)} depends on a host variable; give it a path inside the project or a named volume`);
    return out;
  }
  if (m.type !== 'bind' && m.type !== 'volume') {
    out.push(`${at}: ${m.type} mount at ${m.target} has no Dev Container mapping; carry it over by hand`);
    return out;
  }
  const { type, source, target, read_only: ro, bind, volume, consistency, ...rest } = m;
  const extra = [
    ...Object.keys(rest),
    ...Object.keys(bind ?? {}).filter((k) => k !== 'create_host_path').map((k) => `bind.${k}`),
    ...Object.keys(volume ?? {}).map((k) => `volume.${k}`),
  ];
  if (extra.length) out.push(`${at}: ${describe(m, root)} uses ${extra.join(', ')}, which has no Dev Container mapping; carry it over by hand`);
  return out;
}

/** What makes a dind `docker` service differ from the adw overlay, apart from its ports. */
function dindDifferences(svc, root) {
  const at = `services.${DIND_SERVICE}`;
  const out = [];
  for (const [key, value] of Object.entries(svc)) {
    const differs = (what) => out.push(`${at}.${key}: ${what} differs from the adw dind overlay; carry it over by hand`);
    switch (key) {
      case 'image': case 'ports': case 'extra_hosts': break;
      case 'privileged': if (value !== true) differs(`privileged: ${value}`); break;
      case 'command':
        if (!(Array.isArray(value) && value.length === 3 && isDeepStrictEqual(value.slice(0, 2), DIND_COMMAND)
          && /^--group=\$\{HOST_GID(:-\d+)?\}$/.test(value[2]))) differs(`command ${JSON.stringify(value)}`);
        break;
      case 'environment':
        for (const [k, v] of Object.entries(envMap(value))) {
          const proxy = PROXY_ENV.includes(k) && isVarRef(v, k);
          const certs = k === 'SSL_CERT_DIR' && v === '/etc/ssl/certs:/etc/agent-certs';
          if (!proxy && !certs) differs(`${k}=${v}`);
        }
        break;
      case 'volumes':
        for (const m of value) {
          const standard = isVarMount(m, '/workspace', 'PROJECT_ROOT', root)
            || isVarMount(m, '/etc/agent-certs', 'AGENT_CA_DIR', root)
            || (m.type === 'volume' && m.source === 'docker-data' && m.target === '/var/lib/docker')
            || (m.type === 'volume' && m.source === 'docker-socket' && m.target === '/run/dind');
          if (!standard) differs(describe(m, root));
        }
        break;
      case 'healthcheck': if (!isDeepStrictEqual(value?.test, DIND_HEALTH_TEST)) differs(`healthcheck ${JSON.stringify(value?.test)}`); break;
      case 'networks': if (!isDeepStrictEqual(value, { default: null })) differs(`networks ${Object.keys(value).join(', ')}`); break;
      default: out.push(`${at}.${key}: not part of the adw dind overlay; carry it over by hand`);
    }
  }
  return out;
}

/** Whether the Dockerfile builds on `ARG BASE_IMAGE`; returns its default (or '') then, else null. */
function baseImageArg(text) {
  const arg = /^\s*ARG\s+BASE_IMAGE(?:\s*=\s*("?)([^\s"]*)\1)?\s*$/im.exec(text);
  const from = /^\s*FROM\s+(?:--\S+\s+)*\$\{?BASE_IMAGE\}?(?:\s|$)/im.test(text);
  return arg && from ? (arg[2] ?? '') : null;
}

/**
 * Sort a merged compose config into what the Dev Container migration needs. `root` is the project
 * directory Compose resolved paths against; `env` (the launcher's variables) only tells which
 * overlays were active and which notes apply. Its values never reach the result.
 */
export function classify(config, { root, env = {} } = {}) {
  const resolved = [];
  const unknown = [];
  const notes = [];
  const name = config.name;
  const topVolumesAll = config.volumes ?? {};
  const svcs = config.services ?? {};
  const dev = svcs[DEV_SERVICE];
  const devAt = `services.${DEV_SERVICE}`;
  const result = {
    name, shape: 'image', stack: 'generic', dind: false, certs: false, build: null,
    environment: {}, masks: [], volumes: [], ports: [], extraHosts: [], shmSize: null, envFiles: [],
    services: {}, topVolumes: {}, dependsOn: {}, networks: {}, topNetworks: {},
    homeVolume: null, resolved, unknown, notes,
  };
  if (!dev) {
    unknown.push(`${devAt}: the service is missing, so there is no dev container to migrate`);
    return result;
  }

  // Top level.
  for (const key of Object.keys(config)) {
    if (['name', 'services', 'volumes', 'networks'].includes(key)) continue;
    if (key.startsWith('x-')) notes.push(`${key}: extension field, not carried over (its YAML anchors are already resolved into the services)`);
    else unknown.push(`${key}: top-level ${key} has no Dev Container mapping; carry it over by hand`);
  }
  for (const [vol, spec] of Object.entries(topVolumesAll)) {
    if (!STANDARD_TOP_VOLUMES.includes(vol)) { result.topVolumes[vol] = spec; continue; }
    // agent-home is still read once (by its name) for the logins; the dind volumes go with the sidecar.
    const kept = vol === 'agent-home' ? ['name', 'external'] : ['name'];
    const extra = Object.keys(spec ?? {}).filter((k) => !kept.includes(k));
    if (extra.length) unknown.push(`volumes.${vol}: ${extra.join(', ')} on this adw volume would be dropped with it; carry it over by hand`);
  }
  result.homeVolume = topVolumesAll['agent-home'] ? (topVolumesAll['agent-home'].name ?? `${name}_agent-home`) : null;
  for (const [net, spec] of Object.entries(config.networks ?? {})) {
    const standard = net === 'default' && isDeepStrictEqual(spec ?? {}, { name: `${name}_default` });
    if (!standard) result.topNetworks[net] = spec;
  }

  // The dind sidecar and the project's own services.
  const dindSvc = svcs[DIND_SERVICE] && DIND_IMAGE.test(svcs[DIND_SERVICE].image ?? '') ? svcs[DIND_SERVICE] : null;
  if (dindSvc) {
    resolved.push(`services.${DIND_SERVICE}: the Docker-in-Docker sidecar becomes the docker-in-docker Feature`);
    unknown.push(...dindDifferences(dindSvc, root));
    const ports = (dindSvc.ports ?? []).map((p) => [p, portString(p)]);
    for (const [p, s] of ports) {
      if (s) result.ports.push(s);
      else unknown.push(`services.${DIND_SERVICE}.ports: ${JSON.stringify(p)} has no short form; carry it over by hand`);
    }
    if (ports.length) resolved.push(`services.${DIND_SERVICE}.ports: ports move back to the dev container (${ports.map(([, s]) => s).filter(Boolean).join(', ')})`);
    const hosts = hostEntries(dindSvc.extra_hosts);
    result.extraHosts.push(...hosts);
    if (hosts.length) resolved.push(`services.${DIND_SERVICE}.extra_hosts: extra hosts move back to the dev container (${hosts.join(', ')})`);
  }
  for (const [svcName, svc] of Object.entries(svcs)) {
    if (svcName === DEV_SERVICE || (svcName === DIND_SERVICE && dindSvc)) continue;
    result.services[svcName] = structuredClone(svc);
    const at = `services.${svcName}`;
    for (const m of svc.volumes ?? []) {
      if (typeof m.source === 'string' && m.source.includes('$')) unknown.push(...mountProblems(m, `${at}.volumes`, root));
      else if (m.type === 'volume' && STANDARD_TOP_VOLUMES.includes(m.source)) {
        unknown.push(`${at}.volumes: ${describe(m, root)} uses an adw volume the Dev Container drops; carry it over by hand`);
      }
    }
    if (dindSvc && svc.network_mode === `service:${DIND_SERVICE}`) {
      unknown.push(`${at}.network_mode: service:${DIND_SERVICE} joins the dind sidecar, which the Dev Container drops; carry it over by hand`);
    }
    if (dindSvc && svc.depends_on && Object.hasOwn(svc.depends_on, DIND_SERVICE)) {
      unknown.push(`${at}.depends_on: ${DIND_SERVICE} is the dind sidecar, which the Dev Container drops; carry it over by hand`);
    }
  }
  result.shape = Object.keys(result.services).length ? 'compose' : 'image';

  // The dev service.
  let certsBind = false;
  for (const [key, value] of Object.entries(dev)) {
    const at = `${devAt}.${key}`;
    const odd = (what) => unknown.push(`${at}: ${what}; carry it over by hand`);
    switch (key) {
      case 'image': case 'build': break; // below, together
      case 'working_dir': if (value !== '/workspace') odd(`${value} differs from /workspace, where the Dev Container works`); break;
      case 'init': case 'tty': case 'stdin_open': if (value !== true) odd(`${value} differs from the adw template (true)`); break;
      case 'command': if (!isDeepStrictEqual(value, ['bash'])) odd(`${JSON.stringify(value)} differs from the adw template (["bash"])`); break;
      case 'security_opt': {
        const extra = value.filter((o) => o !== 'no-new-privileges:true' && o !== 'no-new-privileges');
        if (extra.length) odd(`${extra.join(', ')} is not part of the adw hardening`);
        break;
      }
      case 'cap_drop': if (!isDeepStrictEqual(value, ['ALL'])) odd(`${value.join(', ')} differs from the adw hardening (ALL)`); break;
      case 'cap_add': {
        const extra = value.filter((c) => !STANDARD_CAPS.includes(c));
        if (extra.length) odd(`${extra.join(', ')} is not part of the adw capability set`);
        break;
      }
      case 'shm_size': if (parseSize(value) !== GIB) result.shmSize = String(value); break;
      case 'environment':
        for (const [k, v] of Object.entries(envMap(value))) {
          if (k === 'AGENT_TOOLSTACK_ONLY') resolved.push(`${at}.AGENT_TOOLSTACK_ONLY: obsolete with the Features, dropped`);
          else if (!STANDARD_ENV.includes(k) || !isStandardValue(k, v)) result.environment[k] = v;
        }
        break;
      case 'volumes':
        for (const m of value) {
          if (isVarMount(m, '/workspace', 'PROJECT_ROOT', root)) continue;
          if (isVarMount(m, '/etc/agent-certs', 'AGENT_CA_DIR', root)) { certsBind = true; continue; }
          if (m.type === 'volume' && m.source === 'agent-home' && m.target === '/home/dev') continue;
          if (m.type === 'volume' && m.source === 'docker-socket' && m.target === '/run/dind') continue;
          const problems = mountProblems(m, at, root);
          if (problems.length) { unknown.push(...problems); continue; }
          if (m.type === 'volume' && !m.source) { unknown.push(`${at}: the volume at ${m.target} is anonymous, so there is no name to keep; give it a named volume`); continue; }
          if (m.type === 'volume' && m.target.startsWith('/workspace/')) {
            result.masks.push({ target: m.target, volume: m.source, name: topVolumesAll[m.source]?.name ?? `${name}_${m.source}` });
          } else {
            result.volumes.push({ type: m.type, source: m.source, target: m.target, readOnly: m.read_only === true });
          }
        }
        break;
      case 'ports':
        for (const p of value) {
          const s = portString(p);
          if (s) result.ports.push(s);
          else odd(`${JSON.stringify(p)} has no short form`);
        }
        break;
      case 'extra_hosts': result.extraHosts.push(...hostEntries(value)); break;
      case 'env_file':
        result.envFiles.push(...value.map((e) => (typeof e === 'string' ? { path: e, required: true } : { path: e.path, required: e.required !== false })));
        break;
      case 'depends_on':
        for (const [dep, spec] of Object.entries(value)) {
          if (!(dep === DIND_SERVICE && dindSvc)) result.dependsOn[dep] = spec;
        }
        break;
      case 'networks':
        for (const [net, spec] of Object.entries(value)) {
          if (!(net === 'default' && spec === null)) result.networks[net] = spec;
        }
        break;
      case 'network_mode': if (!(value === `service:${DIND_SERVICE}` && dindSvc)) odd(`${value} has no Dev Container mapping`); break;
      default: odd('not part of the adw template and has no Dev Container mapping');
    }
  }
  result.dind = Boolean(dindSvc) || env.AGENT_DIND === '1';
  result.certs = certsBind || Boolean(env.AGENT_CA_DIR);
  const hardened = isDeepStrictEqual(dev.cap_drop, ['ALL'])
    && (dev.security_opt ?? []).some((o) => o === 'no-new-privileges:true' || o === 'no-new-privileges');
  if (!hardened && !result.dind) {
    notes.push(`${devAt}: the old setup ran without the adw hardening (cap_drop: [ALL], no-new-privileges); the Dev Container applies it now, with the adw capability set`);
  }
  if (certsBind) resolved.push(`${devAt}.volumes: the certificates bind (AGENT_CA_DIR → /etc/agent-certs) becomes the certificates build step`);
  if (result.homeVolume) resolved.push(`${devAt}.volumes: agent-home (${result.homeVolume}) is mounted read-only as the legacy home, so logins can be copied once`);

  if (result.shape === 'image') {
    for (const net of Object.keys(result.networks)) unknown.push(`${devAt}.networks: ${net} needs other services, but the dev container runs without Compose; carry it over by hand`);
    for (const net of Object.keys(result.topNetworks)) unknown.push(`networks: ${net} needs other services, but the dev container runs without Compose; carry it over by hand`);
  }

  // Image or project build.
  const imageStack = dev.image === undefined ? null : stackOf(dev.image);
  if (dev.build) {
    const { context, dockerfile = 'Dockerfile', args = {}, ...rest } = dev.build;
    for (const k of Object.keys(rest)) unknown.push(`${devAt}.build.${k}: has no mapping in the migrated build; carry it over by hand`);
    const { BASE_IMAGE: baseArg, ...otherArgs } = args;
    result.build = { context, dockerfile, args: otherArgs };
    const file = path.resolve(context ?? root, dockerfile);
    let base = null;
    let text = null;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      unknown.push(`${devAt}.build: ${withoutRoot(file, root)} cannot be read (${err.code ?? err.message})`);
    }
    if (text !== null) {
      base = baseImageArg(text);
      if (base === null) unknown.push(`${devAt}.build: ${withoutRoot(file, root)} does not build on ARG BASE_IMAGE (\`ARG BASE_IMAGE\` used in \`FROM\`), so the adw base image cannot be put under it; add those two lines`);
    }
    result.stack = stackOf(baseArg) ?? stackOf(base) ?? imageStack ?? 'generic';
    if (!stackOf(baseArg) && !stackOf(base) && !imageStack) notes.push(`${devAt}.build: the stack could not be told from BASE_IMAGE; generic assumed`);
    if (dev.image !== undefined && !imageStack) notes.push(`${devAt}.image: ${dev.image} only named the built image; the Dev Container names its own`);
  } else if (imageStack) {
    result.stack = imageStack;
  } else {
    unknown.push(dev.image === undefined
      ? `${devAt}: has neither image nor build; carry it over by hand`
      : `${devAt}.image: ${dev.image} is not an adw image; build on the adw image (a Dockerfile with ARG BASE_IMAGE) to migrate it`);
  }
  if (env.AGENT_IMAGE) notes.push('AGENT_IMAGE is set (.adw/.env or the environment); the Dev Container builds on the adw base image and its Features, so the override no longer applies');
  return result;
}


// ---- translate -------------------------------------------------------------------------------

const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const WIN_ABS = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const pathOf = (p) => (WIN_ABS.test(p) ? path.win32 : path.posix);

/**
 * A Compose value as a devcontainer.json value: `${VAR}` and `$VAR` → `${localEnv:VAR}`,
 * `${VAR:-x}`/`${VAR-x}` → `${localEnv:VAR:x}`, `$$` → `$`, literals unchanged. Returns `{ value }`
 * (plus `note` when `${VAR:-x}` loses its "empty means unset"), or `{ unknown }` for the forms the
 * devcontainer CLI has no equivalent of (`:?`, `?`, `:+`, `+`, nested references, a default with `:`).
 * `label` names the value in the messages.
 */
export function toLocalEnv(value, label = 'the value') {
  const s = String(value);
  const notes = [];
  const cannot = (form) => ({ unknown: `${label} uses ${form}, which devcontainer.json cannot express` });
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s[i] !== '$') { out += s[i]; i += 1; continue; }
    const next = s[i + 1];
    if (next === '$') { out += '$'; i += 2; continue; }
    if (next !== '{') {
      const name = VAR_NAME.exec(s.slice(i + 1))?.[0];
      out += name ? `\${localEnv:${name}}` : '$';
      i += 1 + (name?.length ?? 0);
      continue;
    }
    let depth = 0;
    let end = -1;
    for (let j = i + 1; j < s.length; j += 1) {
      if (s[j] === '{') depth += 1;
      else if (s[j] === '}' && --depth === 0) { end = j; break; }
    }
    if (end < 0) return cannot(s.slice(i));
    const form = s.slice(i, end + 1);
    // The CLI splits `${localEnv:NAME:default}` at every `:` and ends it at the first `}`.
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:(:?-)([^:${}]*))?$/.exec(s.slice(i + 2, end));
    if (!m) return cannot(form);
    const [, name, op, def] = m;
    out += def ? `\${localEnv:${name}:${def}}` : `\${localEnv:${name}}`;
    if (op === ':-' && def) {
      notes.push(`${label}: ${form} becomes \${localEnv:${name}:${def}}, which takes the default only when ${name} is unset, no longer when it is empty`);
    }
    i = end + 1;
  }
  return notes.length ? { value: out, note: notes.join('; ') } : { value: out };
}

/**
 * `p` relative to `fromDir` with POSIX separators ('.' for the directory itself) when `p` is an
 * absolute path at or below `root`; otherwise null. Windows paths are compared as Windows paths.
 */
export function relativize(p, root, fromDir = root) {
  if (typeof p !== 'string' || WIN_ABS.test(p) !== WIN_ABS.test(root)) return null;
  const P = pathOf(root);
  if (!P.isAbsolute(p) || !P.isAbsolute(root)) return null;
  const inRoot = P.relative(root, p);
  if (inRoot === '..' || inRoot.startsWith(`..${P.sep}`) || P.isAbsolute(inRoot)) return null;
  return P.relative(fromDir, p).split(P.sep).join('/') || '.';
}

/** The container path of a mount in any form: object, `source=…,target=…` string or Compose `src:target[:mode]`. */
function mountTarget(m) {
  if (m && typeof m === 'object') return m.target ?? m.destination ?? m.dst ?? null;
  if (typeof m !== 'string') return null;
  if (/(?:^|,)(?:target|destination|dst)=/.test(m)) {
    return m.split(',').map((kv) => kv.split('=')).find(([k]) => ['target', 'destination', 'dst'].includes(k))?.[1] ?? null;
  }
  const parts = m.split(':');
  return parts.length === 1 ? parts[0] : parts[1];
}

const MAX_DEPTH = 5;

/**
 * `/workspace/<dir>/node_modules` for the project root and every directory up to depth 5 that
 * holds a package.json, sorted. Never looks inside node_modules or .git.
 */
function nodeModulesTargets(projectRoot) {
  const targets = ['/workspace/node_modules'];
  const queue = [{ rel: '', depth: 0 }];
  while (queue.length) {
    const { rel, depth } = queue.shift();
    const entries = fs.readdirSync(path.join(projectRoot, rel), { withFileTypes: true });
    if (rel && entries.some((e) => e.name === 'package.json' && e.isFile())) targets.push(`/workspace/${rel}/node_modules`);
    if (depth + 1 > MAX_DEPTH) continue;
    for (const e of entries) {
      if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') {
        queue.push({ rel: rel ? `${rel}/${e.name}` : e.name, depth: depth + 1 });
      }
    }
  }
  return targets.sort();
}

const byTarget = (a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : 0);

/**
 * The `node_modules` directories of the project that nothing masks yet: every `package.json`
 * directory, and the root one only for a node project or a root `package.json`. `mounted` are
 * `{ target, volume }`: any mount at the target covers it, a named volume also everything below it
 * (a bind at an ancestor is host files again, so it masks nothing).
 */
function missingMasks(root, stack, mounted) {
  const covered = (t) => mounted.some((m) => t === m.target || (m.volume && t.startsWith(`${m.target.replace(/\/+$/, '')}/`)));
  const rootPackage = fs.existsSync(path.join(root, 'package.json'));
  return nodeModulesTargets(root)
    .filter((t) => t !== '/workspace/node_modules' || stack === 'node' || rootPackage)
    .filter((t) => !covered(t));
}

/** A devcontainer.json mount: the object form, or the string form when it is read-only (objects cannot say so). */
const dcMount = (source, target, type, readOnly) => (readOnly
  ? `source=${source},target=${target},type=${type},readonly`
  : { source, target, type });

/** The full Docker name of the project volume `key`. */
function volumeFullName(c, key) {
  const spec = c.topVolumes[key] ?? {};
  return spec.name ?? (spec.external ? key : `${c.name}_${key}`);
}

/**
 * The old build (context and Dockerfile as Compose printed them) as paths relative to `fromDir`:
 * `{ contextAbs, context, dockerfile }`, with `dockerfile` relative to `dockerfileFrom` ('context'
 * for Compose, 'dir' for devcontainer.json). Pushes an unknown and returns null when one is outside.
 */
function relBuild(c, root, fromDir, dockerfileFrom, unknown) {
  const at = `services.${DEV_SERVICE}.build`;
  const contextAbs = c.build.context ?? root;
  const P = pathOf(contextAbs);
  const dockerfileAbs = P.resolve(contextAbs, c.build.dockerfile ?? 'Dockerfile');
  const context = relativize(contextAbs, root, fromDir);
  const dockerfile = relativize(dockerfileAbs, root, dockerfileFrom === 'context' ? contextAbs : fromDir);
  if (context === null) unknown.push(`${at}: the build context ${contextAbs} is outside the project; carry the build over by hand`);
  else if (dockerfile === null) unknown.push(`${at}: the Dockerfile ${dockerfileAbs} is outside the project; carry the build over by hand`);
  return context === null || dockerfile === null ? null : { contextAbs, dockerfileAbs, context, dockerfile };
}

/** The note for certificates with the project's own Dockerfile, which the migration never edits. */
function certsNote(root, b) {
  const certs = relativize(path.join(root, CERTS_DIR), root, b.contextAbs);
  const file = relativize(b.dockerfileAbs, root, root);
  const outside = certs === null || certs.startsWith('..')
    ? ` The build context must hold ${CERTS_DIR}/; build from the project root.` : '';
  return [
    `${file}: certificates are configured, and this Dockerfile is yours, so it stays untouched. To trust them before the Features install, add after its FROM line:${outside}`,
    `    COPY ${certs ?? CERTS_DIR}/ /usr/local/share/ca-certificates/adw/`,
    '    RUN update-ca-certificates',
    '    ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt',
    `  (update-ca-certificates reads single-certificate PEM *.crt files; the ${DEVCONTAINER_DOCKERFILE} that adw init writes also converts bundles and DER files.)`,
  ].join('\n');
}

const devcontainerText = (config) => renderContainerTemplate('devcontainer.json', { CONFIG: JSON.stringify(config, null, 2), ORIGIN: UPGRADE_ORIGIN });

/** devcontainer.json in image or build mode, for a project without services of its own. */
function imageShape(c, { root, features, harnesses, backend, newMasks, unknown, notes }) {
  const devAt = `services.${DEV_SERVICE}`;
  const devDir = path.join(root, DEVCONTAINER_DIR);
  const base = devcontainerConfig({ name: c.name, stack: c.stack, harnesses, backend, dind: c.dind, certs: c.certs, features });
  const ref = (value, label, at) => {
    const r = toLocalEnv(value, label);
    if (r.unknown) { unknown.push(`${at}: ${r.unknown}`); return null; }
    if (r.note) notes.push(`${at}: ${r.note}`);
    return r.value;
  };

  let build = null;
  if (c.build) {
    const b = relBuild(c, root, devDir, 'dir', unknown);
    if (b) {
      const args = { BASE_IMAGE: features.base };
      for (const [k, v] of Object.entries(c.build.args ?? {})) {
        const value = ref(v ?? `\${${k}}`, `build arg ${k}`, `${devAt}.build.args`);
        if (value !== null) args[k] = value;
      }
      if (c.certs) {
        Object.assign(args, Object.fromEntries(Object.entries(base.build.args).filter(([k]) => k !== 'BASE_IMAGE')));
        notes.push(certsNote(root, b));
      }
      build = { dockerfile: b.dockerfile, context: b.context, args };
    }
  }
  const config = {};
  for (const [k, v] of Object.entries(base)) {
    if (k === 'image' || k === 'build') {
      if (build) config.build = build;
      else config[k] = v;
    } else config[k] = v;
  }

  for (const [k, v] of Object.entries(c.environment)) {
    const value = ref(v, `environment ${k}`, `${devAt}.environment`);
    if (value !== null) config.containerEnv[k] = value;
  }

  const used = new Set([...c.masks.map((m) => m.volume), ...c.volumes.filter((v) => v.type === 'volume').map((v) => v.source)]);
  for (const key of used) {
    const extra = Object.keys(c.topVolumes[key] ?? {}).filter((k) => k !== 'name' && k !== 'external');
    if (extra.length) unknown.push(`volumes.${key}: ${extra.join(', ')} cannot be expressed in a devcontainer.json mount; carry it over by hand`);
  }
  const masks = [
    ...c.masks.map((m) => ({ source: m.name, target: m.target, type: 'volume' })),
    ...newMasks.map((target) => ({ source: `adw-nm-\${devcontainerId}-${maskSlug(target)}`, target, type: 'volume' })),
  ].sort(byTarget);
  const mounts = [...masks, ...base.mounts];
  for (const v of c.volumes) {
    if (v.type === 'volume') {
      mounts.push(dcMount(volumeFullName(c, v.source), v.target, 'volume', v.readOnly));
      continue;
    }
    const rel = relativize(v.source, root, root);
    if (rel === null) {
      unknown.push(`${devAt}.volumes: bind ${v.source} is outside the project (→ ${v.target}); a mount of it would only work on this machine, so add it to "mounts" by hand if every machine has it`);
      continue;
    }
    mounts.push(dcMount(rel === '.' ? '${localWorkspaceFolder}' : `\${localWorkspaceFolder}/${rel}`, v.target, 'bind', v.readOnly));
  }
  if (c.homeVolume) mounts.push(`source=${c.homeVolume},target=${LEGACY_HOME},type=volume,readonly`);
  config.mounts = mounts;

  const runArgs = config.runArgs.filter((a) => !a.startsWith('--shm-size='));
  const shm = ref(c.shmSize ?? '1g', 'shm_size', `${devAt}.shm_size`);
  runArgs.push(`--shm-size=${shm ?? '1g'}`);
  for (const h of c.extraHosts) {
    const value = ref(h, `extra host ${h}`, `${devAt}.extra_hosts`);
    if (value !== null) runArgs.push(`--add-host=${value}`);
  }
  config.runArgs = runArgs;

  // The devcontainer CLI hands every appPort string to `docker run -p` as it is (host IP, UDP and
  // ranges included), so the old mappings stay; forwardPorts would only reach VS Code.
  const appPort = [];
  for (const p of c.ports) {
    const value = ref(p, `port ${p}`, `${devAt}.ports`);
    if (value !== null) appPort.push(value);
  }
  if (appPort.length) config.appPort = appPort;

  for (const { path: f } of c.envFiles) {
    unknown.push(`${devAt}.env_file: ${relativize(f, root, root) ?? f} cannot be loaded by devcontainer.json; move its settings into containerEnv (as \${localEnv:NAME} references) or into ${ENV_FILE} by hand`);
  }

  const files = [{ path: DEVCONTAINER_FILE, content: devcontainerText(config) }];
  if (c.certs && !c.build) files.push({ path: DEVCONTAINER_DOCKERFILE, content: renderContainerTemplate('Dockerfile') });
  return files;
}

/** A Compose bind source relative to .devcontainer/, written so Compose reads it as a path. */
const composePath = (rel) => (rel.startsWith('.') ? rel : `./${rel}`);

/**
 * A project service as Compose should read it from .devcontainer/compose.yml: resolved paths
 * relative to that file, binds, env files and builds outside the project dropped (and reported), Compose's own default
 * network entry dropped.
 */
function rehomeService(svcName, svc, root, devDir, unknown) {
  const at = `services.${svcName}`;
  const out = structuredClone(svc);
  const local = (p) => typeof p === 'string' && (p.startsWith('/') || WIN_ABS.test(p));
  const move = (p, what) => {
    if (!local(p)) return p;
    const rel = relativize(p, root, devDir);
    if (rel === null) unknown.push(`${at}.${what}: ${p} is outside the project, so it is left out of compose.yml; carry it over by hand`);
    return rel === null ? null : composePath(rel);
  };
  if (isDeepStrictEqual(out.networks, { default: null })) delete out.networks;
  if (out.build && typeof out.build === 'object') {
    // A build that reaches outside the project is left out of compose.yml as a whole: no host path is written.
    const b = out.build;
    const outside = [];
    const rehome = (p, what, fromDir = devDir) => {
      if (!local(p)) return p;
      const rel = relativize(p, root, fromDir);
      if (rel === null) outside.push(`${what} ${p}`);
      return rel === null ? p : composePath(rel);
    };
    const contextAbs = b.context;
    if (local(b.dockerfile) && local(contextAbs)) b.dockerfile = rehome(b.dockerfile, 'the Dockerfile', contextAbs);
    if (b.context) b.context = rehome(b.context, 'the build context');
    for (const [k, v] of Object.entries(b.additional_contexts ?? {})) b.additional_contexts[k] = rehome(v, `the build context ${k}`);
    if (outside.length) {
      unknown.push(`${at}.build: ${outside.join(', ')} ${outside.length > 1 ? 'are' : 'is'} outside the project, so the build is left out of compose.yml; carry it over by hand`);
      delete out.build;
    }
  }
  if (Array.isArray(out.env_file)) {
    out.env_file = out.env_file.map((e) => (typeof e === 'string' ? move(e, 'env_file') : { ...e, path: move(e.path, 'env_file') }))
      .filter((e) => e !== null && e.path !== null);
  }
  if (Array.isArray(out.volumes)) {
    out.volumes = out.volumes.filter((m) => {
      if (m.type !== 'bind' || !local(m.source)) return true;
      const rel = relativize(m.source, root, devDir);
      if (rel === null) {
        unknown.push(`${at}.volumes: bind ${m.source} is outside the project (→ ${m.target}); a mount of it would only work on this machine, so carry it over by hand`);
        return false;
      }
      m.source = composePath(rel);
      return true;
    });
  }
  return out;
}

/** .devcontainer/compose.yml with the project services and devcontainer.json in compose mode. */
function composeShape(c, { root, features, harnesses, backend, newMasks, unknown, notes }) {
  const devDir = path.join(root, DEVCONTAINER_DIR);
  const base = devcontainerConfig({ name: c.name, stack: c.stack, harnesses, backend, dind: c.dind, certs: c.certs, features });
  const proxyArgs = Object.fromEntries(PROXY_ENV.map((v) => [v, `\${${v}:-}`]));
  const dev = {};
  if (c.build) {
    const b = relBuild(c, root, devDir, 'context', unknown);
    if (b) {
      dev.build = { context: b.context, dockerfile: b.dockerfile, args: { BASE_IMAGE: features.base, ...c.build.args, ...(c.certs ? proxyArgs : {}) } };
      if (c.certs) notes.push(certsNote(root, b));
    }
  } else if (c.certs) {
    dev.build = { context: '.', dockerfile: 'Dockerfile', args: { BASE_IMAGE: features.base, ...proxyArgs } };
  } else {
    dev.image = features.base;
  }

  const topVolumes = structuredClone(c.topVolumes);
  const taken = new Set([...Object.keys(topVolumes), 'agent-home']);
  const masks = c.masks.map((m) => ({ volume: m.volume, target: m.target }));
  for (const target of newMasks) {
    let volume = `deps-${maskSlug(target)}`;
    for (let n = 2; taken.has(volume); n += 1) volume = `deps-${maskSlug(target)}-${n}`;
    taken.add(volume);
    topVolumes[volume] = {};
    masks.push({ volume, target });
  }
  const volumes = [`..:/workspace:cached`, ...masks.sort(byTarget).map((m) => `${m.volume}:${m.target}`)];
  for (const v of c.volumes) {
    const ro = v.readOnly ? ':ro' : '';
    if (v.type === 'volume') { volumes.push(`${v.source}:${v.target}${ro}`); continue; }
    const rel = relativize(v.source, root, devDir);
    if (rel === null) {
      unknown.push(`services.${DEV_SERVICE}.volumes: bind ${v.source} is outside the project (→ ${v.target}); a mount of it would only work on this machine, so carry it over by hand`);
      continue;
    }
    volumes.push(`${composePath(rel)}:${v.target}${ro}`);
  }
  if (c.homeVolume) {
    volumes.push(`agent-home:${LEGACY_HOME}:ro`);
    topVolumes['agent-home'] = { name: c.homeVolume };
  }
  dev.volumes = volumes;
  const envFiles = [];
  for (const { path: f, required } of c.envFiles) {
    const rel = relativize(f, root, devDir);
    if (rel === null) unknown.push(`services.${DEV_SERVICE}.env_file: ${f} is outside the project; carry it over by hand`);
    else envFiles.push(required ? composePath(rel) : { path: composePath(rel), required: false });
  }
  dev.env_file = [{ path: relativize(path.join(root, ENV_FILE), root, devDir), required: false }, ...envFiles];
  if (Object.keys(c.environment).length) dev.environment = { ...c.environment };
  if (c.ports.length) dev.ports = [...c.ports];
  if (c.extraHosts.length) dev.extra_hosts = [...c.extraHosts];
  dev.shm_size = c.shmSize ?? '1gb';
  if (!c.dind) {
    dev.cap_drop = ['ALL'];
    dev.cap_add = [...STANDARD_CAPS];
    dev.security_opt = ['no-new-privileges:true'];
  }
  if (Object.keys(c.networks).length) dev.networks = { default: null, ...c.networks };
  if (Object.keys(c.dependsOn).length) dev.depends_on = structuredClone(c.dependsOn);
  dev.command = 'sleep infinity';

  const services = { [DEV_SERVICE]: dev };
  for (const [svcName, svc] of Object.entries(c.services)) services[svcName] = rehomeService(svcName, svc, root, devDir, unknown);
  const compose = { name: c.name, services, volumes: topVolumes };
  if (Object.keys(c.topNetworks).length) compose.networks = structuredClone(c.topNetworks);

  const config = {
    name: c.name,
    dockerComposeFile: 'compose.yml',
    service: DEV_SERVICE,
    // Only the dev service, as the old `compose run` did: compose up adds its depends_on; naming a
    // profiled service or a one-off job here would start it on every launch.
    runServices: [DEV_SERVICE],
    workspaceFolder: '/workspace',
    features: base.features,
    remoteUser: base.remoteUser,
    init: true,
    containerEnv: base.containerEnv,
  };
  const header = [
    '# Services of the Dev Container (devcontainer.json names this file in "dockerComposeFile"), migrated',
    '# from .adw/compose*.yml by `adw upgrade`. This file is yours to edit; adw only ever moves the base',
    '# image digest in it (`adw upgrade`, `./adw.sh rebuild`). Per-machine values come from ../.adw/.env',
    '# (env_file) or your shell (${VAR}).',
  ].join('\n');
  return [
    { path: DEVCONTAINER_FILE, content: devcontainerText(config) },
    { path: DEVCONTAINER_COMPOSE, content: `${header}\n${toYaml(compose)}` },
    ...(c.certs && !c.build ? [{ path: DEVCONTAINER_DOCKERFILE, content: renderContainerTemplate('Dockerfile') }] : []),
  ];
}

/**
 * The Dev Container files for a classified compose setup (`classify`), relative to the project
 * root, in write order. `unknown` and `notes` hold only what the translation adds to the
 * classification's own. `existingMasks` (mounts in any form) count as masked already, so a second
 * run adds no mask twice. Deterministic: the same input gives the same files.
 */
export function translate(classified, {
  root, features = loadFeaturesConfig(), harnesses = HARNESSES, backend, existingMasks = [],
} = {}) {
  const c = classified;
  const unknown = [];
  const notes = [];
  const mounted = [
    ...c.masks.map((m) => ({ target: m.target, volume: true })),
    ...c.volumes.map((v) => ({ target: v.target, volume: v.type === 'volume' })),
    ...existingMasks.map((m) => ({ target: mountTarget(m), volume: true })),
  ].filter((m) => m.target);
  const newMasks = missingMasks(root, c.stack, mounted);
  if (newMasks.length) {
    const dirs = newMasks.map((t) => path.posix.relative('/workspace', t));
    notes.push(`node_modules: ${dirs.join(', ')} had no volume of their own; the Dev Container masks them now, so host and container installs no longer overwrite each other`);
  }
  const ctx = { root, features, harnesses, backend, newMasks, unknown, notes };
  const files = c.shape === 'compose' ? composeShape(c, ctx) : imageShape(c, ctx);
  return { files, unknown, notes };
}

// ---- YAML for the known subset of .devcontainer/compose.yml ----------------------------------

const YAML_WORD = /^(?:true|false|yes|no|on|off|y|n|null|~)$/i;
const YAML_PLAIN = /^[A-Za-z_./][\w./@+ -]*$/;

/** A scalar as YAML: plain when it reads back as the same string, else double-quoted (JSON is valid YAML). */
function yamlScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  const plain = YAML_PLAIN.test(s) && !s.endsWith(' ') && !YAML_WORD.test(s) && !/^\.(?:\d|inf$|nan$)/i.test(s);
  return plain ? s : JSON.stringify(s);
}
const yamlKey = (k) => (/^[A-Za-z_][\w.-]*$/.test(k) && !YAML_WORD.test(k) ? k : JSON.stringify(k));
const isNested = (v) => v !== null && typeof v === 'object' && Object.keys(v).length > 0;
const yamlInline = (v) => (Array.isArray(v) ? '[]' : v !== null && typeof v === 'object' ? '{}' : yamlScalar(v));

function yamlLines(value, indent) {
  const pad = ' '.repeat(indent);
  const lines = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!isNested(item)) { lines.push(`${pad}- ${yamlInline(item)}`); continue; }
      const sub = yamlLines(item, indent + 2);
      lines.push(`${pad}- ${sub[0].slice(indent + 2)}`, ...sub.slice(1));
    }
  } else {
    for (const [k, v] of Object.entries(value)) {
      if (isNested(v)) lines.push(`${pad}${yamlKey(k)}:`, ...yamlLines(v, indent + 2));
      else lines.push(`${pad}${yamlKey(k)}: ${yamlInline(v)}`);
    }
  }
  return lines;
}

/** `value` (maps, lists, strings, numbers, booleans, null) as a YAML block document. */
export function toYaml(value) {
  return `${yamlLines(value, 0).join('\n')}\n`;
}

// ---- .adw/.env and project docs ----------------------------------------------------------------

const OBSOLETE_DOTENV = ['AGENT_IMAGE', 'AGENT_DIND', 'PROJECT_ROOT', 'HOST_UID', 'HOST_GID'];

/**
 * Comment out the `.adw/.env` keys the Dev Container no longer reads, with a note; every other
 * byte (and CRLF line endings) stays. Returns the new text and the keys commented out.
 */
export function commentObsoleteEnv(text) {
  const version = PACKAGE_SPEC.slice(PACKAGE_SPEC.lastIndexOf('@') + 1);
  const keys = [];
  const parts = text.split(/(\r?\n)/); // line, separator, line, …
  for (let i = 0; i < parts.length; i += 2) {
    const key = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(parts[i])?.[1];
    if (!OBSOLETE_DOTENV.includes(key)) continue;
    parts[i] = `# ${parts[i]}  # obsolete: the dev container is defined in .devcontainer/ (adw ${version})`;
    if (!keys.includes(key)) keys.push(key);
  }
  return { text: parts.join(''), keys };
}

const COMPOSE_DOC = /compose\.ai-dev\.yml|\.adw\/compose|docker compose[^\n]*ai-dev-workflow/;

const SKIP_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'target', '.venv', 'dist']);

/** Every `*.md` below `root` outside SKIP_DIRS; an unreadable directory is skipped (this only feeds a hint). */
function walkMarkdown(root, rel = '') {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walkMarkdown(root, child));
    else if (e.isFile() && e.name.endsWith('.md')) out.push(child);
  }
  return out;
}

/**
 * The project's Markdown files that describe the old compose setup, sorted: the files git tracks
 * (or, outside a git checkout, every `*.md` but those in node_modules, .git and build output). Never edits them.
 */
export function composeDocs(root) {
  let files;
  try {
    files = execFileSync('git', ['-C', root, 'ls-files', '-z', '--', '*.md'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\0').filter(Boolean);
  } catch {
    files = walkMarkdown(root);
  }
  return files.filter((f) => {
    try {
      return COMPOSE_DOC.test(fs.readFileSync(path.join(root, f), 'utf8'));
    } catch {
      return false;
    }
  }).sort();
}

// ---- the runner: `upgrade` moves an old compose setup to a Dev Container ------------------------

/**
 * The compose files the old launcher stacked: `.adw/compose.yml`, plus the certificates overlay with
 * `AGENT_CA_DIR`, plus the dind overlay (and its certificates overlay) with `AGENT_DIND=1`; an overlay
 * the project does not have is left out, so docker compose does not fail on it. Absolute paths.
 * `env` is the host environment; `.adw/.env` fills in what it does not set, as in the launcher.
 */
export function composeFilesFor(root, env = {}) {
  const full = loadEnv(root, env);
  const ca = Boolean(full.AGENT_CA_DIR);
  const dind = full.AGENT_DIND === '1';
  return [
    COMPOSE_FILES.base,
    ...(ca ? [COMPOSE_FILES.certs] : []),
    ...(dind ? [COMPOSE_FILES.dind] : []),
    ...(dind && ca ? [COMPOSE_FILES.dindCerts] : []),
  ].filter((rel) => rel === COMPOSE_FILES.base || fs.existsSync(path.join(root, rel))).map((rel) => path.join(root, rel));
}

/** Runs a command and returns spawnSync's result; a Windows `.cmd` (a test fake) needs a shell. */
const defaultRun = (cmd, args, opts) => spawnSync(cmd, args, {
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd), ...opts,
});

const tail = (text, lines = 8) => String(text ?? '').trim().split(/\r?\n/).slice(-lines).join('\n');

/**
 * The merged config of the old setup, as `docker compose … config --no-interpolate --format json`
 * prints it (`ADW_DOCKER` replaces docker). No variable is resolved, so no host value is read.
 */
export function readComposeConfig(root, env = {}, { run = defaultRun } = {}) {
  const docker = env.ADW_DOCKER || 'docker';
  const args = [
    'compose', '--project-directory', root, ...composeFilesFor(root, env).flatMap((f) => ['-f', f]),
    'config', '--no-interpolate', '--format', 'json',
  ];
  const fail = (why) => new Error(`docker compose could not read the old setup: ${why}`);
  const res = run(docker, args, { env });
  if (res.error) throw fail(res.error.message);
  if (res.status !== 0) throw fail(tail(res.stderr) || `exit status ${res.status}`);
  try {
    return JSON.parse(res.stdout);
  } catch (err) {
    throw fail(`its output is not JSON (${err.message})`);
  }
}

/** The project-specific parts a classification carries over, one line each. */
function carriedParts(c, root) {
  const rel = (p) => relativize(p, root, root) ?? p;
  return [
    ...Object.keys(c.environment).map((k) => `environment ${k}`),
    ...c.masks.map((m) => `volume ${m.volume} → ${m.target}`),
    ...c.volumes.map((v) => `${v.type} ${v.type === 'bind' ? rel(v.source) : v.source} → ${v.target}${v.readOnly ? ' (read-only)' : ''}`),
    ...c.ports.map((p) => `port ${p}`),
    ...c.extraHosts.map((h) => `extra host ${h}`),
    ...(c.shmSize ? [`shm_size ${c.shmSize}`] : []),
    ...c.envFiles.map((e) => `env_file ${rel(e.path)}`),
    ...(c.build ? [`build ${rel(path.resolve(c.build.context ?? root, c.build.dockerfile))}`] : []),
    ...Object.keys(c.services).map((n) => `service ${n}`),
    ...Object.keys(c.networks).map((n) => `network ${n}`),
  ];
}

/** The `.adw/README.md` of the current template for this project (it depends only on the ticketing backend). */
function currentReadme(root, project, features) {
  return renderDevcontainerFiles({
    name: '', stack: 'generic', backend: project.ticketing?.backend || 'file',
    giteaLogin: project.ticketing?.gitea?.login || '', projectDir: root, features,
  }).find((f) => f.path === README_FILE).content;
}

/**
 * Retire what only the compose setup read, once none is left in use: comment out the obsolete
 * `.adw/.env` keys (never deleted) and replace `.adw/README.md` while it is the old template (it
 * names .adw/compose.yml). Idempotent: commented keys and the new README no longer match.
 * `writeMissing` writes a missing README. Records into `result` (`envKeys`, `replaced`, `written`).
 */
function retireComposeLeftovers(root, result, { dryRun, readme, writeMissing }) {
  const abs = (rel) => path.join(root, rel);
  if (fs.existsSync(abs(ENV_FILE))) {
    const { text, keys } = commentObsoleteEnv(fs.readFileSync(abs(ENV_FILE), 'utf8'));
    result.envKeys = keys;
    if (keys.length && !dryRun) fs.writeFileSync(abs(ENV_FILE), text);
  }
  const old = fs.existsSync(abs(README_FILE)) ? fs.readFileSync(abs(README_FILE), 'utf8') : null;
  if (old === null ? !writeMissing : !old.includes(COMPOSE_FILES.base)) return;
  (old === null ? result.written : result.replaced).push(README_FILE);
  if (dryRun) return;
  fs.mkdirSync(path.dirname(abs(README_FILE)), { recursive: true });
  fs.writeFileSync(abs(README_FILE), readme);
}

/**
 * Move the old compose setup (`.adw/compose*.yml`) to a Dev Container. Returns plain data (the
 * caller prints it): `{ status, files, summary, standard, carried, unknown, notes, taken, written,
 * replaced, ignored (lines added to .gitignore), deleted, envKeys, certs, certsFrom, docs }`. `status`:
 * - `none`: no `.adw/compose.yml`; docker never runs. With a devcontainer.json, the leftovers of a
 *   finished migration are retired (`envKeys`, `replaced`): the run after a `partial` one.
 * - `conflict`: `.devcontainer/devcontainer.json` exists next to it (a run that ended `partial`, or a
 *   hand-made one); nothing is written, `unknown` repeats what is left to do when docker can tell.
 *   Also when another file the migration would write exists (`taken`); nothing is written either.
 * - `migrated`: every element mapped; the new files are written, the leftovers retired, and
 *   `deleted` lists the old compose files and old project-owned launchers for the caller to delete
 *   once the outputs rendered (this function deletes nothing).
 * - `partial`: some element is unknown; the new files are written, every old file stays as it is
 *   (.adw/.env and the README included, the old launcher still reads them).
 * With `dryRun` nothing is written; `written`/`replaced`/`envKeys`/`certsFrom` say what would be.
 * `env` is the host environment (it selects the overlays and replaces docker via ADW_DOCKER).
 */
export function migrateCompose(root, { dryRun = false, run, env = process.env, features = loadFeaturesConfig() } = {}) {
  const result = {
    status: 'none', files: [], summary: '', standard: [], carried: [], unknown: [], notes: [],
    taken: [], written: [], replaced: [], ignored: [], deleted: [], envKeys: [], certs: null, certsFrom: null, docs: [],
  };
  const abs = (rel) => path.join(root, rel);
  const exists = (rel) => fs.existsSync(abs(rel));
  const project = () => readJson(abs(PROJECT_FILE), PROJECT_FILE, false) || {};
  if (!exists(COMPOSE_FILES.base)) {
    if (exists(DEVCONTAINER_FILE)) {
      retireComposeLeftovers(root, result, { dryRun, readme: currentReadme(root, project(), features), writeMissing: false });
    }
    return result;
  }

  const full = loadEnv(root, env);
  const proj = project();
  const backend = proj.ticketing?.backend || 'file';
  result.files = composeFilesFor(root, env).map((f) => path.relative(root, f).split(path.sep).join('/'));
  const plan = () => {
    const c = classify(readComposeConfig(root, env, { run }), { root, env: full });
    const t = translate(c, { root, features, backend });
    return { c, t, unknown: [...c.unknown, ...t.unknown], notes: [...c.notes, ...t.notes] };
  };
  // The old README is never a doc to update by hand: it is replaced once the migration is finished.
  const oldReadme = exists(README_FILE) ? fs.readFileSync(abs(README_FILE), 'utf8') : null;
  const listDocs = () => composeDocs(root).filter((f) => !(f === README_FILE && (oldReadme === null || oldReadme.includes(COMPOSE_FILES.base))));

  if (exists(DEVCONTAINER_FILE)) {
    result.status = 'conflict';
    try {
      result.unknown = plan().unknown;
    } catch (err) {
      result.notes.push(err.message);
    }
    result.docs = listDocs();
    return result;
  }

  const { c, t, unknown, notes } = plan();
  result.summary = [`${c.shape} shape`, `stack ${c.stack}`, ...(c.dind ? ['docker-in-docker'] : []), ...(c.certs ? ['certificates'] : [])].join(', ');
  result.standard = [...c.resolved];
  result.carried = carriedParts(c, root);
  result.unknown = unknown;
  result.notes = notes;
  result.status = unknown.length ? 'partial' : 'migrated';

  // Overlays the old init wrote but this machine did not stack: what they added is not in the
  // migrated setup, though a teammate may have used it.
  const inactive = (...rels) => rels.find((rel) => exists(rel) && !result.files.includes(rel));
  const dindFile = inactive(COMPOSE_FILES.dind, COMPOSE_FILES.dindCerts);
  if (dindFile && !c.dind) {
    const feature = `${features.registry}/docker-in-docker:${features.features['docker-in-docker']}`;
    notes.push(`${dindFile} was not active for you (AGENT_DIND is not 1), so the Dev Container has no docker-in-docker Feature; if your team used it, add "${feature}": {} to "features" in ${DEVCONTAINER_FILE} and remove the hardening from "runArgs" (--cap-drop=ALL, the --cap-add=… entries and --security-opt=no-new-privileges), which a Docker daemon cannot run with`);
  }
  const certsFile = inactive(COMPOSE_FILES.certs, COMPOSE_FILES.dindCerts);
  if (certsFile && !c.certs) {
    notes.push(`${certsFile} was not active for you (AGENT_CA_DIR unset), so the Dev Container trusts no extra certificates; if your team needs them, set AGENT_CA_DIR and see ${README_FILE} section 4`);
  }

  // What a planned file would overwrite stops everything: those files are the user's.
  result.taken = t.files.map((f) => f.path).filter(exists);
  if (result.taken.length) {
    result.status = 'conflict';
    return result;
  }

  const write = (rel, content) => {
    result.written.push(rel);
    if (dryRun) return;
    fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
    fs.writeFileSync(abs(rel), content);
  };
  for (const f of t.files) write(f.path, f.content);

  // Certificates: the Dockerfile copies .devcontainer/certs/, so the folder exists with a .gitkeep;
  // AGENT_CA_DIR is copied into it as the launcher will on every start.
  if (c.certs) {
    const certsDir = abs(CERTS_DIR);
    if (isUsableCaDir(full.AGENT_CA_DIR)) {
      result.certsFrom = full.AGENT_CA_DIR;
      if (!dryRun) result.certs = syncCerts(full.AGENT_CA_DIR, certsDir);
    } else if (full.AGENT_CA_DIR) {
      result.notes.push(`AGENT_CA_DIR=${full.AGENT_CA_DIR} is not an existing absolute directory; no certificates were copied to ${CERTS_DIR}/`);
    }
    if (!fs.existsSync(path.join(certsDir, '.gitkeep'))) write(`${CERTS_DIR}/.gitkeep`, '');
  }
  // As init does: certificates stay out of git even when switched on later, and so does the launcher's config hash.
  const gitignore = abs('.gitignore');
  const current = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8').split(/\r?\n/).map((l) => l.trim()) : [];
  result.ignored = DEVCONTAINER_IGNORES.filter((l) => !current.includes(l));
  if (!dryRun) for (const l of result.ignored) ensureLine(gitignore, l);

  if (result.status === 'migrated') {
    const readme = currentReadme(root, proj, features);
    retireComposeLeftovers(root, result, { dryRun, readme, writeMissing: true });
    if (oldReadme !== null && !oldReadme.includes(COMPOSE_FILES.base) && oldReadme !== readme) {
      result.notes.push(`${README_FILE} is yours (it no longer is the old template), so it stays; check that it describes the Dev Container`);
    }
    const launchers = [LAUNCHERS.sh, LAUNCHERS.ps1].filter((rel) => exists(rel) && isOldLauncher(fs.readFileSync(abs(rel), 'utf8')));
    result.deleted = [...Object.values(COMPOSE_FILES).filter(exists), ...launchers];
  }

  // Read after the README is replaced: the old one names the compose setup too.
  result.docs = listDocs();
  return result;
}

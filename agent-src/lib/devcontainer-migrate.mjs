// Migration of an old Docker Compose setup (`.adw/compose*.yml`, written by earlier `adw init`) to
// a Dev Container. `classify` reads what `docker compose … config --no-interpolate --format json`
// prints for the overlays the old launcher stacked and sorts every element into adw standard
// (dropped or translated), project-specific (carried over) or unknown (reported; the old files
// then stay). It works on the meaning of the config, not its text, and never reads a host value:
// `${VAR}` references stay references.

import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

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
      case 'env_file': result.envFiles.push(...value.map((e) => (typeof e === 'string' ? e : e.path))); break;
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

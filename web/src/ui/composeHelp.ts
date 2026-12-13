// Compose file help for the editor: completions that fit where the cursor is, and an explanation on hover.
import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { hoverTooltip, type EditorView } from '@codemirror/view';

type Keys = Record<string, string>;
const TOP: Keys = {
  services: 'The containers of this stack, one entry per service.',
  volumes: 'Named volumes: storage Docker manages, kept when containers are recreated.',
  networks: 'Networks the services join. Without this, all services share one default network.',
  name: 'Project name (defaults to the folder name).',
  secrets: 'Files or values handed to services as secrets.',
  configs: 'Config files handed to services.',
  include: 'Other compose files to merge in.',
};
const SERVICE: Keys = {
  image: 'The image to run, e.g. nginx:alpine or ghcr.io/owner/app:1.2.',
  build: 'Build the image from a Dockerfile instead of pulling it.',
  container_name: 'A fixed container name instead of <project>-<service>-1.',
  restart: 'When Docker starts it again: no, always, on-failure, unless-stopped.',
  ports: 'Publish ports on the host: "host:container", e.g. "8080:80" or "53:53/udp".',
  expose: 'Ports reachable by other containers only, not from the host.',
  volumes: 'Mount folders or named volumes: "./data:/data", "media:/media:ro".',
  environment: 'Environment variables. ${VAR} values come from the .env file.',
  env_file: 'Load environment variables from a file.',
  command: 'Override the image\'s default command.',
  entrypoint: 'Override the image\'s entrypoint.',
  depends_on: 'Start these services first (optionally wait until healthy).',
  networks: 'Networks this service joins.',
  network_mode: 'host (use the host\'s network directly), none, or service:<name>.',
  labels: 'Metadata. trinity.name, trinity.url, trinity.icon and trinity.group control the dashboard.',
  healthcheck: 'How Docker tests that the service works; Trinity uses it for updates with rollback.',
  user: 'Run as this user, e.g. "1000:1000".',
  working_dir: 'Working directory inside the container.',
  hostname: 'Host name inside the container.',
  devices: 'Pass host devices, e.g. /dev/dri for hardware video decoding.',
  privileged: 'Full access to the host. Avoid unless the app really needs it.',
  cap_add: 'Extra Linux capabilities, e.g. NET_ADMIN.',
  cap_drop: 'Remove Linux capabilities.',
  security_opt: 'Security options such as no-new-privileges:true.',
  mem_limit: 'Memory limit, e.g. 512m or 2g.',
  cpus: 'CPU limit in cores, e.g. 1.5.',
  deploy: 'Resource limits and reservations (and Swarm settings).',
  logging: 'Log driver and its options, e.g. max-size to cap log files.',
  extra_hosts: 'Extra /etc/hosts entries: "host.docker.internal:host-gateway".',
  dns: 'DNS servers for this container.',
  tmpfs: 'Mount an in-memory folder.',
  shm_size: 'Size of /dev/shm, e.g. 1gb for databases and browsers.',
  stop_grace_period: 'How long to wait for a clean stop before killing, e.g. 30s.',
  sysctls: 'Kernel parameters for this container.',
  ulimits: 'Limits such as nofile (open files).',
  init: 'Run a tiny init process that reaps zombies and forwards signals.',
  tty: 'Give the container a terminal.',
  stdin_open: 'Keep stdin open (like docker run -i).',
  pull_policy: 'When to pull: always, missing, never, build.',
  profiles: 'Only start this service when one of these profiles is active.',
  ipc: 'IPC namespace, e.g. host.',
  pid: 'PID namespace, e.g. host to see host processes.',
  runtime: 'Container runtime, e.g. nvidia.',
  platform: 'Image platform, e.g. linux/arm64.',
  read_only: 'Mount the container\'s root filesystem read-only.',
};
const SUB: Record<string, Keys> = {
  deploy: { resources: 'CPU and memory limits and reservations.', replicas: 'How many containers to run (Swarm).', restart_policy: 'Restart policy (Swarm).' },
  resources: { limits: 'Upper bounds: cpus, memory.', reservations: 'Guaranteed resources, and GPUs (devices).' },
  limits: { cpus: 'CPU limit in cores, e.g. "1.5".', memory: 'Memory limit, e.g. 512M or 2G.', pids: 'Maximum number of processes.' },
  reservations: { cpus: 'Reserved CPU cores.', memory: 'Reserved memory.', devices: 'Devices such as GPUs: driver: nvidia, count: all, capabilities: [gpu].' },
  healthcheck: { test: 'The check, e.g. ["CMD", "curl", "-f", "http://localhost"].', interval: 'Time between checks, e.g. 30s.', timeout: 'How long one check may take.', retries: 'Failures in a row before "unhealthy".', start_period: 'Grace time after start.', disable: 'Turn the image\'s health check off.' },
  logging: { driver: 'Log driver, e.g. json-file or local.', options: 'Driver options, e.g. max-size: "10m", max-file: "3".' },
  build: { context: 'Folder sent to the build.', dockerfile: 'Dockerfile name.', args: 'Build arguments.', target: 'Build stage to stop at.' },
  networkDef: { external: 'The network already exists (created elsewhere).', driver: 'bridge, macvlan, ipvlan or overlay.', name: 'The real network name.', ipam: 'Subnet and gateway settings.', internal: 'No access to the outside.' },
  volumeDef: { external: 'The volume already exists.', driver: 'Volume driver.', name: 'The real volume name.', driver_opts: 'Driver options, e.g. for NFS or CIFS mounts.' },
};
const VALUES: Record<string, string[]> = {
  restart: ['unless-stopped', 'always', 'on-failure', 'no'],
  network_mode: ['host', 'bridge', 'none'],
  pull_policy: ['always', 'missing', 'never', 'build'],
  condition: ['service_started', 'service_healthy', 'service_completed_successfully'],
  driver: ['bridge', 'macvlan', 'ipvlan', 'overlay', 'json-file', 'local'],
};

const indentOf = (l: string) => l.length - l.trimStart().length;

/** Keys of the enclosing blocks of line `n` (1-based), outermost first. */
export function pathAt(lines: string[], n: number, indent: number) {
  const path: string[] = [];
  let want = indent;
  for (let i = n - 2; i >= 0 && want > 0; i--) {
    const l = lines[i];
    if (!l.trim() || l.trimStart().startsWith('#')) continue;
    const ind = indentOf(l);
    if (ind < want) {
      const k = /^\s*-?\s*([\w.-]+)\s*:/.exec(l)?.[1];
      if (k) path.unshift(k);
      want = ind;
    }
  }
  return path;
}

/** Which list of keys applies at this place in the file. */
export function keysFor(path: string[]): Keys {
  if (!path.length) return TOP;
  if (path[0] === 'services') {
    if (path.length === 2) return SERVICE;
    const last = path[path.length - 1];
    if (SUB[last]) return SUB[last];
    return {};
  }
  if (path[0] === 'networks' && path.length === 2) return SUB.networkDef;
  if (path[0] === 'volumes' && path.length === 2) return SUB.volumeDef;
  return {};
}

export function composeCompletions(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = line.text.slice(0, ctx.pos - line.from);
  const lines = ctx.state.doc.toString().split('\n');
  // a value after "key: "
  const val = /^\s*-?\s*([\w.-]+):\s+(\S*)$/.exec(before);
  if (val && VALUES[val[1]]) {
    return { from: ctx.pos - val[2].length, options: VALUES[val[1]].map((v) => ({ label: v, type: 'enum' })), validFor: /^[\w-]*$/ };
  }
  // a key at the start of a line
  const key = /^(\s*)(-\s*)?([\w.-]*)$/.exec(before);
  if (!key || (!ctx.explicit && !key[3])) return null;
  const keys = keysFor(pathAt(lines, line.number, key[1].length));
  const entries = Object.entries(keys);
  if (!entries.length) return null;
  return {
    from: ctx.pos - key[3].length,
    options: entries.map(([k, info]) => ({ label: k, type: 'property', info, apply: `${k}: ` })),
    validFor: /^[\w.-]*$/,
  };
}

/** Explains the key under the pointer. */
export const composeHover = hoverTooltip((view: EditorView, pos: number) => {
  const line = view.state.doc.lineAt(pos);
  const m = /^(\s*)(-\s*)?([\w.-]+)\s*:/.exec(line.text);
  if (!m) return null;
  const start = line.from + m[1].length + (m[2]?.length ?? 0), end = start + m[3].length;
  if (pos < start || pos > end) return null;
  const info = keysFor(pathAt(view.state.doc.toString().split('\n'), line.number, m[1].length))[m[3]];
  if (!info) return null;
  return {
    pos: start, end, above: true,
    create: () => { const dom = document.createElement('div'); dom.className = 'cm-help'; dom.innerHTML = `<b>${m[3]}</b>`; dom.append(document.createTextNode(` ${info}`)); return { dom }; },
  };
});

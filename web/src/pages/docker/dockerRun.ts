// Turns a `docker run …` command into a compose service, so commands from READMEs become stacks.

/** Splits a shell command line: quotes, escapes and `\` line continuations. */
export function shellSplit(cmd: string): string[] {
  const out: string[] = [];
  let cur = '', q: '"' | "'" | null = null, has = false;
  const s = cmd.replace(/\\\r?\n/g, ' ');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === q) q = null;
      else if (ch === '\\' && q === '"' && i + 1 < s.length && '"\\$`'.includes(s[i + 1])) cur += s[++i];
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (ch === '\\' && i + 1 < s.length) { cur += s[++i]; has = true; continue; }
    if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ''; has = false; continue; }
    cur += ch; has = true;
  }
  if (cur || has) out.push(cur);
  return out;
}

type Svc = Record<string, unknown>;
// flags that take a value, and where it goes in compose
const LIST: Record<string, string> = {
  '-p': 'ports', '--publish': 'ports', '-v': 'volumes', '--volume': 'volumes', '--device': 'devices', '--cap-add': 'cap_add', '--cap-drop': 'cap_drop',
  '--dns': 'dns', '--add-host': 'extra_hosts', '--tmpfs': 'tmpfs', '--security-opt': 'security_opt', '--env-file': 'env_file', '--group-add': 'group_add', '--expose': 'expose',
};
const SCALAR: Record<string, string> = {
  '--name': 'container_name', '--restart': 'restart', '-h': 'hostname', '--hostname': 'hostname', '-u': 'user', '--user': 'user', '-w': 'working_dir', '--workdir': 'working_dir',
  '-m': 'mem_limit', '--memory': 'mem_limit', '--cpus': 'cpus', '--shm-size': 'shm_size', '--ipc': 'ipc', '--pid': 'pid', '--platform': 'platform', '--stop-signal': 'stop_signal',
  '--log-driver': 'logging.driver', '--health-cmd': 'healthcheck.test', '--health-interval': 'healthcheck.interval', '--health-timeout': 'healthcheck.timeout', '--health-retries': 'healthcheck.retries',
  '--mac-address': 'mac_address', '--entrypoint': 'entrypoint', '--pull': 'pull_policy', '--runtime': 'runtime',
};
const BOOL: Record<string, string> = { '--privileged': 'privileged', '--init': 'init', '--read-only': 'read_only', '-t': 'tty', '--tty': 'tty', '-i': 'stdin_open', '--interactive': 'stdin_open' };
const IGNORE = new Set(['-d', '--detach', '--rm']);

export interface Converted { name: string; service: Svc; networks: string[]; volumes: string[]; warnings: string[] }

export function parseDockerRun(cmd: string): Converted {
  let args = shellSplit(cmd.trim());
  const at = args.findIndex((a, i) => a === 'run' && /(^|\/)docker$|podman$/.test(args[i - 1] ?? ''));
  if (at >= 0) args = args.slice(at + 1);
  else if (args[0] === 'run') args = args.slice(1);
  else if (/docker$/.test(args[0] ?? '')) throw new Error('Paste a "docker run" command');
  const svc: Svc = {};
  const warnings: string[] = [];
  const networks: string[] = [];
  const add = (k: string, v: string) => { (svc[k] ??= []) as string[]; (svc[k] as string[]).push(v); };
  const setPath = (path: string, v: unknown) => {
    const [a, b] = path.split('.');
    if (!b) { svc[a] = v; return; }
    svc[a] = { ...(svc[a] as object | undefined), [b]: v };
  };
  let i = 0;
  for (; i < args.length; i++) {
    let a = args[i];
    if (!a.startsWith('-') || a === '-') break;
    let val: string | undefined;
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq > 0) { val = a.slice(eq + 1); a = a.slice(0, eq); }
    // short flags glued together: -it, -dit
    if (/^-[a-zA-Z]{2,}$/.test(a) && [...a.slice(1)].every((c) => BOOL[`-${c}`] || IGNORE.has(`-${c}`))) {
      for (const c of a.slice(1)) if (BOOL[`-${c}`]) svc[BOOL[`-${c}`]] = true;
      continue;
    }
    const next = () => val ?? args[++i] ?? '';
    if (IGNORE.has(a)) continue;
    if (BOOL[a]) { svc[BOOL[a]] = true; continue; }
    if (a === '-e' || a === '--env') { const v = next(); add('environment', v.includes('=') ? v : `${v}=\${${v}}`); continue; }
    if (a === '-l' || a === '--label') { add('labels', next()); continue; }
    if (a === '--network' || a === '--net') {
      const n = next();
      if (['host', 'none'].includes(n) || n.startsWith('container:')) svc.network_mode = n; else if (n !== 'bridge') networks.push(n);
      continue;
    }
    if (a === '--mount') {
      const o = Object.fromEntries(next().split(',').map((p) => { const [k, ...r] = p.split('='); return [k, r.join('=') || 'true']; }));
      const src = o.source ?? o.src, dst = o.target ?? o.destination ?? o.dst;
      if (o.type === 'tmpfs') add('tmpfs', dst); else if (dst) add('volumes', `${src ? `${src}:` : ''}${dst}${o.readonly === 'true' || o.ro === 'true' ? ':ro' : ''}`);
      continue;
    }
    if (a === '--gpus') { const g = next(); svc.deploy = { resources: { reservations: { devices: [{ driver: 'nvidia', count: g === 'all' ? 'all' : Number(g.replace(/\D/g, '')) || 1, capabilities: ['gpu'] }] } } }; continue; }
    if (a === '--ulimit') { const [k, v] = next().split('='); const [soft, hard] = (v ?? '').split(':'); svc.ulimits = { ...(svc.ulimits as object | undefined), [k]: hard ? { soft: Number(soft), hard: Number(hard) } : Number(soft) }; continue; }
    if (a === '--sysctl') { const [k, ...v] = next().split('='); svc.sysctls = { ...(svc.sysctls as object | undefined), [k]: v.join('=') }; continue; }
    if (a === '--log-opt') { const [k, ...v] = next().split('='); const l = (svc.logging as { options?: object } | undefined) ?? {}; svc.logging = { ...l, options: { ...l.options, [k]: v.join('=') } }; continue; }
    if (LIST[a]) { add(LIST[a], next()); continue; }
    if (SCALAR[a]) {
      const v = next();
      if (a === '--health-cmd') setPath('healthcheck.test', ['CMD-SHELL', v]);
      else if (a === '--health-retries') setPath('healthcheck.retries', Number(v));
      else setPath(SCALAR[a], v);
      continue;
    }
    warnings.push(`${a} is not converted; add it by hand if you need it.`);
    if (val === undefined && args[i + 1] && !args[i + 1].startsWith('-')) i++;
  }
  const image = args[i];
  if (!image) throw new Error('No image found in the command');
  const command = args.slice(i + 1);
  const service: Svc = { image, ...svc };
  if (command.length) service.command = command;
  if (!service.restart) service.restart = 'unless-stopped';
  const name = String(svc.container_name ?? image.split('/').pop()!.split(/[:@]/)[0]).toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  if (networks.length) service.networks = networks;
  const volumes = ((service.volumes as string[] | undefined) ?? []).map((v) => v.split(':')[0]).filter((s) => s && !/^[./~$]/.test(s) && !s.startsWith('/'));
  return { name, service, networks, volumes: [...new Set(volumes)], warnings };
}

const q = (v: unknown) => {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  return /^[\w./@-][\w./@+-]*$/.test(s) && !/^(true|false|yes|no|on|off|null|~|\d+(\.\d+)?)$/i.test(s) && !s.includes(': ') ? s : JSON.stringify(s);
};
function yaml(v: unknown, ind: number): string {
  const pad = ' '.repeat(ind);
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? `${pad}- ${yaml(x, ind + 2).trimStart()}` : `${pad}- ${q(x)}`)).join('\n');
  if (v && typeof v === 'object') {
    return Object.entries(v as object).map(([k, x]) => (x && typeof x === 'object' && (!Array.isArray(x) || x.length) ? `${pad}${k}:\n${yaml(x, ind + 2)}` : `${pad}${k}: ${q(x)}`)).join('\n');
  }
  return `${pad}${q(v)}`;
}

export function toCompose(c: Converted) {
  let out = `services:\n  ${c.name}:\n${yaml(c.service, 4)}\n`;
  if (c.networks.length) out += `\nnetworks:\n${c.networks.map((n) => `  ${n}:\n    external: true`).join('\n')}\n`;
  if (c.volumes.length) out += `\nvolumes:\n${c.volumes.map((v) => `  ${v}:`).join('\n')}\n`;
  return out;
}

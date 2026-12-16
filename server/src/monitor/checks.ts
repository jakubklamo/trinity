// One check per monitor type. Status: 1 up, 0 down, 3 warning (e.g. certificate expires soon).
import { connect as netConnect } from 'node:net';
import { connect as tlsConnect, type PeerCertificate } from 'node:tls';
import { Resolver } from 'node:dns/promises';
import { spawn } from 'node:child_process';
import { http } from '../http.ts';
import { docker } from '../docker/client.ts';
import { getHost } from '../hosts/proxy.ts';
import { hostCpu, memory, disk } from '../system/routes.ts';
import { config } from '../config.ts';

export type MonitorType = 'http' | 'tcp' | 'ping' | 'dns' | 'cert' | 'docker' | 'server' | 'push';
export interface MonitorRow {
  id: number; name: string; type: MonitorType; target: string; config: string; interval: number; retries: number;
  enabled: number; group_name: string | null; push_token: string | null; position: number; created_at: number;
}
export interface Config {
  method?: string; expect?: string; keyword?: string; invert?: boolean; timeout?: number; verifyTls?: boolean; headers?: string;
  dnsType?: string; dnsServer?: string; dnsExpect?: string; certDays?: number;
}
export interface Result { status: 0 | 1 | 3; ping?: number; message?: string }

const timed = async (fn: () => Promise<Omit<Result, 'ping'> & { ping?: number }>): Promise<Result> => {
  const t = performance.now();
  try {
    const r = await fn();
    return { ...r, ping: r.ping ?? Math.round(performance.now() - t) };
  } catch (e) {
    return { status: 0, message: (e as Error).message.slice(0, 300) };
  }
};

function statusOk(code: number, expect = '200-399') {
  return expect.split(',').map((x) => x.trim()).filter(Boolean).some((part) => {
    const [a, b] = part.split('-').map(Number);
    return b ? code >= a && code <= b : code === a;
  });
}

const splitHostPort = (t: string, def: number) => {
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(t.replace(/^\w+:\/\//, '').replace(/\/.*$/, ''));
  return { host: m?.[1] ?? t, port: Number(m?.[2]) || def };
};

export async function runCheck(type: MonitorType, target: string, c: Config): Promise<Result> {
  const timeout = Math.min(Math.max(c.timeout ?? 10, 1), 60) * 1000;
  switch (type) {
    case 'http': return timed(async () => {
      const headers: Record<string, string> = {};
      for (const l of (c.headers ?? '').split('\n')) { const [k, ...v] = l.split(':'); if (k?.trim() && v.length) headers[k.trim()] = v.join(':').trim(); }
      const r = await http(target, { method: c.method || 'GET', timeout, insecure: !c.verifyTls, headers });
      if (!statusOk(r.status, c.expect)) return { status: 0, message: `HTTP ${r.status}` };
      if (c.keyword) {
        const has = r.text.includes(c.keyword);
        if (has === !!c.invert) return { status: 0, message: c.invert ? `Found “${c.keyword}”` : `“${c.keyword}” not found` };
      }
      return { status: 1, message: `HTTP ${r.status}` };
    });
    case 'tcp': return timed(() => new Promise((resolve, reject) => {
      const { host, port } = splitHostPort(target, 80);
      const s = netConnect({ host, port, timeout }, () => { s.destroy(); resolve({ status: 1, message: `Port ${port} open` }); });
      s.on('timeout', () => { s.destroy(); reject(new Error('Timed out')); });
      s.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ECONNREFUSED' ? `Port ${port} closed` : e.message)));
    }));
    case 'ping': return new Promise((resolve) => {
      const win = process.platform === 'win32';
      const args = win ? ['-n', '1', '-w', String(timeout), target] : ['-c', '1', '-W', String(Math.ceil(timeout / 1000)), target];
      let out = '';
      const p = spawn('ping', args);
      p.stdout.on('data', (d: Buffer) => { out += d.toString(); });
      p.stderr.on('data', (d: Buffer) => { out += d.toString(); });
      p.on('error', (e) => resolve({ status: 0, message: e.message }));
      p.on('close', (code) => {
        const ms = /time[=<]\s*([\d.]+)\s*ms/i.exec(out)?.[1];
        resolve(code === 0 ? { status: 1, ping: ms ? Math.round(Number(ms)) : undefined, message: 'Reply received' } : { status: 0, message: out.trim().split('\n').pop()?.slice(0, 200) || 'No reply' });
      });
    });
    case 'dns': return timed(async () => {
      const r = new Resolver({ timeout, tries: 1 });
      if (c.dnsServer) r.setServers([c.dnsServer]);
      const type = (c.dnsType || 'A').toUpperCase();
      const ans = await r.resolve(target, type as 'A');
      const flat = (ans as unknown[]).map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
      if (c.dnsExpect && !flat.some((x) => x.includes(c.dnsExpect!))) return { status: 0, message: `Got ${flat.join(', ')}` };
      return { status: 1, message: flat.slice(0, 3).join(', ') };
    });
    case 'cert': return timed(() => new Promise((resolve, reject) => {
      const { host, port } = splitHostPort(target, 443);
      const s = tlsConnect({ host, port, servername: /^[\d.]+$/.test(host) ? undefined : host, rejectUnauthorized: false, timeout }, () => {
        const cert = s.getPeerCertificate() as PeerCertificate;
        const authorized = s.authorized;
        s.destroy();
        if (!cert?.valid_to) return reject(new Error('No certificate'));
        const days = Math.floor((Date.parse(cert.valid_to) - Date.now()) / 86_400_000);
        const warn = c.certDays ?? 14;
        const who = (cert.issuer as unknown as Record<string, string>)?.O ?? (cert.issuer as unknown as Record<string, string>)?.CN ?? '';
        if (days < 0) resolve({ status: 0, message: `Expired ${-days} days ago` });
        else if (days < warn) resolve({ status: 3, message: `Expires in ${days} days (${who})` });
        else resolve({ status: 1, message: `${days} days left · ${who}${authorized ? '' : ' · not trusted'}` });
      });
      s.on('timeout', () => { s.destroy(); reject(new Error('Timed out')); });
      s.on('error', reject);
    }));
    case 'docker': return timed(async () => {
      const list = await docker.listContainers({ all: true, filters: { name: [target] } });
      const ct = list.find((x) => x.Names.some((n) => n.replace(/^\//, '') === target));
      if (!ct) return { status: 0, message: 'Container not found' };
      if (ct.State !== 'running') return { status: 0, message: ct.Status };
      if (/unhealthy/.test(ct.Status)) return { status: 0, message: 'Unhealthy' };
      return { status: 1, message: ct.Status };
    });
    // a Trinity server: this one ("local") or an agent by its id; down when unreachable, warning when nearly full
    case 'server': return timed(async () => {
      let sys: { cpu: number; memory: { used: number; total: number } | null; disks: ({ used: number; total: number } | null)[] };
      let dockerOk: boolean;
      if (target === 'local') {
        sys = { cpu: hostCpu(), memory: await memory(), disks: [await disk(config.stacksDir)] };
        dockerOk = await docker.ping().then(() => true, () => false);
      } else {
        const h = getHost(Number(target));
        if (!h) return { status: 0, message: 'This server was removed from Settings → Servers' };
        const headers = { authorization: `Bearer ${h.token}`, 'x-trinity': '1', 'x-trinity-user': 'monitor', 'x-trinity-role': 'viewer', 'x-trinity-env': '0', 'x-trinity-elevated': '0' };
        const get = (path: string) => http(`${h.url.replace(/\/$/, '')}${path}`, { headers, timeout, insecure: true });
        const r = await get('/api/system');
        if (r.status !== 200) return { status: 0, message: r.status === 401 ? 'The agent refused the token' : `HTTP ${r.status}` };
        sys = r.json();
        dockerOk = (await get('/api/docker/info').catch(() => null))?.status === 200;
      }
      const pct = (x?: { used: number; total: number } | null) => (x?.total ? Math.round((x.used / x.total) * 100) : null);
      const mem = pct(sys.memory);
      const dsk = pct(sys.disks.find(Boolean));
      const text = [`CPU ${Math.round(sys.cpu)}%`, mem != null && `RAM ${mem}%`, dsk != null && `disk ${dsk}%`].filter(Boolean).join(' · ');
      if (!dockerOk) return { status: 3, message: `Docker is not answering · ${text}` };
      if ((dsk ?? 0) >= 90 || (mem ?? 0) >= 95) return { status: 3, message: `Nearly full · ${text}` };
      return { status: 1, message: text };
    });
    case 'push': return { status: 0, message: 'No heartbeat received' };
  }
}

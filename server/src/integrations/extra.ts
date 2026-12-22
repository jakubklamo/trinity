// Integrations that only need a few numbers and a list: each is one entry in the table at the end.
import WebSocket from 'ws';
import { http, jsonBody } from '../http.ts';
import type { Adapter, Integration } from './adapters.ts';
import { base, fmtBytes, need, pct, sessions, type Stats } from './more.ts';

type Items = NonNullable<Stats['items']>;
type State = Items[number]['state'];
type Opts = Parameters<typeof http>[1];
const num = (n: unknown) => Number(n ?? 0).toLocaleString('en');
const stat = (label: string, value: unknown, hint?: string) => ({ label, value: typeof value === 'number' ? num(value) : String(value ?? '-'), hint });
const mbit = (bits: number) => `${(bits / 1e6).toFixed(bits < 1e8 ? 1 : 0)} Mbit/s`;
const ago = (t?: string | number) => {
  const s = (Date.now() - new Date(t ?? 0).getTime()) / 1000;
  return !t || !(s < 5e8) ? 'never' : s < 90 ? 'now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129_600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} days ago`;
};
const bearer = (i: Integration) => ({ Authorization: `Bearer ${i.config.apiKey}` });
const basic = (i: Integration) => (i.config.username ? { Authorization: `Basic ${Buffer.from(`${i.config.username}:${i.config.password ?? ''}`).toString('base64')}` } : undefined);
const get = async <T>(i: Integration, what: string, path: string, headers: Record<string, string> = {}, o: Opts = {}) =>
  need(await http(base(i.url) + path, { ...o, headers: { accept: 'application/json', ...headers } }), what).json<T>();

/**
 * Calls with a token from a sign-in; signs in again once when the service no longer accepts it.
 * Refused credentials are not tried again for five minutes: services block an address that keeps failing.
 */
async function signedIn<T>(i: Integration, login: () => Promise<string | undefined>, call: (token: string) => Promise<T>): Promise<T> {
  const old = sessions.get(i.id);
  if (old?.startsWith('!')) { if (Date.now() < Number(old.slice(1))) throw new Error('Sign-in was refused, the next try is in a few minutes (check the credentials)'); }
  else if (old) try { return await call(old); } catch { sessions.delete(i.id); }
  let token: string | undefined;
  try {
    token = await login();
    if (!token) throw new Error('Sign-in failed: not authorised (check the credentials)');
  } catch (e) {
    if (/not authorised|^Synology: /.test((e as Error).message)) sessions.set(i.id, `!${Date.now() + 300_000}`);
    throw e;
  }
  sessions.set(i.id, token);
  return call(token);
}

const key = (help: string, required = true): Adapter['fields'] => [{ key: 'apiKey', label: 'API key', type: 'password', required, help }];
const login = (user = 'Username', help?: string): Adapter['fields'] => [{ key: 'username', label: user, required: true, help }, { key: 'password', label: 'Password', type: 'password', required: true }];

/** TrueNAS 25.04 and newer speak JSON-RPC over a WebSocket, older ones REST. */
async function truenasCalls(i: Integration, methods: string[]): Promise<unknown[]> {
  // TrueNAS revokes an API key for good once it was sent over plain http
  if (!i.url.startsWith('https:')) throw new Error('TrueNAS: use the https:// address, it cancels API keys sent over http');
  const viaRpc = await new Promise<unknown[] | null>((resolve, reject) => {
    const ws = new WebSocket(`${base(i.url).replace(/^http/, 'ws')}/api/current`, { rejectUnauthorized: false, handshakeTimeout: 6000 });
    const out: unknown[] = [];
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('TrueNAS: timed out')); }, 8000);
    const done = (f: () => void) => { clearTimeout(timer); ws.close(); f(); };
    const send = (id: number) => ws.send(JSON.stringify({ jsonrpc: '2.0', id, ...(id === 0 ? { method: 'auth.login_with_api_key', params: [i.config.apiKey] } : { method: methods[id - 1], params: [] }) }));
    ws.on('open', () => send(0));
    ws.on('unexpected-response', () => done(() => resolve(null)));
    ws.on('error', (e) => done(() => reject(new Error(`TrueNAS: ${e.message}`))));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message?: string; data?: { reason?: string } } };
      if (m.id === undefined) return;
      if (m.error || (m.id === 0 && m.result !== true)) return done(() => reject(new Error(`TrueNAS: ${m.error?.data?.reason ?? m.error?.message ?? 'not authorised (check the API key)'}`)));
      if (m.id > 0) out.push(m.result);
      if (m.id === methods.length) done(() => resolve(out)); else send(m.id + 1);
    });
  });
  return viaRpc ?? Promise.all(methods.map((m) => get(i, 'TrueNAS', `/api/v2.0/${m.replace(/\.query$/, '').replace('.', '/')}`, bearer(i))));
}

async function truenas(i: Integration): Promise<Stats> {
  const [info, pools, alerts] = await truenasCalls(i, ['system.info', 'pool.query', 'alert.list']) as [
    { version: string; uptime_seconds: number; loadavg: number[] }, { name: string; status: string; healthy: boolean; size?: number; allocated?: number }[], { dismissed: boolean; level: string; formatted?: string }[]];
  const open = alerts.filter((a) => !a.dismissed && a.level !== 'INFO');
  return {
    stats: [stat('Pools', `${pools.filter((p) => p.healthy).length}/${pools.length}`), stat('Alerts', open.length), stat('Load', info.loadavg?.[0]?.toFixed(2)), stat('Up', `${Math.floor(info.uptime_seconds / 86_400)} d`)],
    items: [
      ...pools.map((p) => ({ title: p.name, subtitle: p.status.toLowerCase(), state: (p.healthy ? 'ok' : 'error') as State, ...(p.size ? { progress: (p.allocated ?? 0) / p.size, right: `${fmtBytes(p.allocated ?? 0)} / ${fmtBytes(p.size)}` } : {}) })),
      ...open.slice(0, 4).map((a) => ({ title: (a.formatted ?? a.level).replace(/<[^>]+>/g, ' ').slice(0, 140), state: (/^(ERROR|CRITICAL|ALERT|EMERGENCY)$/.test(a.level) ? 'error' : 'warn') as State })),
    ],
  };
}

async function synology(i: Integration): Promise<Stats> {
  const u = `${base(i.url)}/webapi`;
  const form = async (path: string, p: Record<string, string>) => {
    const r = need(await http(`${u}/${path}`, { method: 'POST', body: new URLSearchParams(p).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }), 'Synology')
      .json<{ success: boolean; data?: unknown; error?: { code: number } }>();
    if (!r.success) throw new Error(r.error?.code === 105 ? 'Synology: the account must be an administrator' : r.error?.code === 403 ? 'Synology: use an account without 2-factor sign-in' : `Synology: error ${r.error?.code}`);
    return r.data;
  };
  return signedIn(i, async () => {
    const info = await form('query.cgi', { api: 'SYNO.API.Info', version: '1', method: 'query', query: 'SYNO.API.Auth' }) as Record<string, { path: string }>;
    return (await form(info['SYNO.API.Auth']?.path ?? 'entry.cgi', { api: 'SYNO.API.Auth', version: '6', method: 'login', account: i.config.username, passwd: i.config.password, format: 'sid' }) as { sid: string }).sid;
  }, async (sid) => {
    const [use, store] = await Promise.all([
      form('entry.cgi', { api: 'SYNO.Core.System.Utilization', version: '1', method: 'get', _sid: sid }),
      form('entry.cgi', { api: 'SYNO.Storage.CGI.Storage', version: '1', method: 'load_info', _sid: sid }),
    ]) as [{ cpu: { user_load: number; system_load: number; other_load: number }; memory: { real_usage: number } },
      { volumes?: { id: string; status: string; size: { total: string; used: string } }[]; disks?: { name: string; status: string; temp?: number }[] }];
    const disks = store.disks ?? [], bad = disks.filter((d) => d.status !== 'normal');
    return {
      stats: [stat('CPU', `${use.cpu.user_load + use.cpu.system_load + use.cpu.other_load}%`), stat('Memory', `${use.memory.real_usage}%`), stat('Disks', `${disks.length - bad.length}/${disks.length}`), stat('Hottest', disks.length ? `${Math.max(...disks.map((d) => d.temp ?? 0))} °C` : '-')],
      items: [
        ...(store.volumes ?? []).map((v) => ({ title: v.id.replace('_', ' '), subtitle: v.status, state: (v.status === 'normal' ? 'ok' : 'warn') as State, progress: Number(v.size.used) / Number(v.size.total), right: `${fmtBytes(Number(v.size.used))} / ${fmtBytes(Number(v.size.total))}` })),
        ...bad.map((d) => ({ title: d.name, subtitle: d.status, state: 'error' as State })),
      ],
    };
  });
}

async function unifi(i: Integration): Promise<Stats> {
  const h = { 'X-API-KEY': i.config.apiKey };
  // consoles serve the API under /proxy/network, a self-hosted controller at the root
  const at = (p: string) => http(`${base(i.url)}${p}/integration/v1/sites?limit=50`, { headers: h });
  let root = '/proxy/network', r = await at(root);
  if (r.status === 404) r = await at(root = '');
  const sites = need(r, 'UniFi').json<{ data: { id: string; name: string }[] }>().data;
  const per = await Promise.all(sites.slice(0, 5).map(async (s) => ({
    devices: (await get<{ data: { name: string; model: string; state: string; ipAddress?: string }[] }>(i, 'UniFi', `${root}/integration/v1/sites/${s.id}/devices?limit=100`, h)).data,
    clients: (await get<{ totalCount: number }>(i, 'UniFi', `${root}/integration/v1/sites/${s.id}/clients?limit=1`, h)).totalCount,
  })));
  const dev = per.flatMap((p) => p.devices);
  return {
    stats: [stat('Clients', per.reduce((n, p) => n + p.clients, 0)), stat('Devices', `${dev.filter((d) => d.state === 'ONLINE').length}/${dev.length}`)],
    items: dev.sort((a, b) => Number(a.state === 'ONLINE') - Number(b.state === 'ONLINE')).slice(0, 8).map((d) => ({ title: d.name, subtitle: d.model, right: d.ipAddress, state: d.state === 'ONLINE' ? 'ok' : 'error' })),
  };
}

async function opnsense(i: Integration): Promise<Stats> {
  const h = basic(i);
  const [act, gw] = await Promise.all([
    get<{ headers: string[] }>(i, 'OPNsense', '/api/diagnostics/activity/getActivity', h),
    get<{ items: { name: string; address: string; status_translated: string; loss: string; delay: string; status: string }[] }>(i, 'OPNsense', '/api/routes/gateway/status', h),
  ]);
  const idle = act.headers.map((l) => / ([0-9.]+)% idle/.exec(l)?.[1]).find(Boolean);
  const up = (g: { status: string }) => g.status === 'none';
  return {
    stats: [stat('CPU', idle ? pct(1 - Number(idle) / 100) : '-'), stat('Memory in use', act.headers.map((l) => /Mem: (\S+) Active/.exec(l)?.[1]).find(Boolean)), stat('Gateways', `${gw.items.filter(up).length}/${gw.items.length}`)],
    items: gw.items.slice(0, 6).map((g) => ({ title: g.name, subtitle: g.address, right: g.delay === '~' ? g.status_translated : `${g.delay} · ${g.loss}`, state: up(g) ? 'ok' : 'error' })),
  };
}

async function pfsense(i: Integration): Promise<Stats> {
  const h = { 'X-API-Key': i.config.apiKey };
  const [sys, gw] = await Promise.all([
    get<{ data: { cpu_usage: number; mem_usage: number; disk_usage: number; temp_c?: number; uptime: string } }>(i, 'pfSense', '/api/v2/status/system', h),
    get<{ data: { name: string; monitorip: string; delay: number; loss: number; status: string }[] }>(i, 'pfSense', '/api/v2/status/gateways', h),
  ]);
  return {
    stats: [stat('CPU', `${Math.round(sys.data.cpu_usage)}%`), stat('Memory', `${Math.round(sys.data.mem_usage)}%`), stat('Disk', `${Math.round(sys.data.disk_usage)}%`), ...(sys.data.temp_c ? [stat('Temperature', `${sys.data.temp_c} °C`)] : [])],
    items: gw.data.slice(0, 6).map((g) => ({ title: g.name, subtitle: g.monitorip, right: `${g.delay} ms · ${g.loss}%`, state: g.status === 'online' ? 'ok' : 'error' })),
  };
}

async function crowdsec(i: Integration): Promise<Stats> {
  return signedIn(i, async () => need(await http(`${base(i.url)}/v1/watchers/login`, { method: 'POST', ...jsonBody({ machine_id: i.config.username, password: i.config.password, scenarios: [] }) }), 'CrowdSec').json<{ token: string }>().token,
    async (t) => {
      type Alert = { scenario: string; created_at: string; source?: { ip?: string; value?: string; cn?: string } };
      const h = { Authorization: `Bearer ${t}` };
      // CrowdSec answers "null" instead of an empty list
      const day = await get<Alert[] | null>(i, 'CrowdSec', '/v1/alerts?limit=500&since=24h&include_capi=false', h) ?? [];
      const bans = await get<Alert[] | null>(i, 'CrowdSec', '/v1/alerts?decision_type=ban&include_capi=false&has_active_decision=1', h) ?? [];
      return { stats: [stat('Alerts today', day.length), stat('Active bans', bans.length)], items: day.slice(0, 6).map((a) => ({ title: a.source?.ip ?? a.source?.value ?? 'unknown', subtitle: a.scenario.replace(/^crowdsecurity\//, ''), right: [a.source?.cn, ago(a.created_at)].filter(Boolean).join(' · '), state: 'warn' })) };
    });
}

async function mailcow(i: Integration): Promise<Stats> {
  const h = { 'X-API-Key': i.config.apiKey };
  type Box = { username: string; quota: string | number; quota_used: string | number; active: number; percent_in_use: string | number };
  const [boxes, domains, queue] = await Promise.all([
    get<Box[]>(i, 'mailcow', '/api/v1/get/mailbox/all', h), get<unknown[]>(i, 'mailcow', '/api/v1/get/domain/all', h), get<unknown[]>(i, 'mailcow', '/api/v1/get/mailq/all', h),
  ]);
  if (!Array.isArray(boxes)) throw new Error('mailcow: not authorised (is this server on the allowed list of the API?)');
  const list = (x: unknown) => (Array.isArray(x) ? x.length : 0);
  return {
    stats: [stat('Mailboxes', boxes.length), stat('Domains', list(domains)), stat('In the queue', list(queue)), stat('Used', fmtBytes(boxes.reduce((n, b) => n + Number(b.quota_used), 0)))],
    items: [...boxes].sort((a, b) => Number(b.quota_used) - Number(a.quota_used)).slice(0, 6).map((b) => {
      const full = Number(b.quota) ? Number(b.quota_used) / Number(b.quota) : undefined;
      return { title: b.username, progress: full, right: fmtBytes(Number(b.quota_used)), state: full && full > 0.9 ? 'warn' : 'ok' };
    }),
  };
}

async function crafty(i: Integration): Promise<Stats> {
  const h = bearer(i);
  const list = (await get<{ data: { server_id: string; server_name: string }[] }>(i, 'Crafty', '/api/v2/servers', h)).data;
  const s = await Promise.all(list.slice(0, 12).map(async (x) => ({ name: x.server_name, ...(await get<{ data: { running: boolean; online: number; max: number; version: string } }>(i, 'Crafty', `/api/v2/servers/${x.server_id}/stats`, h)).data })));
  return {
    stats: [stat('Running', `${s.filter((x) => x.running).length}/${s.length}`), stat('Players', s.reduce((n, x) => n + (x.running ? Number(x.online) || 0 : 0), 0))],
    items: s.map((x) => ({ title: x.name, subtitle: x.running ? String(x.version || '') : 'stopped', right: x.running ? `${x.online}/${x.max}` : undefined, state: x.running ? 'ok' : 'off' })),
  };
}

async function umami(i: Integration): Promise<Stats> {
  return signedIn(i, async () => need(await http(`${base(i.url)}/api/auth/login`, { method: 'POST', ...jsonBody({ username: i.config.username, password: i.config.password }) }), 'Umami').json<{ token: string }>().token,
    async (t) => {
      const h = { Authorization: `Bearer ${t}` }, now = Date.now();
      // version 2 wraps every number as { value }, version 3 does not
      type N = number | { value: number };
      const n = (x?: N) => (typeof x === 'object' ? x.value : x ?? 0);
      const sites = (await get<{ data: { id: string; name: string }[] }>(i, 'Umami', '/api/websites?pageSize=8', h)).data;
      const s = await Promise.all(sites.map(async (w) => ({ name: w.name, ...(await get<{ pageviews: N; visitors: N }>(i, 'Umami', `/api/websites/${w.id}/stats?startAt=${now - 86_400_000}&endAt=${now}`, h)) })));
      return {
        stats: [stat('Visitors, 24 h', s.reduce((a, x) => a + Number(n(x.visitors)), 0)), stat('Views, 24 h', s.reduce((a, x) => a + Number(n(x.pageviews)), 0))],
        items: s.sort((a, b) => Number(n(b.visitors)) - Number(n(a.visitors))).map((x) => ({ title: x.name, right: `${num(n(x.visitors))} visitors`, state: 'info' })),
      };
    });
}

async function kopia(i: Integration): Promise<Stats> {
  const { sources } = await get<{ sources: { source: { host: string; path: string }; status: string; lastSnapshot?: { startTime: string; stats: { totalSize: number; errorCount: number } }; nextSnapshotTime?: string }[] }>(i, 'Kopia', '/api/v1/sources', basic(i));
  return {
    stats: [stat('Sources', sources.length), stat('Size', fmtBytes(sources.reduce((n, s) => n + (s.lastSnapshot?.stats.totalSize ?? 0), 0))), stat('With errors', sources.filter((s) => s.lastSnapshot?.stats.errorCount).length)],
    items: sources.slice(0, 8).map((s) => ({ title: s.source.path, subtitle: s.source.host, right: ago(s.lastSnapshot?.startTime), state: !s.lastSnapshot ? 'off' : s.lastSnapshot.stats.errorCount ? 'error' : 'ok' })),
  };
}

const day = (d = 0) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

type Entry = Omit<Adapter, 'widget' | 'icon'> & { icon?: string };
const TABLE: Record<string, Entry> = {
  // storage and network
  truenas: { label: 'TrueNAS', fields: key('User menu → API Keys. Use the https address'), fetch: truenas },
  synology: { label: 'Synology DSM', icon: 'synology-dsm', fields: login('Username', 'An administrator without 2-factor sign-in, best one made only for this'), fetch: synology },
  unifi: { label: 'UniFi Network', icon: 'unifi', fields: key('Settings → Control Plane → Integrations → Create API key (Network 9 or newer)'), fetch: unifi },
  opnsense: { label: 'OPNsense', fields: [{ key: 'username', label: 'API key', required: true, help: 'System → Access → Users → API keys' }, { key: 'password', label: 'API secret', type: 'password', required: true }], fetch: opnsense },
  pfsense: { label: 'pfSense', fields: key('Needs the pfSense REST API package (v2): System → REST API → Keys'), fetch: pfsense },
  tailscale: {
    label: 'Tailscale', url: 'https://api.tailscale.com', fields: key('Admin console → Settings → Keys → Generate access token'),
    fetch: async (i) => {
      const { devices } = await get<{ devices: { hostname: string; os: string; lastSeen?: string; connectedToControl?: boolean; updateAvailable: boolean; addresses: string[] }[] }>(i, 'Tailscale', '/api/v2/tailnet/-/devices', bearer(i));
      const on = (d: (typeof devices)[number]) => d.connectedToControl ?? Date.now() - new Date(d.lastSeen ?? 0).getTime() < 300_000;
      return {
        stats: [stat('Online', `${devices.filter(on).length}/${devices.length}`), stat('Updates', devices.filter((d) => d.updateAvailable).length)],
        items: devices.sort((a, b) => Number(on(b)) - Number(on(a))).slice(0, 10).map((d) => ({ title: d.hostname, subtitle: `${d.os} · ${d.addresses[0] ?? ''}`, right: on(d) ? undefined : ago(d.lastSeen), state: on(d) ? 'ok' : 'off' })),
      };
    },
  },
  cloudflared: {
    label: 'Cloudflare Tunnels', icon: 'cloudflare', url: 'https://api.cloudflare.com', fields: [{ key: 'account', label: 'Account ID', required: true, help: 'In the address of the Cloudflare dashboard: dash.cloudflare.com/<account ID>' }, ...key('My profile → API Tokens, with Account → Cloudflare Tunnel → Read')],
    fetch: async (i) => {
      const { result } = await get<{ result: { name: string; status: string; connections?: { colo_name: string }[]; conns_active_at?: string }[] }>(i, 'Cloudflare', `/client/v4/accounts/${encodeURIComponent(i.config.account)}/cfd_tunnel?is_deleted=false&per_page=50`, bearer(i));
      return {
        stats: [stat('Healthy', `${result.filter((t) => t.status === 'healthy').length}/${result.length}`)],
        items: result.slice(0, 10).map((t) => ({ title: t.name, subtitle: [...new Set((t.connections ?? []).map((c) => c.colo_name))].join(', '), right: t.status, state: ({ healthy: 'ok', degraded: 'warn', down: 'error' } as Record<string, State>)[t.status] ?? 'off' })),
      };
    },
  },
  npm: {
    label: 'Nginx Proxy Manager', icon: 'nginx-proxy-manager', fields: login('Email'),
    fetch: (i) => signedIn(i, async () => need(await http(`${base(i.url)}/api/tokens`, { method: 'POST', ...jsonBody({ identity: i.config.username, secret: i.config.password }) }), 'Nginx Proxy Manager').json<{ token?: string }>().token,
      async (t) => {
        const h = { Authorization: `Bearer ${t}` };
        const [hosts, certs] = await Promise.all([
          get<{ enabled: boolean | number; domain_names: string[]; meta?: { nginx_online?: boolean; nginx_err?: string | null } }[]>(i, 'Nginx Proxy Manager', '/api/nginx/proxy-hosts', h),
          get<{ nice_name: string; expires_on: string }[]>(i, 'Nginx Proxy Manager', '/api/nginx/certificates', h),
        ]);
        const bad = hosts.filter((x) => x.enabled && x.meta?.nginx_online === false);
        const soon = certs.map((c) => ({ ...c, left: Math.floor((new Date(c.expires_on.replace(' ', 'T')).getTime() - Date.now()) / 86_400_000) })).sort((a, b) => a.left - b.left);
        return {
          stats: [stat('Hosts', hosts.filter((x) => x.enabled).length), stat('Switched off', hosts.filter((x) => !x.enabled).length), stat('Certificates', certs.length)],
          items: [...bad.map((x) => ({ title: x.domain_names[0], subtitle: x.meta?.nginx_err ?? 'offline', state: 'error' as State })), ...soon.slice(0, 5).map((c) => ({ title: c.nice_name, right: `${c.left} days`, state: (c.left < 0 ? 'error' : c.left < 15 ? 'warn' : 'ok') as State }))],
        };
      }),
  },
  wgeasy: {
    label: 'WireGuard Easy', icon: 'wireguard', fields: login(),
    fetch: async (i) => {
      const c = await get<{ name: string; enabled: boolean; latestHandshakeAt?: string | null; ipv4Address?: string; transferRx?: number; transferTx?: number }[]>(i, 'WireGuard Easy', '/api/client', basic(i));
      const on = (x: (typeof c)[number]) => Date.now() - new Date(x.latestHandshakeAt ?? 0).getTime() < 180_000;
      return { stats: [stat('Connected', c.filter(on).length), stat('Clients', c.length)], items: c.sort((a, b) => Number(on(b)) - Number(on(a))).slice(0, 8).map((x) => ({ title: x.name, subtitle: x.ipv4Address, right: on(x) ? `${fmtBytes(x.transferTx ?? 0)} ↓` : ago(x.latestHandshakeAt ?? undefined), state: on(x) ? 'ok' : 'off' })) };
    },
  },
  netalertx: {
    label: 'NetAlertX', fields: key('Settings → System → API token. The address is the one of the API, usually port 20212'),
    fetch: async (i) => {
      const t = await get<number[]>(i, 'NetAlertX', '/devices/totals', bearer(i));
      return { stats: [stat('Devices', Number(t[0])), stat('Online', Number(t[1])), stat('New', Number(t[3])), stat('Down', Number(t[4]))] };
    },
  },
  crowdsec: { label: 'CrowdSec', fields: login('Machine name', 'From: cscli machines add trinity --auto'), fetch: crowdsec },
  speedtest: {
    label: 'Speedtest Tracker', icon: 'speedtest-tracker', fields: key('API Tokens in the user menu, with permission to read results'),
    fetch: async (i) => {
      const { data: d } = await get<{ data: { ping: number; download: number; upload: number; created_at: string } }>(i, 'Speedtest Tracker', '/api/v1/results/latest', bearer(i));
      return { stats: [stat('Download', mbit(d.download * 8)), stat('Upload', mbit(d.upload * 8)), stat('Ping', `${Math.round(d.ping)} ms`, ago(d.created_at))] };
    },
  },
  myspeed: {
    label: 'MySpeed', fields: [{ key: 'password', label: 'Password (if one is set)', type: 'password' }],
    fetch: async (i) => {
      const [d] = await get<{ ping: number; download: number; upload: number; created: string }[]>(i, 'MySpeed', '/api/speedtests?limit=1', i.config.password ? { password: i.config.password } : {});
      if (!d) return { stats: [stat('Tests', 0)] };
      return { stats: [stat('Download', mbit(d.download * 1e6)), stat('Upload', mbit(d.upload * 1e6)), stat('Ping', `${Math.round(d.ping)} ms`, ago(d.created))] };
    },
  },
  zabbix: {
    label: 'Zabbix', fields: key('Users → API tokens'),
    fetch: async (i) => {
      const r = await get<{ result?: { description: string; priority: string; hosts: { name: string }[] }[]; error?: { data: string } }>(i, 'Zabbix', '/api_jsonrpc.php', { ...bearer(i), 'content-type': 'application/json-rpc' }, {
        method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'trigger.get', params: { output: ['description', 'priority'], selectHosts: ['name'], filter: { value: 1 }, sortfield: 'priority', sortorder: 'DESC', monitored: true, expandDescription: true } }),
      });
      if (!r.result) throw new Error(`Zabbix: ${r.error?.data ?? 'unexpected response'}`);
      return { stats: [stat('Problems', r.result.length), stat('High', r.result.filter((t) => Number(t.priority) >= 4).length)], items: r.result.slice(0, 8).map((t) => ({ title: t.description, subtitle: t.hosts[0]?.name, state: Number(t.priority) >= 4 ? 'error' : 'warn' })) };
    },
  },
  // security, mail, web
  authentik: {
    label: 'authentik', fields: key('Admin interface → Directory → Tokens (intent: API), of a user who may read users and events'),
    fetch: async (i) => {
      type Page<T> = { pagination: { count: number }; results: T[] };
      const [users, failed] = await Promise.all([
        get<Page<unknown>>(i, 'authentik', '/api/v3/core/users/?page_size=1', bearer(i)),
        get<Page<{ created: string; client_ip?: string; context?: { username?: string } }>>(i, 'authentik', '/api/v3/events/events/?action=login_failed&ordering=-created&page_size=20', bearer(i)),
      ]);
      const today = failed.results.filter((e) => Date.now() - new Date(e.created).getTime() < 86_400_000);
      return { stats: [stat('Users', users.pagination.count), stat('Failed today', today.length === 20 ? '20+' : today.length)], items: today.slice(0, 5).map((e) => ({ title: e.context?.username ?? 'unknown', subtitle: e.client_ip, right: ago(e.created), state: 'warn' })) };
    },
  },
  mailcow: { label: 'mailcow', fields: key('System → Configuration → Access → API: read-only key, with this server on the allowed list'), fetch: mailcow },
  umami: { label: 'Umami', fields: login(), fetch: umami },
  jenkins: {
    label: 'Jenkins', fields: [{ key: 'username', label: 'Username', required: true }, { key: 'password', label: 'API token', type: 'password', required: true, help: 'Your user → Security → API Token' }],
    fetch: async (i) => {
      const { jobs } = await get<{ jobs: { name: string; color?: string }[] }>(i, 'Jenkins', '/api/json?tree=jobs[name,color]', basic(i));
      const st = (c = '') => (c.startsWith('red') ? 'error' : c.startsWith('yellow') ? 'warn' : c.startsWith('blue') ? 'ok' : 'off') as State;
      const rank = ['error', 'warn', 'ok', 'off'];
      return {
        stats: [stat('Jobs', jobs.length), stat('Failing', jobs.filter((j) => st(j.color) === 'error').length), stat('Running', jobs.filter((j) => j.color?.endsWith('_anime')).length)],
        items: jobs.sort((a, b) => rank.indexOf(st(a.color)!) - rank.indexOf(st(b.color)!)).slice(0, 8).map((j) => ({ title: j.name, right: j.color?.endsWith('_anime') ? 'running' : undefined, state: st(j.color) })),
      };
    },
  },
  // media and downloads
  kavita: {
    label: 'Kavita', fields: login('Username', 'An administrator account'),
    fetch: (i) => signedIn(i, async () => need(await http(`${base(i.url)}/api/Account/login`, { method: 'POST', ...jsonBody({ username: i.config.username, password: i.config.password, apiKey: '' }) }), 'Kavita').json<{ token: string }>().token,
      async (t) => {
        const s = await get<{ seriesCount: number; volumeCount?: number; totalFiles: number; totalSize?: number }>(i, 'Kavita', '/api/Stats/server/stats', { Authorization: `Bearer ${t}` });
        return { stats: [stat('Series', s.seriesCount), stat('Files', s.totalFiles), ...(s.totalSize ? [stat('Size', fmtBytes(s.totalSize))] : [])] };
      }),
  },
  romm: {
    label: 'RomM', fields: [],
    fetch: async (i) => {
      const s = await get<{ PLATFORMS: number; ROMS: number; SAVES: number; TOTAL_FILESIZE_BYTES?: number; FILESIZE?: number }>(i, 'RomM', '/api/stats');
      return { stats: [stat('Games', s.ROMS), stat('Platforms', s.PLATFORMS), stat('Saves', s.SAVES), stat('Size', fmtBytes(s.TOTAL_FILESIZE_BYTES ?? s.FILESIZE ?? 0))] };
    },
  },
  photoprism: {
    label: 'PhotoPrism', fields: login(),
    // the numbers come with the sign-in itself, so there is no session to keep
    fetch: async (i) => {
      const cached = sessions.get(i.id);
      const [at, text] = cached ? cached.split('\n') : [];
      let c = at && Date.now() - Number(at) < 600_000 ? JSON.parse(text) as Record<string, number> : undefined;
      if (!c) {
        c = need(await http(`${base(i.url)}/api/v1/session`, { method: 'POST', ...jsonBody({ username: i.config.username, password: i.config.password }) }), 'PhotoPrism').json<{ config: { count: Record<string, number> } }>().config.count;
        sessions.set(i.id, `${Date.now()}\n${JSON.stringify(c)}`);
      }
      return { stats: [stat('Photos', c.photos), stat('Videos', c.videos), stat('Albums', c.albums), stat('Places', c.places)] };
    },
  },
  jellystat: {
    label: 'Jellystat', fields: key('Settings → API Keys'),
    fetch: async (i) => {
      const v = await get<{ Movie?: number; Series?: number; Audio?: number; Other?: number }>(i, 'Jellystat', '/stats/getViewsByLibraryType?days=30', { 'x-api-token': i.config.apiKey });
      return { stats: [stat('Movies, 30 days', v.Movie ?? 0), stat('Episodes', v.Series ?? 0), stat('Songs', v.Audio ?? 0)] };
    },
  },
  tdarr: {
    label: 'Tdarr', fields: key('Only when authentication is switched on: Tools → API keys', false),
    fetch: async (i) => {
      const s = await get<Record<string, number>>(i, 'Tdarr', '/api/v2/cruddb', { 'content-type': 'application/json', ...(i.config.apiKey ? { 'x-api-key': i.config.apiKey } : {}) }, { method: 'POST', body: JSON.stringify({ data: { collection: 'StatisticsJSONDB', mode: 'getById', docID: 'statistics' } }) });
      return { stats: [stat('In the queue', (s.table1Count ?? 0) + (s.table4Count ?? 0)), stat('Done', (s.table2Count ?? 0) + (s.table5Count ?? 0)), stat('Failed', (s.table3Count ?? 0) + (s.table6Count ?? 0)), stat('Saved', fmtBytes((s.sizeDiff ?? 0) * 1024 ** 3))] };
    },
  },
  autobrr: {
    label: 'autobrr', fields: key('Settings → API keys'),
    fetch: async (i) => {
      const h = { 'X-API-Token': i.config.apiKey };
      const [s, f] = await Promise.all([get<{ filtered_count: number; push_approved_count: number; push_rejected_count: number }>(i, 'autobrr', '/api/release/stats', h), get<{ enabled: boolean }[]>(i, 'autobrr', '/api/filters', h)]);
      return { stats: [stat('Sent', s.push_approved_count), stat('Rejected', s.push_rejected_count), stat('Matched', s.filtered_count), stat('Filters', f.filter((x) => x.enabled).length)] };
    },
  },
  slskd: {
    label: 'slskd', fields: key('In slskd.yml: web → authentication → api_keys'),
    fetch: async (i) => {
      const h = { 'X-API-Key': i.config.apiKey };
      type T = { username: string; directories: { files: { filename: string; state: string; percentComplete: number; averageSpeed: number }[] }[] };
      const [app, down] = await Promise.all([get<{ server?: { isConnected: boolean }; shares?: { files: number } }>(i, 'slskd', '/api/v0/application', h), get<T[]>(i, 'slskd', '/api/v0/transfers/downloads', h)]);
      const busy = down.flatMap((u) => u.directories.flatMap((d) => d.files)).filter((f) => !f.state.startsWith('Completed'));
      return { stats: [stat('Soulseek', app.server?.isConnected ? 'connected' : 'offline'), stat('Downloading', busy.length), stat('Shared files', app.shares?.files ?? 0)], items: busy.slice(0, 8).map((f) => ({ title: f.filename.split(/[\\/]/).pop()!, progress: f.percentComplete / 100, right: f.averageSpeed ? `${fmtBytes(f.averageSpeed)}/s` : 'waiting' })) };
    },
  },
  crafty: { label: 'Crafty Controller', icon: 'crafty-controller', fields: key('Your user → API Keys'), fetch: crafty },
  // documents, home, money
  miniflux: {
    label: 'Miniflux', fields: key('Settings → API Keys'),
    fetch: async (i) => {
      const h = { 'X-Auth-Token': i.config.apiKey };
      const [c, feeds] = await Promise.all([get<{ unreads: Record<string, number> }>(i, 'Miniflux', '/v1/feeds/counters', h), get<{ id: number; title: string; parsing_error_count: number }[]>(i, 'Miniflux', '/v1/feeds', h)]);
      const un = c.unreads ?? {};
      return {
        stats: [stat('Unread', Object.values(un).reduce((a, b) => a + b, 0)), stat('Feeds', feeds.length), stat('Broken', feeds.filter((f) => f.parsing_error_count).length)],
        items: feeds.filter((f) => un[f.id]).sort((a, b) => un[b.id] - un[a.id]).slice(0, 6).map((f) => ({ title: f.title, right: String(un[f.id]), state: 'info' })),
      };
    },
  },
  karakeep: {
    label: 'Karakeep', fields: key('User settings → API Keys'),
    fetch: async (i) => {
      const s = await get<Record<'numBookmarks' | 'numFavorites' | 'numTags' | 'numLists', number>>(i, 'Karakeep', '/api/v1/users/me/stats', bearer(i));
      return { stats: [stat('Bookmarks', s.numBookmarks), stat('Favourites', s.numFavorites), stat('Lists', s.numLists), stat('Tags', s.numTags)] };
    },
  },
  linkwarden: {
    label: 'Linkwarden', fields: key('Settings → Access Tokens'),
    fetch: async (i) => {
      const { response: c } = await get<{ response: { name: string; _count?: { links: number } }[] }>(i, 'Linkwarden', '/api/v1/collections', bearer(i));
      const n = (x: (typeof c)[number]) => x._count?.links ?? 0;
      return { stats: [stat('Links', c.reduce((a, x) => a + n(x), 0)), stat('Collections', c.length)], items: c.sort((a, b) => n(b) - n(a)).slice(0, 6).map((x) => ({ title: x.name, right: String(n(x)), state: 'info' })) };
    },
  },
  tandoor: {
    label: 'Tandoor Recipes', icon: 'tandoor-recipes', fields: key('Settings → API: a token with the scope read'),
    fetch: async (i) => {
      const list = <T>(p: string) => get<{ count?: number; results: T[] }>(i, 'Tandoor', p, bearer(i));
      const [r, m] = await Promise.all([list<unknown>('/api/recipe/?page_size=1'), list<{ title?: string; recipe?: { name: string } | null; recipe_name?: string; from_date: string; meal_type?: { name: string } }>(`/api/meal-plan/?from_date=${day()}&to_date=${day(7)}`)]);
      const plans = m.results ?? [];
      return { stats: [stat('Recipes', r.count ?? 0), stat('Planned', plans.length)], items: plans.slice(0, 7).map((p) => ({ title: p.recipe?.name ?? p.recipe_name ?? p.title ?? '', subtitle: p.meal_type?.name, right: p.from_date.slice(0, 10), state: 'info' })) };
    },
  },
  grocy: {
    label: 'Grocy', fields: key('Menu → Manage API keys'),
    fetch: async (i) => {
      type P = { product?: { name: string }; best_before_date?: string; name?: string };
      const v = await get<{ due_products: P[]; overdue_products: P[]; expired_products: P[]; missing_products: P[] }>(i, 'Grocy', '/api/stock/volatile', { 'GROCY-API-KEY': i.config.apiKey });
      const row = (state: State, note: string) => (p: P) => ({ title: p.product?.name ?? p.name ?? '', right: p.best_before_date?.slice(0, 10) ?? note, state });
      return {
        stats: [stat('Expired', v.expired_products.length), stat('Overdue', v.overdue_products.length), stat('Due soon', v.due_products.length), stat('Missing', v.missing_products.length)],
        items: [...v.expired_products.map(row('error', '')), ...v.overdue_products.map(row('warn', '')), ...v.due_products.map(row('info', '')), ...v.missing_products.map(row('off', 'missing'))].slice(0, 8),
      };
    },
  },
  homebox: {
    label: 'Homebox', fields: login('Email'),
    fetch: (i) => signedIn(i, async () => need(await http(`${base(i.url)}/api/v1/users/login`, { method: 'POST', body: new URLSearchParams({ username: i.config.username, password: i.config.password }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }), 'Homebox').json<{ token: string }>().token,
      async (t) => {
        const s = await get<{ totalItems: number; totalLocations: number; totalWithWarranty: number; totalItemPrice: number }>(i, 'Homebox', '/api/v1/groups/statistics', { Authorization: t });
        return { stats: [stat('Items', s.totalItems), stat('Locations', s.totalLocations), stat('With warranty', s.totalWithWarranty), stat('Value', Math.round(s.totalItemPrice))] };
      }),
  },
  firefly: {
    label: 'Firefly III', icon: 'firefly-iii', fields: key('Options → Profile → OAuth → Personal access tokens'),
    fetch: async (i) => {
      const s = await get<Record<string, { title: string; value_parsed: string }>>(i, 'Firefly III', `/api/v1/summary/basic?start=${day().slice(0, 8)}01&end=${day()}`, bearer(i));
      const pick = ['net-worth-in-', 'spent-in-', 'earned-in-', 'left-to-spend-in-'].map((p) => Object.entries(s).find(([k]) => k.startsWith(p))?.[1]);
      return { stats: pick.flatMap((x) => (x ? [stat(x.title.replace(/\s*\(.*\)$/, ''), x.value_parsed)] : [])) };
    },
  },
  wallos: {
    label: 'Wallos', fields: key('Settings → API Key'),
    fetch: async (i) => {
      const q = `api_key=${encodeURIComponent(i.config.apiKey)}`, now = new Date();
      type S = { name: string; next_payment: string; inactive: number };
      const [m, s] = await Promise.all([get<{ localized_monthly_cost?: string; title?: string }>(i, 'Wallos', `/api/subscriptions/get_monthly_cost.php?month=${now.getMonth() + 1}&year=${now.getFullYear()}&${q}`), get<{ success: boolean; title?: string; subscriptions: S[] }>(i, 'Wallos', `/api/subscriptions/get_subscriptions.php?state=0&sort=next_payment&${q}`)]);
      if (!s.success) throw new Error(`Wallos: ${s.title ?? 'not authorised (check the API key)'}`);
      return { stats: [stat('This month', m.localized_monthly_cost), stat('Subscriptions', s.subscriptions.length)], items: s.subscriptions.filter((x) => x.next_payment >= day()).sort((a, b) => a.next_payment.localeCompare(b.next_payment)).slice(0, 5).map((x) => ({ title: x.name, right: x.next_payment, state: 'info' })) };
    },
  },
  traccar: {
    label: 'Traccar', fields: key('Settings → Preferences → Token'),
    fetch: async (i) => {
      const d = await get<{ name: string; status: string; lastUpdate?: string }[]>(i, 'Traccar', '/api/devices', bearer(i));
      return { stats: [stat('Online', `${d.filter((x) => x.status === 'online').length}/${d.length}`)], items: d.slice(0, 8).map((x) => ({ title: x.name, right: ago(x.lastUpdate), state: x.status === 'online' ? 'ok' : 'off' })) };
    },
  },
  spoolman: {
    label: 'Spoolman', fields: [],
    fetch: async (i) => {
      const s = await get<{ remaining_weight?: number; filament: { name?: string; material?: string; weight?: number; vendor?: { name: string } } }[]>(i, 'Spoolman', '/api/v1/spool?allow_archived=false');
      const left = (x: (typeof s)[number]) => (x.filament.weight ? (x.remaining_weight ?? 0) / x.filament.weight : 1);
      return {
        stats: [stat('Spools', s.length), stat('Filament', `${(s.reduce((n, x) => n + (x.remaining_weight ?? 0), 0) / 1000).toFixed(1)} kg`), stat('Almost empty', s.filter((x) => left(x) < 0.15).length)],
        items: s.sort((a, b) => left(a) - left(b)).slice(0, 8).map((x) => ({ title: [x.filament.vendor?.name, x.filament.name].filter(Boolean).join(' ') || 'Spool', subtitle: x.filament.material, progress: left(x), right: `${Math.round(x.remaining_weight ?? 0)} g`, state: left(x) < 0.15 ? 'warn' : 'ok' })),
      };
    },
  },
  kopia: { label: 'Kopia', fields: login('Username', 'The user the Kopia server was started with'), fetch: kopia },
};

export const EXTRA: Record<string, Adapter> = Object.fromEntries(Object.entries(TABLE).map(([id, a]) => [id, { ...a, widget: 'stats' as const, icon: `di:${a.icon ?? id}` }]));

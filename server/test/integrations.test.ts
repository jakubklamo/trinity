import test from 'node:test';
import assert from 'node:assert/strict';
import './env.ts';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createServer as createTls } from 'node:https';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { ADAPTERS, forgetSession } from '../src/integrations/adapters.ts';
import type { Stats } from '../src/integrations/more.ts';
import { loadTls } from '../src/tls.ts';

const now = new Date().toISOString(), today = now.slice(0, 10), inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const TOKEN = 'made-up';
/** Answers in the shape each service documents: path (without the query) to body; then the values the tile must show. */
const SAMPLES: Record<string, { config?: Record<string, string>; auth?: [string, string]; answers: Record<string, unknown>; stats: string[]; first?: string }> = {
  opnsense: { config: { username: 'k', password: 's' }, auth: ['authorization', `Basic ${Buffer.from('k:s').toString('base64')}`], answers: { '/api/diagnostics/activity/getActivity': { headers: ['last pid', 'threads', 'CPU:  3.0% user,  0.0% nice,  1.0% system, 96.0% idle', 'Mem: 512M Active, 2G Inact, 1G Wired'] }, '/api/routes/gateway/status': { items: [{ name: 'WAN', address: '203.0.113.1', status: 'none', status_translated: 'Online', loss: '0.0 %', delay: '8.1 ms' }] } }, stats: ['4%', '512M', '1/1'], first: 'WAN' },
  pfsense: { auth: ['x-api-key', TOKEN], answers: { '/api/v2/status/system': { data: { cpu_usage: 7.2, mem_usage: 31, disk_usage: 12, temp_c: 48, uptime: '3 Days' } }, '/api/v2/status/gateways': { data: [{ name: 'WAN_DHCP', monitorip: '203.0.113.1', delay: 9.2, loss: 0, status: 'online' }] } }, stats: ['7%', '31%', '12%', '48 °C'], first: 'WAN_DHCP' },
  unifi: { auth: ['x-api-key', TOKEN], answers: { '/integration/v1/sites': { data: [{ id: 's1', name: 'Default' }] }, '/integration/v1/sites/s1/devices': { data: [{ name: 'Hall', model: 'U6 Pro', state: 'ONLINE', ipAddress: '10.0.0.2' }, { name: 'Garage', model: 'U6 Lite', state: 'OFFLINE' }] }, '/integration/v1/sites/s1/clients': { totalCount: 23, data: [{}] } }, stats: ['23', '1/2'], first: 'Garage' },
  synology: { config: { username: 'u', password: 'p' }, answers: {
    '/webapi/query.cgi': { success: true, data: { 'SYNO.API.Auth': { path: 'entry.cgi' } } },
    '/webapi/entry.cgi SYNO.API.Auth': { success: true, data: { sid: 'abc' } },
    '/webapi/entry.cgi SYNO.Core.System.Utilization': { success: true, data: { cpu: { user_load: 5, system_load: 2, other_load: 1 }, memory: { real_usage: 40 } } },
    '/webapi/entry.cgi SYNO.Storage.CGI.Storage': { success: true, data: { volumes: [{ id: 'volume_1', status: 'normal', size: { total: '4000000000000', used: '1000000000000' } }], disks: [{ name: 'Drive 1', status: 'normal', temp: 38 }, { name: 'Drive 2', status: 'crashed', temp: 35 }] } },
  }, stats: ['8%', '40%', '1/2', '38 °C'], first: 'volume 1' },
  tailscale: { auth: ['authorization', `Bearer ${TOKEN}`], answers: { '/api/v2/tailnet/-/devices': { devices: [{ hostname: 'phone', os: 'android', lastSeen: '2025-01-01T00:00:00Z', updateAvailable: true, addresses: ['100.64.0.2'] }, { hostname: 'server', os: 'linux', lastSeen: now, updateAvailable: false, addresses: ['100.64.0.1'] }] } }, stats: ['1/2', '1'], first: 'server' },
  cloudflared: { config: { account: 'acc', apiKey: TOKEN }, answers: { '/client/v4/accounts/acc/cfd_tunnel': { result: [{ name: 'home', status: 'healthy', connections: [{ colo_name: 'vie05' }, { colo_name: 'vie05' }] }] } }, stats: ['1/1'], first: 'home' },
  npm: { config: { username: 'a@example.com', password: 'p' }, answers: { '/api/tokens': { token: 't', expires: inDays(1) }, '/api/nginx/proxy-hosts': [{ enabled: true, domain_names: ['a.example.com'], meta: { nginx_online: false, nginx_err: 'host not found' } }, { enabled: 0, domain_names: ['b.example.com'], meta: {} }], '/api/nginx/certificates': [{ nice_name: '*.example.com', expires_on: inDays(40).slice(0, 19).replace('T', ' ') }] }, stats: ['1', '1', '1'], first: 'a.example.com' },
  wgeasy: { config: { username: 'u', password: 'p' }, answers: { '/api/client': [{ name: 'laptop', enabled: true, latestHandshakeAt: null }, { name: 'phone', enabled: true, latestHandshakeAt: now, ipv4Address: '10.8.0.2', transferTx: 2048, transferRx: 1 }] }, stats: ['1', '2'], first: 'phone' },
  netalertx: { answers: { '/devices/totals': [40, 31, 2, 1, 0, 3] }, stats: ['40', '31', '1', '0'] },
  crowdsec: { config: { username: 'm', password: 'p' }, answers: { '/v1/watchers/login': { token: 't', expire: inDays(1) }, '/v1/alerts': [{ scenario: 'crowdsecurity/ssh-bf', created_at: now, source: { ip: '198.51.100.7', cn: 'NL' } }], '/v1/alerts has_active_decision': null }, stats: ['1', '0'], first: '198.51.100.7' },
  speedtest: { answers: { '/api/v1/results/latest': { data: { ping: 7.6, download: 118_000_000, upload: 5_000_000, created_at: now } } }, stats: ['944 Mbit/s', '40.0 Mbit/s', '8 ms'] },
  myspeed: { config: {}, answers: { '/api/speedtests': [{ ping: 9, download: 512.4, upload: 48.1, created: now }] }, stats: ['512 Mbit/s', '48.1 Mbit/s', '9 ms'] },
  zabbix: { answers: { '/api_jsonrpc.php': { jsonrpc: '2.0', id: 1, result: [{ description: 'Disk is full', priority: '4', hosts: [{ name: 'nas' }] }, { description: 'High load', priority: '2', hosts: [{ name: 'web' }] }] } }, stats: ['2', '1'], first: 'Disk is full' },
  authentik: { answers: { '/api/v3/core/users/': { pagination: { count: 12 }, results: [] }, '/api/v3/events/events/': { pagination: { count: 300 }, results: [{ created: now, client_ip: '198.51.100.7', context: { username: 'admin' } }, { created: '2025-01-01T00:00:00Z' }] } }, stats: ['12', '1'], first: 'admin' },
  mailcow: { auth: ['x-api-key', TOKEN], answers: { '/api/v1/get/mailbox/all': [{ username: 'a@example.com', quota: 1000, quota_used: '950', active: 1, percent_in_use: 95 }], '/api/v1/get/domain/all': [{}, {}], '/api/v1/get/mailq/all': {} }, stats: ['1', '2', '0', '950 B'], first: 'a@example.com' },
  umami: { config: { username: 'u', password: 'p' }, answers: { '/api/auth/login': { token: 't' }, '/api/websites': { data: [{ id: 'w1', name: 'Blog' }, { id: 'w2', name: 'Shop' }] }, '/api/websites/w1/stats': { pageviews: { value: 30 }, visitors: { value: 10 } }, '/api/websites/w2/stats': { pageviews: 70, visitors: 25 } }, stats: ['35', '100'], first: 'Shop' },
  jenkins: { config: { username: 'u', password: 'p' }, answers: { '/api/json': { jobs: [{ name: 'site', color: 'blue_anime' }, { name: 'app', color: 'red' }, { name: 'old', color: 'disabled' }] } }, stats: ['3', '1', '1'], first: 'app' },
  kavita: { config: { username: 'u', password: 'p' }, answers: { '/api/Account/login': { token: 't' }, '/api/Stats/server/stats': { seriesCount: 210, totalFiles: 3400, totalSize: 1_073_741_824 } }, stats: ['210', '3,400', '1.0 GB'] },
  romm: { config: {}, answers: { '/api/stats': { PLATFORMS: 9, ROMS: 1200, SAVES: 3, TOTAL_FILESIZE_BYTES: 2048 } }, stats: ['1,200', '9', '3', '2.0 KB'] },
  photoprism: { config: { username: 'u', password: 'p' }, answers: { '/api/v1/session': { id: 'x', config: { count: { photos: 9000, videos: 120, albums: 14, places: 60 } } } }, stats: ['9,000', '120', '14', '60'] },
  jellystat: { auth: ['x-api-token', TOKEN], answers: { '/stats/getViewsByLibraryType': { Movie: 14, Series: 88, Audio: 0 } }, stats: ['14', '88', '0'] },
  tdarr: { answers: { '/api/v2/cruddb': { table1Count: 4, table2Count: 900, table3Count: 2, table4Count: 1, table5Count: 0, table6Count: 0, sizeDiff: 512.5 } }, stats: ['5', '900', '2', '512.5 GB'] },
  autobrr: { auth: ['x-api-token', TOKEN], answers: { '/api/release/stats': { filtered_count: 50, push_approved_count: 40, push_rejected_count: 10 }, '/api/filters': [{ enabled: true }, { enabled: false }] }, stats: ['40', '10', '50', '1'] },
  slskd: { auth: ['x-api-key', TOKEN], answers: { '/api/v0/application': { server: { isConnected: true }, shares: { files: 812 } }, '/api/v0/transfers/downloads': [{ username: 'x', directories: [{ files: [{ filename: '@@a\\Music\\song.flac', state: 'InProgress', percentComplete: 42, averageSpeed: 1048576 }, { filename: 'b.flac', state: 'Completed, Succeeded', percentComplete: 100, averageSpeed: 1 }] }] }] }, stats: ['connected', '1', '812'], first: 'song.flac' },
  crafty: { answers: { '/api/v2/servers': { status: 'ok', data: [{ server_id: 'a', server_name: 'Survival' }] }, '/api/v2/servers/a/stats': { status: 'ok', data: { running: true, online: 3, max: 20, version: 'Paper 1.21' } } }, stats: ['1/1', '3'], first: 'Survival' },
  miniflux: { auth: ['x-auth-token', TOKEN], answers: { '/v1/feeds/counters': { reads: {}, unreads: { 1: 3, 2: 9 } }, '/v1/feeds': [{ id: 1, title: 'A', parsing_error_count: 1 }, { id: 2, title: 'B', parsing_error_count: 0 }] }, stats: ['12', '2', '1'], first: 'B' },
  karakeep: { answers: { '/api/v1/users/me/stats': { numBookmarks: 321, numFavorites: 4, numTags: 90, numLists: 6 } }, stats: ['321', '4', '6', '90'] },
  linkwarden: { answers: { '/api/v1/collections': { response: [{ name: 'Later', _count: { links: 5 } }, { name: 'Work', _count: { links: 40 } }] } }, stats: ['45', '2'], first: 'Work' },
  tandoor: { answers: { '/api/recipe/': { count: 88, results: [{}] }, '/api/meal-plan/': { results: [{ recipe: { name: 'Soup' }, from_date: today, meal_type: { name: 'Lunch' } }] } }, stats: ['88', '1'], first: 'Soup' },
  grocy: { auth: ['grocy-api-key', TOKEN], answers: { '/api/stock/volatile': { due_products: [{ product: { name: 'Milk' }, best_before_date: today }], overdue_products: [], expired_products: [], missing_products: [{ id: 1, name: 'Salt' }] } }, stats: ['0', '0', '1', '1'], first: 'Milk' },
  homebox: { config: { username: 'a@example.com', password: 'p' }, answers: { '/api/v1/users/login': { token: 'Bearer t' }, '/api/v1/groups/statistics': { totalItems: 77, totalLocations: 8, totalWithWarranty: 5, totalItemPrice: 1234.4 } }, stats: ['77', '8', '5', '1,234'] },
  firefly: { answers: { '/api/v1/summary/basic': { 'balance-in-EUR': { title: 'Balance', value_parsed: '€1' }, 'net-worth-in-EUR': { title: 'Net worth (EUR)', value_parsed: '€5,000.00' }, 'spent-in-EUR': { title: 'Spent (EUR)', value_parsed: '-€300.00' } } }, stats: ['€5,000.00', '-€300.00'] },
  wallos: { answers: { '/api/subscriptions/get_monthly_cost.php': { success: true, localized_monthly_cost: '€42.10' }, '/api/subscriptions/get_subscriptions.php': { success: true, subscriptions: [{ name: 'Radio', next_payment: inDays(3).slice(0, 10), inactive: 0 }] } }, stats: ['€42.10', '1'], first: 'Radio' },
  traccar: { answers: { '/api/devices': [{ name: 'Car', status: 'online', lastUpdate: now }] }, stats: ['1/1'], first: 'Car' },
  spoolman: { config: {}, answers: { '/api/v1/spool': [{ remaining_weight: 900, filament: { name: 'Black', material: 'PLA', weight: 1000, vendor: { name: 'Prusament' } } }, { remaining_weight: 100, filament: { name: 'Red', weight: 1000 } }] }, stats: ['2', '1.0 kg', '1'], first: 'Red' },
  kopia: { config: { username: 'admin', password: 'p' }, answers: { '/api/v1/sources': { sources: [{ source: { host: 'nas', path: '/data' }, status: 'IDLE', lastSnapshot: { startTime: now, stats: { totalSize: 1048576, errorCount: 0 } } }] } }, stats: ['1', '1.0 MB', '0'], first: '/data' },
};

const listen = (s: Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
const read = async (req: IncomingMessage) => { let b = ''; for await (const c of req) b += c; return b; };

test('every new integration turns the answers of its service into tile values', async (t) => {
  let cur = SAMPLES.opnsense, seen: IncomingMessage['headers'] = {};
  const srv = createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x'), body = await read(req);
    seen = req.headers;
    // some services put the kind of request into the body or the query instead of the path
    const extra = [new URLSearchParams(body).get('api'), ...u.searchParams.keys()].map((k) => `${u.pathname} ${k}`).find((k) => k in cur.answers);
    const hit = extra ?? u.pathname;
    res.writeHead(hit in cur.answers ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(cur.answers[hit] ?? null));
  });
  const url = `http://127.0.0.1:${await listen(srv)}`;
  t.after(() => srv.close());
  let id = 1000;
  for (const [type, s] of Object.entries(SAMPLES)) {
    await t.test(type, async () => {
      cur = s;
      const i = { id: ++id, type, name: type, url, config: s.config ?? { apiKey: TOKEN } };
      for (const f of ADAPTERS[type].fields) if (f.required) assert.ok(i.config[f.key], `${type} needs ${f.key}`);
      const d = await ADAPTERS[type].fetch(i) as Stats;
      assert.deepEqual(d.stats!.map((x) => x.value), s.stats);
      if (s.first) assert.equal(d.items![0].title, s.first);
      assert.doesNotMatch(JSON.stringify(d), /undefined|NaN|null|\[object/);
      if (s.auth) assert.equal(seen[s.auth[0]], s.auth[1]);
      forgetSession(i.id);
    });
  }
});

test('a session that ran out is renewed once, wrong credentials are reported', async (t) => {
  let valid = 'one', logins = 0;
  const srv = createServer((req, res) => {
    const send = (code: number, o: unknown) => res.writeHead(code).end(JSON.stringify(o));
    if (req.url === '/api/Account/login') { logins++; return send(valid ? 200 : 401, { token: valid }); }
    send(req.headers.authorization === `Bearer ${valid}` ? 200 : 401, { seriesCount: 1, totalFiles: 2 });
  });
  const i = { id: 5000, type: 'kavita', name: 'k', url: `http://127.0.0.1:${await listen(srv)}`, config: { username: 'u', password: 'p' } };
  t.after(() => srv.close());
  await ADAPTERS.kavita.fetch(i); await ADAPTERS.kavita.fetch(i);
  assert.equal(logins, 1, 'the session is kept');
  valid = 'two';
  await ADAPTERS.kavita.fetch(i);
  assert.equal(logins, 2);
  valid = '';
  await assert.rejects(ADAPTERS.kavita.fetch(i), /not authorised/);
  const tried = logins;
  await assert.rejects(ADAPTERS.kavita.fetch(i), /credentials/);
  assert.equal(logins, tried, 'refused credentials are not tried again right away');
  forgetSession(i.id); valid = 'three';
  await ADAPTERS.kavita.fetch(i);
});

test('TrueNAS: JSON-RPC on new versions, REST on old ones, never over plain http', async (t) => {
  const { cert, key } = await loadTls();
  const replies: Record<string, unknown> = {
    'auth.login_with_api_key': true, 'system.info': { version: '25.10', uptime_seconds: 200_000, loadavg: [0.5, 0, 0] },
    'pool.query': [{ name: 'tank', status: 'ONLINE', healthy: true, size: 1000, allocated: 250 }], 'alert.list': [{ dismissed: false, level: 'WARNING', formatted: 'Pool <b>tank</b> is old' }, { dismissed: true, level: 'ERROR' }],
  };
  const make = async (rpc: boolean) => {
    const srv = createTls({ cert, key }, (req, res) => { const m = { '/api/v2.0/system/info': 'system.info', '/api/v2.0/pool': 'pool.query', '/api/v2.0/alert/list': 'alert.list' }[req.url!]; res.writeHead(m ? 200 : 404).end(JSON.stringify(m ? replies[m] : null)); });
    if (rpc) new WebSocketServer({ server: srv as unknown as Server, path: '/api/current' }).on('connection', (ws) => ws.on('message', (raw) => { const q = JSON.parse(String(raw)); ws.send(JSON.stringify({ jsonrpc: '2.0', id: q.id, result: replies[q.method] })); }));
    else srv.on('upgrade', (_q, s) => s.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n'));
    t.after(() => { srv.close(); srv.closeAllConnections(); });
    return `https://127.0.0.1:${await listen(srv as unknown as Server)}`;
  };
  for (const rpc of [true, false]) {
    const d = await ADAPTERS.truenas.fetch({ id: 1, type: 'truenas', name: 'nas', url: await make(rpc), config: { apiKey: TOKEN } }) as Stats;
    assert.deepEqual(d.stats!.map((s) => s.value), ['1/1', '1', '0.50', '2 d'], rpc ? 'JSON-RPC' : 'REST');
    assert.equal(d.items![1].title.replace(/\s+/g, ' '), 'Pool tank is old');
  }
  await assert.rejects(ADAPTERS.truenas.fetch({ id: 1, type: 'truenas', name: 'nas', url: 'http://127.0.0.1:1', config: { apiKey: TOKEN } }), /https/);
});

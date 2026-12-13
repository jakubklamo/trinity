// Things a widget can ask the service to do. Operators only; every call is audited.
import { http, jsonBody } from '../http.ts';
import type { Integration } from './adapters.ts';

export interface ActionDef { id: string; label: string; confirm?: string; param?: 'entity' }
interface Actions { list: ActionDef[]; run(i: Integration, id: string, param?: string): Promise<void> }

const base = (u: string) => u.replace(/\/+$/, '');
const ok = async (p: Promise<{ status: number; text: string }>, what: string) => {
  const r = await p;
  if (r.status >= 400) throw new Error(`${what}: HTTP ${r.status} ${r.text.slice(0, 120)}`);
  return r;
};

async function qbit(i: Integration, path: string, body: string) {
  const u = base(i.url);
  const login = await http(`${u}/api/v2/auth/login`, { method: 'POST', headers: { Referer: u, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: i.config.username ?? '', password: i.config.password ?? '' }).toString() });
  const sid = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find((x) => /^(SID|QBT_SID)/i.test(x))?.split(';')[0];
  const call = (p: string) => http(`${u}${p}`, { method: 'POST', headers: { Referer: u, 'content-type': 'application/x-www-form-urlencoded', ...(sid ? { Cookie: sid } : {}) }, body });
  let r = await call(path);
  // qBittorrent 5 renamed pause/resume to stop/start
  if (r.status === 404 && /\/(stop|start)$/.test(path)) r = await call(path.replace(/stop$/, 'pause').replace(/start$/, 'resume'));
  if (r.status >= 400) throw new Error(`qBittorrent: HTTP ${r.status}`);
}

async function transmission(i: Integration, method: string) {
  const u = `${base(i.url)}${/\/transmission\/rpc$/.test(i.url) ? '' : '/transmission/rpc'}`;
  const auth: Record<string, string> = i.config.username ? { Authorization: `Basic ${Buffer.from(`${i.config.username}:${i.config.password ?? ''}`).toString('base64')}` } : {};
  let r = await http(u, { method: 'POST', ...jsonBody({ method }), headers: { 'content-type': 'application/json', ...auth } });
  if (r.status === 409) r = await http(u, { method: 'POST', ...jsonBody({ method }), headers: { 'content-type': 'application/json', ...auth, 'X-Transmission-Session-Id': String(r.headers['x-transmission-session-id'] ?? '') } });
  if (r.status >= 400) throw new Error(`Transmission: HTTP ${r.status}`);
}

async function deluge(i: Integration, method: string) {
  const u = `${base(i.url)}/json`;
  const l = await http(u, { method: 'POST', ...jsonBody({ method: 'auth.login', params: [i.config.password ?? ''], id: 1 }) });
  const cookie = ([] as string[]).concat(l.headers['set-cookie'] ?? []).find((x) => x.startsWith('_session_id'))?.split(';')[0];
  await ok(http(u, { method: 'POST', ...jsonBody({ method, params: [], id: 2 }), headers: { 'content-type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } }), 'Deluge');
}

async function pihole(i: Integration, enable: boolean) {
  const u = base(i.url).replace(/\/admin$/, '');
  const a = await http(`${u}/api/auth`, { method: 'POST', ...jsonBody({ password: i.config.password ?? '' }) });
  if (a.status !== 404) {
    const sid = a.json<{ session?: { sid?: string } }>().session?.sid ?? '';
    await ok(http(`${u}/api/dns/blocking`, { method: 'POST', ...jsonBody(enable ? { blocking: true } : { blocking: false, timer: 300 }), headers: { 'content-type': 'application/json', 'X-FTL-SID': sid } }), 'Pi-hole');
    return;
  }
  await ok(http(`${u}/admin/api.php?${enable ? 'enable' : 'disable=300'}&auth=${encodeURIComponent(i.config.password ?? '')}`), 'Pi-hole');
}

async function adguard(i: Integration, enable: boolean) {
  const auth: Record<string, string> = i.config.username ? { Authorization: `Basic ${Buffer.from(`${i.config.username}:${i.config.password ?? ''}`).toString('base64')}` } : {};
  await ok(http(`${base(i.url)}/control/protection`, { method: 'POST', ...jsonBody(enable ? { enabled: true } : { enabled: false, duration: 300_000 }), headers: { 'content-type': 'application/json', ...auth } }), 'AdGuard Home');
}

const arrCommand = (ver: 'v1' | 'v3', missing: string) => ({
  list: [{ id: 'rss', label: 'RSS sync now' }, { id: 'missing', label: 'Search for all missing', confirm: 'Search every indexer for all missing items? This can take a while.' }],
  run: async (i: Integration, id: string) => {
    await ok(http(`${base(i.url)}/api/${ver}/command`, { method: 'POST', ...jsonBody({ name: id === 'rss' ? 'RssSync' : missing }), headers: { 'content-type': 'application/json', 'X-Api-Key': i.config.apiKey } }), 'Command');
  },
});

export const ACTIONS: Record<string, Actions> = {
  qbittorrent: {
    list: [{ id: 'pause', label: 'Pause all' }, { id: 'resume', label: 'Resume all' }, { id: 'altspeed', label: 'Toggle alternative speed limits' }],
    run: (i, id) => (id === 'altspeed' ? qbit(i, '/api/v2/transfer/toggleSpeedLimitsMode', '') : qbit(i, `/api/v2/torrents/${id === 'pause' ? 'stop' : 'start'}`, 'hashes=all')),
  },
  transmission: { list: [{ id: 'pause', label: 'Pause all' }, { id: 'resume', label: 'Resume all' }], run: (i, id) => transmission(i, id === 'pause' ? 'torrent-stop' : 'torrent-start') },
  deluge: { list: [{ id: 'pause', label: 'Pause all' }, { id: 'resume', label: 'Resume all' }], run: (i, id) => deluge(i, id === 'pause' ? 'core.pause_session' : 'core.resume_session') },
  sabnzbd: {
    list: [{ id: 'pause', label: 'Pause queue' }, { id: 'resume', label: 'Resume queue' }],
    run: async (i, id) => { await ok(http(`${base(i.url)}/api?mode=${id}&output=json&apikey=${encodeURIComponent(i.config.apiKey)}`), 'SABnzbd'); },
  },
  pihole: { list: [{ id: 'disable', label: 'Pause blocking for 5 minutes' }, { id: 'enable', label: 'Resume blocking' }], run: (i, id) => pihole(i, id === 'enable') },
  adguard: { list: [{ id: 'disable', label: 'Pause protection for 5 minutes' }, { id: 'enable', label: 'Resume protection' }], run: (i, id) => adguard(i, id === 'enable') },
  sonarr: arrCommand('v3', 'MissingEpisodeSearch'),
  radarr: arrCommand('v3', 'MissingMoviesSearch'),
  lidarr: arrCommand('v1', 'MissingAlbumSearch'),
  readarr: arrCommand('v1', 'MissingBookSearch'),
  prowlarr: {
    list: [{ id: 'test', label: 'Test all indexers' }],
    run: async (i) => { await ok(http(`${base(i.url)}/api/v1/indexer/testall`, { method: 'POST', headers: { 'X-Api-Key': i.config.apiKey } }), 'Prowlarr'); },
  },
  homeassistant: {
    list: [{ id: 'toggle', label: 'Toggle', param: 'entity' }],
    run: async (i, _id, entity) => {
      if (!entity || !/^[a-z_]+\.[a-z0-9_]+$/.test(entity)) throw new Error('Unknown entity');
      const allowed = (i.config.entities ?? '').split(/[\s,]+/);
      if (!allowed.includes(entity)) throw new Error('Only entities listed in the integration can be toggled');
      await ok(http(`${base(i.url)}/api/services/homeassistant/toggle`, { method: 'POST', ...jsonBody({ entity_id: entity }), headers: { 'content-type': 'application/json', Authorization: `Bearer ${i.config.token}` } }), 'Home Assistant');
    },
  },
};

// More integrations. Each one reaches the service by URL, so it can live on any server.
import { createHash, randomBytes } from 'node:crypto';
import { http, jsonBody, type HttpResponse } from '../http.ts';
import type { Adapter, Integration, Downloads, Media, Arr } from './adapters.ts';

export const base = (u: string) => u.replace(/\/+$/, '');
export const need = (r: HttpResponse, what: string) => {
  if (r.status === 401 || r.status === 403) throw new Error(`${what}: not authorised (check the credentials)`);
  if (r.status >= 400) throw new Error(`${what}: HTTP ${r.status}`);
  return r;
};
const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
/** Integration id to its cookie, token or session id; shared by all adapters so changing the credentials forgets it. */
export const sessions = new Map<number, string>();

/** Generic widget payload: stat cards plus an optional list. */
export interface Stats {
  stats?: { label: string; value: string; hint?: string }[];
  items?: { title: string; subtitle?: string; state?: 'ok' | 'warn' | 'error' | 'info' | 'off'; progress?: number; right?: string }[];
}
export const fmtBytes = (n: number) => {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
};
export const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

// ---------- *arr v1 (Lidarr, Readarr) ----------
async function arrV1(i: Integration, kind: 'lidarr' | 'readarr'): Promise<Arr> {
  const u = `${base(i.url)}/api/v1`;
  const headers = { 'X-Api-Key': i.config.apiKey };
  const inc = kind === 'lidarr' ? 'includeArtist=true&includeAlbum=true' : 'includeAuthor=true&includeBook=true';
  const q = need(await http(`${u}/queue?pageSize=20&${inc}`, { headers }), kind).json<{ records: { title: string; size: number; sizeleft: number; status: string; timeleft?: string; artist?: { artistName: string }; album?: { title: string }; author?: { authorName: string }; book?: { title: string } }[] }>();
  const start = new Date(), end = new Date(Date.now() + 30 * 86_400_000);
  const cal = need(await http(`${u}/calendar?start=${start.toISOString()}&end=${end.toISOString()}&${kind === 'lidarr' ? 'includeArtist=true' : 'includeAuthor=true'}`, { headers }), kind)
    .json<{ title: string; releaseDate?: string; artist?: { artistName: string }; author?: { authorName: string }; statistics?: { trackFileCount?: number; bookFileCount?: number } }[]>();
  return {
    queue: q.records.map((r) => ({
      title: r.artist ? `${r.artist.artistName} - ${r.album?.title ?? r.title}` : r.author ? `${r.author.authorName} - ${r.book?.title ?? r.title}` : r.title,
      progress: r.size ? 1 - r.sizeleft / r.size : 0, status: r.status, timeleft: r.timeleft,
    })),
    upcoming: cal.slice(0, 15).map((c) => ({ title: c.artist?.artistName ?? c.author?.authorName ?? c.title, subtitle: c.artist || c.author ? c.title : undefined, date: c.releaseDate ?? '', hasFile: !!(c.statistics?.trackFileCount || c.statistics?.bookFileCount) })),
  };
}

async function prowlarr(i: Integration): Promise<Stats> {
  const u = `${base(i.url)}/api/v1`;
  const headers = { 'X-Api-Key': i.config.apiKey };
  const idx = need(await http(`${u}/indexer`, { headers }), 'Prowlarr').json<{ id: number; name: string; enable: boolean }[]>();
  const st = need(await http(`${u}/indexerstats`, { headers }), 'Prowlarr').json<{ indexers: { indexerId: number; indexerName: string; numberOfQueries: number; numberOfGrabs: number; numberOfFailedQueries: number }[] }>().indexers;
  const sum = (k: 'numberOfQueries' | 'numberOfGrabs' | 'numberOfFailedQueries') => st.reduce((n, x) => n + (x[k] ?? 0), 0);
  return {
    stats: [{ label: 'Indexers', value: `${idx.filter((x) => x.enable).length}/${idx.length}` }, { label: 'Queries', value: sum('numberOfQueries').toLocaleString() }, { label: 'Grabs', value: sum('numberOfGrabs').toLocaleString() }, { label: 'Failed', value: sum('numberOfFailedQueries').toLocaleString() }],
    items: st.sort((a, b) => b.numberOfGrabs - a.numberOfGrabs).slice(0, 8).map((x) => ({ title: x.indexerName, right: `${x.numberOfGrabs} grabs`, state: x.numberOfFailedQueries > x.numberOfQueries / 2 ? 'warn' : 'ok' })),
  };
}

// ---------- download clients ----------
async function sabnzbd(i: Integration): Promise<Downloads> {
  const r = need(await http(`${base(i.url)}/api?mode=queue&output=json&limit=12&apikey=${encodeURIComponent(i.config.apiKey)}`), 'SABnzbd');
  const q = r.json<{ queue?: { kbpersec: string; status: string; noofslots_total?: number; paused: boolean; slots: { filename: string; percentage: string; timeleft: string; status: string }[] }; error?: string }>();
  if (!q.queue) throw new Error(`SABnzbd: ${q.error ?? 'unexpected response'}`);
  const toSec = (t: string) => t.split(':').reverse().reduce((s, v, k) => s + Number(v) * 60 ** k, 0);
  const items = q.queue.slots.map((s) => ({ name: s.filename, progress: Number(s.percentage) / 100, state: s.status.toLowerCase(), down: 0, up: 0, eta: toSec(s.timeleft), size: 0 }));
  return {
    down: Number(q.queue.kbpersec) * 1024, up: 0,
    counts: { downloading: items.filter((x) => x.state === 'downloading').length, seeding: 0, queued: items.filter((x) => x.state === 'queued').length, paused: q.queue.paused ? items.length : items.filter((x) => x.state === 'paused').length, total: q.queue.noofslots_total ?? items.length },
    items,
  };
}

async function deluge(i: Integration): Promise<Downloads> {
  const u = `${base(i.url)}/json`;
  let id = 1;
  const rpc = async (method: string, params: unknown[]) => {
    const cookie = sessions.get(i.id);
    const r = await http(u, { method: 'POST', ...jsonBody({ method, params, id: id++ }), headers: { 'content-type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } });
    const c = ([] as string[]).concat(r.headers['set-cookie'] ?? []).find((x) => x.startsWith('_session_id'));
    if (c) sessions.set(i.id, c.split(';')[0]);
    return need(r, 'Deluge').json<{ result: unknown; error: { message: string } | null }>();
  };
  let r = await rpc('web.update_ui', [['name', 'progress', 'state', 'download_payload_rate', 'upload_payload_rate', 'eta', 'total_size'], {}]);
  if (r.error) {
    const login = await rpc('auth.login', [i.config.password ?? '']);
    if (!login.result) throw new Error('Deluge: wrong password');
    r = await rpc('web.update_ui', [['name', 'progress', 'state', 'download_payload_rate', 'upload_payload_rate', 'eta', 'total_size'], {}]);
  }
  const res = r.result as { torrents: Record<string, { name: string; progress: number; state: string; download_payload_rate: number; upload_payload_rate: number; eta: number; total_size: number }>; stats: { download_rate: number; upload_rate: number } };
  const all = Object.values(res.torrents ?? {}).map((t) => ({ name: t.name, progress: t.progress / 100, state: t.state.toLowerCase(), down: t.download_payload_rate, up: t.upload_payload_rate, eta: t.eta || -1, size: t.total_size }));
  return {
    down: res.stats?.download_rate ?? 0, up: res.stats?.upload_rate ?? 0,
    counts: { downloading: all.filter((x) => x.state === 'downloading').length, seeding: all.filter((x) => x.state === 'seeding').length, queued: all.filter((x) => x.state === 'queued').length, paused: all.filter((x) => x.state === 'paused').length, total: all.length },
    items: all.filter((x) => x.progress < 1 || x.up > 0).sort((a, b) => b.down - a.down).slice(0, 12),
  };
}

// ---------- media ----------
async function tautulli(i: Integration): Promise<Media> {
  const r = need(await http(`${base(i.url)}/api/v2?apikey=${encodeURIComponent(i.config.apiKey)}&cmd=get_activity`), 'Tautulli');
  const d = r.json<{ response: { result: string; message?: string; data: { sessions: { friendly_name: string; grandparent_title?: string; title: string; parent_media_index?: string; media_index?: string; media_type: string; progress_percent: string; state: string; transcode_decision: string; player: string; product: string; year?: string }[] } } }>().response;
  if (d.result !== 'success') throw new Error(`Tautulli: ${d.message ?? 'error'}`);
  return {
    sessions: d.data.sessions.map((s) => ({
      user: s.friendly_name, title: s.grandparent_title || s.title,
      subtitle: s.media_type === 'episode' ? `S${pad(Number(s.parent_media_index))}E${pad(Number(s.media_index))} · ${s.title}` : s.year,
      progress: Number(s.progress_percent) / 100, paused: s.state === 'paused', transcoding: s.transcode_decision === 'transcode', device: `${s.product} · ${s.player}`, kind: s.media_type,
    })),
  };
}

async function seerr(i: Integration, label: string): Promise<Stats> {
  const u = `${base(i.url)}/api/v1`;
  const headers = { 'X-Api-Key': i.config.apiKey };
  const c = need(await http(`${u}/request/count`, { headers }), label).json<{ total: number; movie: number; tv: number; pending: number; approved: number; processing: number; available: number }>();
  const p = need(await http(`${u}/request?take=8&skip=0&filter=pending&sort=added`, { headers }), label)
    .json<{ results: { type: string; createdAt: string; requestedBy?: { displayName?: string }; media?: { tmdbId?: number } }[] }>();
  return {
    stats: [{ label: 'Pending', value: String(c.pending) }, { label: 'Processing', value: String(c.processing) }, { label: 'Available', value: String(c.available) }, { label: 'Total', value: String(c.total) }],
    items: p.results.map((r) => ({ title: `${r.type === 'tv' ? 'Series' : 'Movie'} request`, subtitle: r.requestedBy?.displayName, right: new Date(r.createdAt).toLocaleDateString(), state: 'warn' as const })),
  };
}

async function immich(i: Integration): Promise<Stats> {
  const headers = { 'x-api-key': i.config.apiKey, Accept: 'application/json' };
  let r = await http(`${base(i.url)}/api/server/statistics`, { headers });
  if (r.status === 404) r = await http(`${base(i.url)}/api/server-info/statistics`, { headers });
  const s = need(r, 'Immich (needs an admin API key)').json<{ photos: number; videos: number; usage: number; usageByUser?: { userName: string; photos: number; videos: number; usage: number }[] }>();
  return {
    stats: [{ label: 'Photos', value: s.photos.toLocaleString() }, { label: 'Videos', value: s.videos.toLocaleString() }, { label: 'Storage', value: fmtBytes(s.usage) }],
    items: (s.usageByUser ?? []).sort((a, b) => b.usage - a.usage).slice(0, 6).map((u) => ({ title: u.userName, right: fmtBytes(u.usage), subtitle: `${u.photos.toLocaleString()} photos · ${u.videos.toLocaleString()} videos` })),
  };
}

// ---------- home & infra ----------
async function homeassistant(i: Integration): Promise<Stats> {
  const headers = { Authorization: `Bearer ${i.config.token}` };
  const ids = (i.config.entities ?? '').split(/[\s,]+/).filter(Boolean).slice(0, 20);
  if (!ids.length) {
    const r = need(await http(`${base(i.url)}/api/`, { headers }), 'Home Assistant').json<{ message: string }>();
    return { stats: [{ label: 'Status', value: r.message ?? 'running' }], items: [{ title: 'Add entity IDs in the integration settings to show them here', state: 'info' }] };
  }
  const items = await Promise.all(ids.map(async (id) => {
    const r = await http(`${base(i.url)}/api/states/${encodeURIComponent(id)}`, { headers });
    if (r.status === 404) return { title: id, right: 'not found', state: 'off' as const };
    const s = need(r, 'Home Assistant').json<{ state: string; attributes: { friendly_name?: string; unit_of_measurement?: string } }>();
    const on = ['on', 'open', 'home', 'playing', 'unlocked'].includes(s.state);
    const unavailable = ['unavailable', 'unknown'].includes(s.state);
    return { title: s.attributes.friendly_name ?? id, subtitle: id, right: `${s.state}${s.attributes.unit_of_measurement ? ` ${s.attributes.unit_of_measurement}` : ''}`, state: unavailable ? 'error' as const : on ? 'ok' as const : 'off' as const };
  }));
  return { items };
}

async function proxmox(i: Integration): Promise<Stats> {
  const headers = { Authorization: `PVEAPIToken=${i.config.tokenId}=${i.config.secret}` };
  const nodes = need(await http(`${base(i.url)}/api2/json/nodes`, { headers }), 'Proxmox').json<{ data: { node: string; status: string; cpu: number; mem: number; maxmem: number; uptime: number }[] }>().data;
  const vms = need(await http(`${base(i.url)}/api2/json/cluster/resources?type=vm`, { headers }), 'Proxmox').json<{ data: { name: string; status: string; type: string; node: string; cpu?: number; mem?: number; maxmem?: number }[] }>().data;
  const mem = nodes.reduce((a, n) => ({ used: a.used + (n.mem ?? 0), max: a.max + (n.maxmem ?? 0) }), { used: 0, max: 0 });
  const cpu = nodes.length ? nodes.reduce((a, n) => a + (n.cpu ?? 0), 0) / nodes.length : 0;
  return {
    stats: [{ label: 'Nodes', value: `${nodes.filter((n) => n.status === 'online').length}/${nodes.length}` }, { label: 'Guests', value: `${vms.filter((v) => v.status === 'running').length}/${vms.length}` }, { label: 'CPU', value: pct(cpu) }, { label: 'RAM', value: `${fmtBytes(mem.used)}/${fmtBytes(mem.max)}` }],
    items: vms.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 14).map((v) => ({ title: v.name, subtitle: `${v.type === 'lxc' ? 'LXC' : 'VM'} on ${v.node}`, state: v.status === 'running' ? 'ok' as const : 'off' as const, right: v.status === 'running' && v.maxmem ? fmtBytes(v.mem ?? 0) : v.status })),
  };
}

async function uptimekuma(i: Integration): Promise<Stats> {
  const slug = encodeURIComponent(i.config.slug || 'default');
  const page = need(await http(`${base(i.url)}/api/status-page/${slug}`), 'Uptime Kuma (check the status page slug)').json<{ publicGroupList: { monitorList: { id: number; name: string }[] }[] }>();
  const hb = need(await http(`${base(i.url)}/api/status-page/heartbeat/${slug}`), 'Uptime Kuma').json<{ heartbeatList: Record<string, { status: number; ping: number | null }[]>; uptimeList: Record<string, number> }>();
  const monitors = page.publicGroupList.flatMap((g) => g.monitorList);
  const items = monitors.map((m) => {
    const last = hb.heartbeatList[m.id]?.at(-1);
    const up = hb.uptimeList[`${m.id}_24`];
    return { title: m.name, state: last?.status === 1 ? 'ok' as const : last?.status === 0 ? 'error' as const : last?.status === 3 ? 'info' as const : 'warn' as const, right: [last?.ping != null ? `${last.ping} ms` : null, up != null ? pct(up) : null].filter(Boolean).join(' · ') };
  });
  return { stats: [{ label: 'Up', value: `${items.filter((x) => x.state === 'ok').length}/${items.length}` }, { label: 'Down', value: String(items.filter((x) => x.state === 'error').length) }], items: items.sort((a, b) => (a.state === 'error' ? -1 : b.state === 'error' ? 1 : 0)) };
}

async function glances(i: Integration): Promise<Stats> {
  let v = 4;
  let q = await http(`${base(i.url)}/api/4/quicklook`);
  if (q.status === 404) { v = 3; q = await http(`${base(i.url)}/api/3/quicklook`); }
  const ql = need(q, 'Glances').json<{ cpu: number; mem: number; swap: number; cpu_name?: string }>();
  const fs = need(await http(`${base(i.url)}/api/${v}/fs`), 'Glances').json<{ mnt_point: string; percent: number; used: number; size: number }[]>();
  let load = '';
  try { const l = (await http(`${base(i.url)}/api/${v}/load`)).json<{ min1: number; min5: number; min15: number }>(); load = `${l.min1.toFixed(2)} ${l.min5.toFixed(2)} ${l.min15.toFixed(2)}`; } catch { /* optional */ }
  return {
    stats: [{ label: 'CPU', value: `${ql.cpu.toFixed(0)}%` }, { label: 'RAM', value: `${ql.mem.toFixed(0)}%` }, { label: 'Swap', value: `${ql.swap.toFixed(0)}%` }, ...(load ? [{ label: 'Load', value: load }] : [])],
    items: fs.filter((f) => !/^\/(boot|snap|run|dev)/.test(f.mnt_point)).slice(0, 8).map((f) => ({ title: f.mnt_point, progress: f.percent / 100, right: `${fmtBytes(f.used)}/${fmtBytes(f.size)}`, state: f.percent > 90 ? 'error' as const : f.percent > 75 ? 'warn' as const : 'ok' as const })),
  };
}

/** Anything with a JSON API: pick values by path, e.g. `Temperature = data.sensors.0.value`. */
async function customJson(i: Integration): Promise<Stats> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  for (const line of (i.config.headers ?? '').split('\n')) {
    const [k, ...v] = line.split(':');
    if (k?.trim() && v.length) headers[k.trim()] = v.join(':').trim();
  }
  const r = need(await http(i.url, { headers }), 'Custom API');
  let data: unknown;
  try { data = r.json(); } catch { throw new Error('Custom API: the response is not JSON'); }
  const get = (path: string) => path.split('.').filter(Boolean).reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), data);
  const stats = (i.config.fields ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12).map((l) => {
    const [label, path] = l.includes('=') ? l.split(/=(.*)/s).map((x) => x.trim()) : [l, l];
    const v = get(path);
    return { label, value: v == null ? '-' : typeof v === 'object' ? JSON.stringify(v).slice(0, 40) : String(v) };
  });
  return { stats: stats.length ? stats : [{ label: 'Response', value: JSON.stringify(data).slice(0, 60) }] };
}


// ---------- added later: media, files, home, dev ----------
const ago = (ms: number) => { const m = Math.round((Date.now() - ms) / 60_000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

async function bazarr(i: Integration): Promise<Stats> {
  const b = need(await http(`${base(i.url)}/api/badges`, { headers: { 'X-API-KEY': i.config.apiKey } }), 'Bazarr').json<{ episodes?: number; movies?: number; providers?: number; status?: number }>();
  return { stats: [{ label: 'Episodes missing subs', value: String(b.episodes ?? 0) }, { label: 'Movies missing subs', value: String(b.movies ?? 0) }, { label: 'Providers throttled', value: String(b.providers ?? 0) }, ...(b.status ? [{ label: 'Health issues', value: String(b.status) }] : [])] };
}

async function audiobookshelf(i: Integration): Promise<Stats> {
  const headers = { Authorization: `Bearer ${i.config.apiKey}` };
  const libs = need(await http(`${base(i.url)}/api/libraries`, { headers }), 'Audiobookshelf').json<{ libraries: { id: string; name: string; mediaType: string }[] }>().libraries;
  const stats = await Promise.all(libs.slice(0, 8).map(async (l) => ({ l, s: need(await http(`${base(i.url)}/api/libraries/${l.id}/stats`, { headers }), 'Audiobookshelf').json<{ totalItems?: number; totalDuration?: number; totalSize?: number }>() })));
  const items = stats.reduce((n, x) => n + (x.s.totalItems ?? 0), 0);
  const hours = stats.reduce((n, x) => n + (x.s.totalDuration ?? 0), 0) / 3600;
  return {
    stats: [{ label: 'Items', value: items.toLocaleString() }, { label: 'Listening time', value: `${Math.round(hours).toLocaleString()} h` }, { label: 'Size', value: fmtBytes(stats.reduce((n, x) => n + (x.s.totalSize ?? 0), 0)) }],
    items: stats.map((x) => ({ title: x.l.name, subtitle: x.l.mediaType, right: `${(x.s.totalItems ?? 0).toLocaleString()} items` })),
  };
}

async function navidrome(i: Integration): Promise<Stats> {
  const salt = randomBytes(6).toString('hex');
  const q = `u=${encodeURIComponent(i.config.username ?? '')}&t=${createHash('md5').update((i.config.password ?? '') + salt).digest('hex')}&s=${salt}&v=1.16.1&c=Trinity&f=json`;
  const get = async <T>(m: string) => {
    const r = need(await http(`${base(i.url)}/rest/${m}?${q}`), 'Navidrome').json<{ 'subsonic-response': T & { status: string; error?: { message: string } } }>()['subsonic-response'];
    if (r.status !== 'ok') throw new Error(`Navidrome: ${r.error?.message ?? 'error'}`);
    return r;
  };
  const scan = await get<{ scanStatus: { scanning: boolean; count?: number } }>('getScanStatus');
  const playing = await get<{ nowPlaying?: { entry?: { title: string; artist: string; username: string; playerName?: string }[] } }>('getNowPlaying');
  return {
    stats: [{ label: 'Songs', value: (scan.scanStatus.count ?? 0).toLocaleString() }, { label: 'Library', value: scan.scanStatus.scanning ? 'scanning…' : 'idle' }, { label: 'Playing now', value: String(playing.nowPlaying?.entry?.length ?? 0) }],
    items: (playing.nowPlaying?.entry ?? []).slice(0, 6).map((e) => ({ title: e.title, subtitle: e.artist, right: e.username, state: 'info' as const })),
  };
}

async function paperless(i: Integration): Promise<Stats> {
  const s = need(await http(`${base(i.url)}/api/statistics/`, { headers: { Authorization: `Token ${i.config.apiKey}`, Accept: 'application/json' } }), 'Paperless-ngx')
    .json<{ documents_total?: number; documents_inbox?: number | null; tag_count?: number; correspondent_count?: number; document_type_count?: number }>();
  return { stats: [{ label: 'Documents', value: (s.documents_total ?? 0).toLocaleString() }, { label: 'Inbox', value: String(s.documents_inbox ?? 0) }, { label: 'Correspondents', value: String(s.correspondent_count ?? 0) }, { label: 'Tags', value: String(s.tag_count ?? 0) }] };
}

async function nextcloud(i: Integration): Promise<Stats> {
  const headers: Record<string, string> = { 'OCS-APIRequest': 'true', Accept: 'application/json' };
  if (i.config.token) headers['NC-Token'] = i.config.token;
  else headers.Authorization = `Basic ${Buffer.from(`${i.config.username ?? ''}:${i.config.password ?? ''}`).toString('base64')}`;
  const d = need(await http(`${base(i.url)}/ocs/v2.php/apps/serverinfo/api/v1/info?format=json`, { headers }), 'Nextcloud (needs an admin or a serverinfo token)')
    .json<{ ocs: { data: { nextcloud: { system: { version?: string; freespace?: number; cpuload?: number[]; mem_total?: number; mem_free?: number }; storage: { num_users?: number; num_files?: number } }; activeUsers?: { last5minutes?: number; last24hours?: number } } } }>().ocs.data;
  const sys = d.nextcloud.system;
  return {
    stats: [{ label: 'Files', value: (d.nextcloud.storage.num_files ?? 0).toLocaleString() }, { label: 'Users', value: String(d.nextcloud.storage.num_users ?? 0) }, { label: 'Active 24 h', value: String(d.activeUsers?.last24hours ?? 0) }, { label: 'Free space', value: fmtBytes(sys.freespace ?? 0) }],
    items: sys.version ? [{ title: `Nextcloud ${sys.version}`, right: sys.cpuload ? `load ${sys.cpuload[0]?.toFixed(2)}` : undefined }] : [],
  };
}

async function syncthing(i: Integration): Promise<Stats> {
  const headers = { 'X-API-Key': i.config.apiKey };
  const get = async <T>(p: string) => need(await http(`${base(i.url)}/rest/${p}`, { headers }), 'Syncthing').json<T>();
  const [conns, devices, folders] = await Promise.all([
    get<{ connections: Record<string, { connected: boolean }> }>('system/connections'),
    get<{ deviceID: string; name: string }[]>('config/devices'), get<{ id: string; label: string; paused: boolean }[]>('config/folders'),
  ]);
  const status = await Promise.all(folders.slice(0, 8).map(async (f) => ({ f, s: await get<{ state: string; needBytes: number; globalBytes: number; errors?: number }>(`db/status?folder=${encodeURIComponent(f.id)}`).catch(() => null) })));
  const online = Object.values(conns.connections).filter((c) => c.connected).length;
  return {
    stats: [{ label: 'Devices online', value: `${online}/${Math.max(0, devices.length - 1)}` }, { label: 'Folders', value: String(folders.length) }],
    items: status.map(({ f, s }) => ({
      title: f.label || f.id, subtitle: f.paused ? 'paused' : s?.state, progress: s?.globalBytes ? 1 - s.needBytes / s.globalBytes : 1,
      state: f.paused ? 'off' as const : !s ? 'warn' as const : s.errors ? 'error' as const : s.state === 'idle' ? 'ok' as const : 'info' as const,
      right: s ? fmtBytes(s.globalBytes) : undefined,
    })),
  };
}

async function frigate(i: Integration): Promise<Stats> {
  const s = need(await http(`${base(i.url)}/api/stats`), 'Frigate').json<{ cameras?: Record<string, { camera_fps?: number; detection_fps?: number; process_fps?: number }>; service?: { uptime?: number; version?: string } }>();
  const cams = Object.entries(s.cameras ?? {});
  return {
    stats: [{ label: 'Cameras', value: `${cams.filter(([, c]) => (c.camera_fps ?? 0) > 0).length}/${cams.length} live` }, { label: 'Detections/s', value: cams.reduce((n, [, c]) => n + (c.detection_fps ?? 0), 0).toFixed(1) }, ...(s.service?.version ? [{ label: 'Version', value: s.service.version }] : [])],
    items: cams.map(([name, c]) => ({ title: name, right: `${(c.camera_fps ?? 0).toFixed(0)} fps`, state: (c.camera_fps ?? 0) > 0 ? 'ok' as const : 'error' as const })),
  };
}

async function linkding(i: Integration): Promise<Stats> {
  const r = need(await http(`${base(i.url)}/api/bookmarks/?limit=6`, { headers: { Authorization: `Token ${i.config.apiKey}` } }), 'Linkding')
    .json<{ count: number; results: { title?: string; website_title?: string; url: string; date_added: string; unread?: boolean }[] }>();
  return {
    stats: [{ label: 'Bookmarks', value: r.count.toLocaleString() }],
    items: r.results.map((b) => ({ title: b.title || b.website_title || b.url, subtitle: b.url.replace(/^https?:\/\//, ''), right: ago(Date.parse(b.date_added)), state: b.unread ? 'info' as const : undefined })),
  };
}

async function changedetection(i: Integration): Promise<Stats> {
  const w = need(await http(`${base(i.url)}/api/v1/watch`, { headers: { 'x-api-key': i.config.apiKey } }), 'changedetection.io')
    .json<Record<string, { title?: string; url: string; last_changed?: number; viewed?: boolean; last_error?: string | false }>>();
  const list = Object.values(w);
  const fresh = list.filter((x) => x.viewed === false);
  return {
    stats: [{ label: 'Watches', value: String(list.length) }, { label: 'Unseen changes', value: String(fresh.length) }, { label: 'Errors', value: String(list.filter((x) => x.last_error).length) }],
    items: list.filter((x) => x.last_changed).sort((a, b) => (b.last_changed ?? 0) - (a.last_changed ?? 0)).slice(0, 6)
      .map((x) => ({ title: x.title || x.url.replace(/^https?:\/\//, ''), right: ago((x.last_changed ?? 0) * 1000), state: x.last_error ? 'error' as const : x.viewed === false ? 'info' as const : 'ok' as const })),
  };
}

async function scrutiny(i: Integration): Promise<Stats> {
  const d = need(await http(`${base(i.url)}/api/summary`), 'Scrutiny').json<{ data: { summary: Record<string, { device: { device_name?: string; model_name?: string; device_status?: number; capacity?: number }; smart?: { temp?: number; power_on_hours?: number } }> } }>().data.summary;
  const disks = Object.values(d);
  const failed = disks.filter((x) => (x.device.device_status ?? 0) !== 0);
  return {
    stats: [{ label: 'Disks', value: String(disks.length) }, { label: 'Failing', value: String(failed.length) }, { label: 'Hottest', value: `${Math.max(0, ...disks.map((x) => x.smart?.temp ?? 0))} °C` }],
    items: disks.map((x) => ({ title: x.device.device_name ?? '?', subtitle: x.device.model_name, right: `${x.smart?.temp ?? '-'} °C · ${fmtBytes(x.device.capacity ?? 0)}`, state: (x.device.device_status ?? 0) !== 0 ? 'error' as const : 'ok' as const })),
  };
}

async function forgejo(i: Integration): Promise<Stats> {
  const headers: Record<string, string> = i.config.apiKey ? { Authorization: `token ${i.config.apiKey}` } : {};
  const v = need(await http(`${base(i.url)}/api/v1/version`), 'Forgejo/Gitea').json<{ version: string }>();
  const repos = need(await http(`${base(i.url)}/api/v1/repos/search?sort=updated&order=desc&limit=6`, { headers }), 'Forgejo/Gitea');
  const total = Number(repos.headers['x-total-count'] ?? 0);
  const data = repos.json<{ data: { full_name: string; updated_at: string; open_issues_count?: number; private?: boolean }[] }>().data;
  let unread = 0;
  if (i.config.apiKey) { try { unread = (await http(`${base(i.url)}/api/v1/notifications/new`, { headers })).json<{ new: number }>().new; } catch { /* optional */ } }
  return {
    stats: [{ label: 'Repositories', value: String(total || data.length) }, ...(i.config.apiKey ? [{ label: 'Notifications', value: String(unread) }] : []), { label: 'Version', value: v.version.split('+')[0] }],
    items: data.map((r) => ({ title: r.full_name, right: ago(Date.parse(r.updated_at)), subtitle: r.open_issues_count ? `${r.open_issues_count} open issues` : undefined, state: r.private ? 'off' as const : undefined })),
  };
}


// ---------- batch 3: downloads, monitoring, network, home ----------
const basic = (i: Integration) => (i.config.username || i.config.password ? { Authorization: `Basic ${Buffer.from(`${i.config.username ?? ''}:${i.config.password ?? ''}`).toString('base64')}` } : {}) as Record<string, string>;

async function nzbget(i: Integration): Promise<Downloads> {
  const call = async <T>(method: string) => need(await http(`${base(i.url)}/jsonrpc`, { method: 'POST', headers: { ...basic(i), 'content-type': 'application/json' }, body: JSON.stringify({ method, params: [], id: 1 }) }), 'NZBGet').json<{ result: T }>().result;
  const st = await call<{ DownloadRate: number; DownloadPaused: boolean; RemainingSizeMB: number }>('status');
  const groups = await call<{ NZBName: string; FileSizeMB: number; RemainingSizeMB: number; Status: string }[]>('listgroups');
  const items = groups.slice(0, 12).map((g) => ({ name: g.NZBName, progress: g.FileSizeMB ? 1 - g.RemainingSizeMB / g.FileSizeMB : 0, state: g.Status.toLowerCase(), down: 0, up: 0, eta: st.DownloadRate ? Math.round((g.RemainingSizeMB * 1048576) / st.DownloadRate) : 0, size: g.FileSizeMB * 1048576 }));
  return {
    down: st.DownloadRate, up: 0, items,
    counts: { downloading: items.filter((x) => x.state === 'downloading').length, seeding: 0, queued: items.filter((x) => x.state === 'queued').length, paused: st.DownloadPaused ? items.length : items.filter((x) => x.state.startsWith('paused')).length, total: groups.length },
  };
}

async function gotify(i: Integration): Promise<Stats> {
  const r = need(await http(`${base(i.url)}/message?limit=6`, { headers: { 'X-Gotify-Key': i.config.apiKey } }), 'Gotify').json<{ messages: { title: string; message: string; date: string; priority: number }[]; paging: { size: number } }>();
  return {
    stats: [{ label: 'Messages', value: String(r.paging?.size ?? r.messages.length) }],
    items: r.messages.map((m) => ({ title: m.title || m.message.slice(0, 60), subtitle: m.title ? m.message.slice(0, 80) : undefined, right: ago(Date.parse(m.date)), state: m.priority >= 8 ? 'error' as const : m.priority >= 5 ? 'warn' as const : 'info' as const })),
  };
}

async function komga(i: Integration): Promise<Stats> {
  const get = async <T>(p: string) => need(await http(`${base(i.url)}/api/v1/${p}`, { headers: basic(i) }), 'Komga').json<T>();
  const [libs, series, books] = await Promise.all([get<{ id: string; name: string }[]>('libraries'), get<{ totalElements: number }>('series?size=1'), get<{ totalElements: number }>('books?size=1')]);
  const recent = await get<{ content: { metadata: { title: string }; seriesTitle: string; created: string }[] }>('books/latest?size=5').catch(() => ({ content: [] }));
  return {
    stats: [{ label: 'Libraries', value: String(libs.length) }, { label: 'Series', value: series.totalElements.toLocaleString() }, { label: 'Books', value: books.totalElements.toLocaleString() }],
    items: recent.content.map((b) => ({ title: b.metadata.title, subtitle: b.seriesTitle, right: ago(Date.parse(b.created)) })),
  };
}

async function netdata(i: Integration): Promise<Stats> {
  const info = need(await http(`${base(i.url)}/api/v1/info`), 'Netdata').json<{ version?: string; alarms?: { normal?: number; warning?: number; critical?: number }; os_name?: string; cores_total?: string | number }>();
  const a = info.alarms ?? {};
  let alarms: { name: string; status: string; chart: string }[] = [];
  try {
    const r = (await http(`${base(i.url)}/api/v1/alarms`)).json<{ alarms: Record<string, { name: string; status: string; chart: string }> }>();
    alarms = Object.values(r.alarms ?? {}).filter((x) => x.status === 'WARNING' || x.status === 'CRITICAL');
  } catch { /* optional */ }
  return {
    stats: [{ label: 'Critical', value: String(a.critical ?? 0) }, { label: 'Warning', value: String(a.warning ?? 0) }, { label: 'OK', value: String(a.normal ?? 0) }],
    items: alarms.slice(0, 8).map((x) => ({ title: x.name, subtitle: x.chart, state: x.status === 'CRITICAL' ? 'error' as const : 'warn' as const })),
  };
}

async function traefik(i: Integration): Promise<Stats> {
  const o = need(await http(`${base(i.url)}/api/overview`, { headers: basic(i) }), 'Traefik').json<Record<'http' | 'tcp' | 'udp', Record<'routers' | 'services' | 'middlewares', { total: number; warnings: number; errors: number } | undefined> | undefined>>();
  const h = (o.http ?? {}) as Record<string, { total: number; warnings: number; errors: number } | undefined>;
  const n = (k: string) => h[k] ?? { total: 0, warnings: 0, errors: 0 };
  const errors = ['routers', 'services', 'middlewares'].reduce((x, k) => x + n(k).errors, 0);
  const warnings = ['routers', 'services', 'middlewares'].reduce((x, k) => x + n(k).warnings, 0);
  return {
    stats: [{ label: 'Routers', value: String(n('routers').total) }, { label: 'Services', value: String(n('services').total) }, { label: 'Middlewares', value: String(n('middlewares').total) }, { label: 'Problems', value: String(errors + warnings) }],
  };
}

async function healthchecks(i: Integration): Promise<Stats> {
  const r = need(await http(`${base(i.url)}/api/v3/checks/`, { headers: { 'X-Api-Key': i.config.apiKey } }), 'Healthchecks').json<{ checks: { name: string; status: string; last_ping: string | null }[] }>();
  const by = (s: string) => r.checks.filter((c) => c.status === s).length;
  return {
    stats: [{ label: 'Up', value: String(by('up') + by('grace')) }, { label: 'Down', value: String(by('down')) }, { label: 'Paused / new', value: String(by('paused') + by('new')) }],
    items: r.checks.sort((a, b) => Number(b.status === 'down') - Number(a.status === 'down')).slice(0, 10).map((c) => ({ title: c.name, right: c.last_ping ? ago(Date.parse(c.last_ping)) : 'never', state: c.status === 'down' ? 'error' as const : c.status === 'grace' ? 'warn' as const : c.status === 'up' ? 'ok' as const : 'off' as const })),
  };
}

async function technitium(i: Integration): Promise<Stats> {
  const r = need(await http(`${base(i.url)}/api/dashboard/stats/get?token=${encodeURIComponent(i.config.apiKey)}&type=LastDay`), 'Technitium').json<{ status: string; errorMessage?: string; response?: { stats: { totalQueries: number; totalBlocked: number; totalClients: number; zones: number; blockListZones: number } } }>();
  if (r.status !== 'ok' || !r.response) throw new Error(`Technitium: ${r.errorMessage ?? r.status}`);
  const st = r.response.stats;
  return { stats: [{ label: 'Queries 24 h', value: st.totalQueries.toLocaleString() }, { label: 'Blocked', value: st.totalQueries ? pct(st.totalBlocked / st.totalQueries) : '0%' }, { label: 'Clients', value: String(st.totalClients) }, { label: 'Blocklist zones', value: st.blockListZones.toLocaleString() }] };
}

async function pbs(i: Integration): Promise<Stats> {
  const headers = { Authorization: `PBSAPIToken=${i.config.tokenId}:${i.config.secret}` };
  const stores = need(await http(`${base(i.url)}/api2/json/status/datastore-usage`, { headers }), 'Proxmox Backup Server').json<{ data: { store: string; total?: number; used?: number; avail?: number; error?: string }[] }>().data;
  const used = stores.reduce((n, d) => n + (d.used ?? 0), 0), total = stores.reduce((n, d) => n + (d.total ?? 0), 0);
  return {
    stats: [{ label: 'Datastores', value: String(stores.length) }, { label: 'Used', value: `${fmtBytes(used)}/${fmtBytes(total)}` }],
    items: stores.map((d) => ({ title: d.store, progress: d.total ? (d.used ?? 0) / d.total : 0, right: d.error ? d.error.slice(0, 40) : `${fmtBytes(d.used ?? 0)}/${fmtBytes(d.total ?? 0)}`, state: d.error ? 'error' as const : d.total && (d.used ?? 0) / d.total > 0.9 ? 'warn' as const : 'ok' as const })),
  };
}

async function octoprint(i: Integration): Promise<Stats> {
  const headers = { 'X-Api-Key': i.config.apiKey };
  const job = need(await http(`${base(i.url)}/api/job`, { headers }), 'OctoPrint').json<{ state: string; job?: { file?: { name?: string | null } }; progress?: { completion?: number | null; printTimeLeft?: number | null } }>();
  let temps = '';
  try { const p = (await http(`${base(i.url)}/api/printer`, { headers })).json<{ temperature?: { tool0?: { actual: number }; bed?: { actual: number } } }>(); temps = `${Math.round(p.temperature?.tool0?.actual ?? 0)}° / ${Math.round(p.temperature?.bed?.actual ?? 0)}°`; } catch { /* printer offline */ }
  const left = job.progress?.printTimeLeft;
  return {
    stats: [{ label: 'State', value: job.state }, ...(job.progress?.completion != null ? [{ label: 'Progress', value: `${job.progress.completion.toFixed(0)}%` }] : []), ...(left ? [{ label: 'Time left', value: `${Math.floor(left / 3600)}h ${Math.round((left % 3600) / 60)}m` }] : []), ...(temps ? [{ label: 'Nozzle / bed', value: temps }] : [])],
    items: job.job?.file?.name ? [{ title: job.job.file.name, progress: (job.progress?.completion ?? 0) / 100, state: /print/i.test(job.state) ? 'info' as const : 'ok' as const }] : [],
  };
}

const apiKey = (help: string) => [{ key: 'apiKey', label: 'API key', type: 'password' as const, required: true, help }];

async function ollama(i: Integration): Promise<Stats> {
  const get = async <T>(p: string) => need(await http(`${base(i.url)}/api/${p}`), 'Ollama').json<T>();
  const [tags, ps] = await Promise.all([get<{ models: { name: string; size: number }[] }>('tags'), get<{ models: { name: string; size_vram?: number }[] }>('ps').catch(() => ({ models: [] }))]);
  const running = new Set(ps.models.map((m) => m.name));
  return {
    stats: [{ label: 'Models', value: String(tags.models.length) }, { label: 'Loaded', value: String(ps.models.length) }, { label: 'On disk', value: fmtBytes(tags.models.reduce((n, m) => n + m.size, 0)) }],
    items: tags.models.slice(0, 8).map((m) => ({ title: m.name, right: fmtBytes(m.size), state: running.has(m.name) ? 'ok' as const : 'off' as const })),
  };
}

async function grafana(i: Integration): Promise<Stats> {
  const h = { Authorization: `Bearer ${i.config.apiKey}` };
  const [dash, alerts] = await Promise.all([
    http(`${base(i.url)}/api/search?type=dash-db&limit=5000`, { headers: h }).then((r) => need(r, 'Grafana').json<unknown[]>()),
    http(`${base(i.url)}/api/alertmanager/grafana/api/v2/alerts?active=true&silenced=false&inhibited=false`, { headers: h }).then((r) => (r.status === 200 ? r.json<{ labels: Record<string, string>; startsAt: string }[]>() : [])),
  ]);
  return {
    stats: [{ label: 'Dashboards', value: String(dash.length) }, { label: 'Firing alerts', value: String(alerts.length) }],
    items: alerts.slice(0, 6).map((a) => ({ title: a.labels.alertname ?? 'Alert', subtitle: a.labels.instance ?? a.labels.grafana_folder, right: ago(Date.parse(a.startsAt)), state: 'error' as const })),
  };
}

async function prometheus(i: Integration): Promise<Stats> {
  const r = need(await http(`${base(i.url)}/api/v1/targets?state=active`, { headers: basic(i) }), 'Prometheus').json<{ data: { activeTargets: { health: string; labels: { job?: string; instance?: string }; lastError?: string }[] } }>();
  const t = r.data.activeTargets;
  const down = t.filter((x) => x.health !== 'up');
  return {
    stats: [{ label: 'Targets up', value: `${t.length - down.length}/${t.length}` }, { label: 'Down', value: String(down.length) }],
    items: down.slice(0, 8).map((x) => ({ title: x.labels.instance ?? '?', subtitle: x.lastError || x.labels.job, state: 'error' as const })),
  };
}

/** Beszel runs on PocketBase: sign in, then read the systems it watches. */
async function beszel(i: Integration): Promise<Stats> {
  const login = need(await http(`${base(i.url)}/api/collections/users/auth-with-password`, { method: 'POST', ...jsonBody({ identity: i.config.username, password: i.config.password }) }), 'Beszel').json<{ token: string }>();
  const r = need(await http(`${base(i.url)}/api/collections/systems/records?perPage=50&sort=name`, { headers: { Authorization: login.token } }), 'Beszel')
    .json<{ items: { name: string; status: string; info?: { cpu?: number; mp?: number; dp?: number } }[] }>();
  const up = r.items.filter((s) => s.status === 'up').length;
  return {
    stats: [{ label: 'Systems up', value: `${up}/${r.items.length}` }],
    items: r.items.map((s) => ({ title: s.name, subtitle: s.info ? `CPU ${Math.round(s.info.cpu ?? 0)}% · RAM ${Math.round(s.info.mp ?? 0)}% · disk ${Math.round(s.info.dp ?? 0)}%` : undefined, state: s.status === 'up' ? 'ok' as const : s.status === 'paused' ? 'off' as const : 'error' as const })),
  };
}

async function mealie(i: Integration): Promise<Stats> {
  const h = { Authorization: `Bearer ${i.config.apiKey}` };
  // Mealie 2 counts per household, Mealie 1 per group
  let r = await http(`${base(i.url)}/api/households/statistics`, { headers: h });
  if (r.status === 404) r = await http(`${base(i.url)}/api/groups/statistics`, { headers: h });
  const s = need(r, 'Mealie').json<{ totalRecipes: number; totalUsers: number; totalCategories: number; totalTags: number }>();
  return { stats: [{ label: 'Recipes', value: s.totalRecipes.toLocaleString() }, { label: 'Categories', value: String(s.totalCategories) }, { label: 'Tags', value: String(s.totalTags) }, { label: 'Users', value: String(s.totalUsers) }] };
}

async function vikunja(i: Integration): Promise<Stats> {
  const h = { Authorization: `Bearer ${i.config.apiKey}` };
  const tasks = need(await http(`${base(i.url)}/api/v1/tasks/all?filter=done%3Dfalse&sort_by=due_date&per_page=50`, { headers: h }), 'Vikunja').json<{ title: string; due_date: string; priority: number }[]>() ?? [];
  const due = (t: { due_date: string }) => (t.due_date && !t.due_date.startsWith('0001') ? Date.parse(t.due_date) : 0);
  const late = tasks.filter((t) => due(t) && due(t) < Date.now());
  return {
    stats: [{ label: 'Open tasks', value: String(tasks.length) }, { label: 'Overdue', value: String(late.length) }],
    items: tasks.filter(due).slice(0, 6).map((t) => ({ title: t.title, right: new Date(due(t)).toLocaleDateString(), state: due(t) < Date.now() ? 'error' as const : t.priority >= 3 ? 'warn' as const : 'info' as const })),
  };
}

/** FreshRSS through its Google Reader API (Settings → Authentication → allow API access, then an API password in the profile). */
async function freshrss(i: Integration): Promise<Stats> {
  const api = `${base(i.url)}/api/greader.php`;
  const login = need(await http(`${api}/accounts/ClientLogin?Email=${encodeURIComponent(i.config.username)}&Passwd=${encodeURIComponent(i.config.password)}`), 'FreshRSS').text;
  const auth = /Auth=(.+)/.exec(login)?.[1]?.trim();
  if (!auth) throw new Error('FreshRSS: sign-in refused (use the API password from your profile)');
  const h = { Authorization: `GoogleLogin auth=${auth}` };
  const [unread, subs] = await Promise.all([
    http(`${api}/reader/api/0/unread-count?output=json`, { headers: h }).then((r) => need(r, 'FreshRSS').json<{ max: number; unreadcounts: { id: string; count: number }[] }>()),
    http(`${api}/reader/api/0/subscription/list?output=json`, { headers: h }).then((r) => need(r, 'FreshRSS').json<{ subscriptions: { id: string; title: string }[] }>()),
  ]);
  const total = unread.unreadcounts.find((u) => u.id.endsWith('/state/com.google/reading-list'))?.count ?? unread.unreadcounts.filter((u) => u.id.startsWith('feed/')).reduce((n, u) => n + u.count, 0);
  const names = new Map(subs.subscriptions.map((s) => [s.id, s.title]));
  return {
    stats: [{ label: 'Unread', value: total.toLocaleString() }, { label: 'Feeds', value: String(subs.subscriptions.length) }],
    items: unread.unreadcounts.filter((u) => u.id.startsWith('feed/') && u.count).sort((a, b) => b.count - a.count).slice(0, 6).map((u) => ({ title: names.get(u.id) ?? u.id, right: String(u.count), state: 'info' as const })),
  };
}

export const MORE: Record<string, Adapter> = {
  lidarr: { label: 'Lidarr', widget: 'arr', icon: 'di:lidarr', fields: apiKey('Settings → General → API Key'), fetch: (i) => arrV1(i, 'lidarr') },
  readarr: { label: 'Readarr', widget: 'arr', icon: 'di:readarr', fields: apiKey('Settings → General → API Key'), fetch: (i) => arrV1(i, 'readarr') },
  prowlarr: { label: 'Prowlarr', widget: 'stats', icon: 'di:prowlarr', fields: apiKey('Settings → General → API Key'), fetch: prowlarr },
  sabnzbd: { label: 'SABnzbd', widget: 'downloads', icon: 'di:sabnzbd', fields: apiKey('Config → General → API Key'), fetch: sabnzbd },
  deluge: { label: 'Deluge', widget: 'downloads', icon: 'di:deluge', fields: [{ key: 'password', label: 'Web UI password', type: 'password' }], fetch: deluge },
  tautulli: { label: 'Tautulli', widget: 'media', icon: 'di:tautulli', fields: apiKey('Settings → Web Interface → API'), fetch: tautulli },
  overseerr: { label: 'Overseerr', widget: 'stats', icon: 'di:overseerr', fields: apiKey('Settings → General → API Key'), fetch: (i) => seerr(i, 'Overseerr') },
  jellyseerr: { label: 'Jellyseerr', widget: 'stats', icon: 'di:jellyseerr', fields: apiKey('Settings → General → API Key'), fetch: (i) => seerr(i, 'Jellyseerr') },
  immich: { label: 'Immich', widget: 'stats', icon: 'di:immich', fields: apiKey('Account settings → API Keys (admin account)'), fetch: immich },
  homeassistant: {
    label: 'Home Assistant', widget: 'stats', icon: 'di:home-assistant',
    fields: [{ key: 'token', label: 'Long-lived access token', type: 'password', required: true, help: 'Profile → Security → Long-lived access tokens' }, { key: 'entities', label: 'Entity IDs', type: 'textarea', help: 'Comma separated, e.g. light.living_room, sensor.outdoor_temperature' }],
    fetch: homeassistant,
  },
  proxmox: {
    label: 'Proxmox VE', widget: 'stats', icon: 'di:proxmox',
    fields: [{ key: 'tokenId', label: 'API token ID', required: true, help: 'e.g. trinity@pve!dashboard (Datacenter → Permissions → API Tokens, role PVEAuditor)' }, { key: 'secret', label: 'Token secret', type: 'password', required: true }],
    fetch: proxmox,
  },
  uptimekuma: { label: 'Uptime Kuma', widget: 'stats', icon: 'di:uptime-kuma', fields: [{ key: 'slug', label: 'Status page slug', required: true, help: 'Create a status page in Uptime Kuma; its URL ends with /status/<slug>' }], fetch: uptimekuma },
  glances: { label: 'Glances', widget: 'stats', icon: 'di:glances', fields: [], fetch: glances },
  bazarr: { label: 'Bazarr', widget: 'stats', icon: 'di:bazarr', fields: apiKey('Settings → General → Security → API Key'), fetch: bazarr },
  audiobookshelf: { label: 'Audiobookshelf', widget: 'stats', icon: 'di:audiobookshelf', fields: apiKey('Settings → Users → your user → API token (or Settings → API Keys)'), fetch: audiobookshelf },
  navidrome: { label: 'Navidrome', widget: 'stats', icon: 'di:navidrome', fields: [{ key: 'username', label: 'Username', required: true }, { key: 'password', label: 'Password', type: 'password', required: true }], fetch: navidrome },
  paperless: { label: 'Paperless-ngx', widget: 'stats', icon: 'di:paperless-ngx', fields: apiKey('Profile (top right) → API Auth Token'), fetch: paperless },
  nextcloud: {
    label: 'Nextcloud', widget: 'stats', icon: 'di:nextcloud',
    fields: [{ key: 'username', label: 'Admin username' }, { key: 'password', label: 'App password', type: 'password', help: 'Personal settings → Security → Create new app password' }, { key: 'token', label: 'Or serverinfo token', type: 'password', help: 'occ config:app:set serverinfo token --value <token>' }],
    fetch: nextcloud,
  },
  syncthing: { label: 'Syncthing', widget: 'stats', icon: 'di:syncthing', fields: apiKey('Actions → Settings → General → API Key'), fetch: syncthing },
  frigate: { label: 'Frigate', widget: 'stats', icon: 'di:frigate', fields: [], fetch: frigate },
  linkding: { label: 'Linkding', widget: 'stats', icon: 'di:linkding', fields: apiKey('Settings → Integrations → REST API token'), fetch: linkding },
  changedetection: { label: 'changedetection.io', widget: 'stats', icon: 'di:changedetection', fields: apiKey('Settings → API'), fetch: changedetection },
  scrutiny: { label: 'Scrutiny', widget: 'stats', icon: 'di:scrutiny', fields: [], fetch: scrutiny },
  forgejo: { label: 'Forgejo / Gitea', widget: 'stats', icon: 'di:forgejo', fields: [{ key: 'apiKey', label: 'Access token (optional)', type: 'password', help: 'Settings → Applications → Generate token, read access; without it only public repositories show' }], fetch: forgejo },
  nzbget: { label: 'NZBGet', widget: 'downloads', icon: 'di:nzbget', fields: [{ key: 'username', label: 'Username' }, { key: 'password', label: 'Password', type: 'password' }], fetch: nzbget },
  gotify: { label: 'Gotify', widget: 'stats', icon: 'di:gotify', fields: apiKey('A client token: Clients → Create client'), fetch: gotify },
  komga: { label: 'Komga', widget: 'stats', icon: 'di:komga', fields: [{ key: 'username', label: 'Email', required: true }, { key: 'password', label: 'Password', type: 'password', required: true }], fetch: komga },
  netdata: { label: 'Netdata', widget: 'stats', icon: 'di:netdata', fields: [], fetch: netdata },
  traefik: { label: 'Traefik', widget: 'stats', icon: 'di:traefik', fields: [{ key: 'username', label: 'Username (if the API has basic auth)' }, { key: 'password', label: 'Password', type: 'password' }], fetch: traefik },
  healthchecks: { label: 'Healthchecks', widget: 'stats', icon: 'di:healthchecks', fields: apiKey('Project → Settings → API keys (read-only works)'), fetch: healthchecks },
  technitium: { label: 'Technitium DNS', widget: 'stats', icon: 'di:technitium', fields: apiKey('An API token: user menu → Create API token'), fetch: technitium },
  pbs: {
    label: 'Proxmox Backup Server', widget: 'stats', icon: 'di:proxmox',
    fields: [{ key: 'tokenId', label: 'API token ID', required: true, help: 'e.g. trinity@pbs!dashboard (Configuration → Access Control → API Token, role Audit)' }, { key: 'secret', label: 'Token secret', type: 'password', required: true }],
    fetch: pbs,
  },
  ollama: { label: 'Ollama', widget: 'stats', icon: 'di:ollama', fields: [], fetch: ollama },
  grafana: { label: 'Grafana', widget: 'stats', icon: 'di:grafana', fields: apiKey('A service account token (Administration → Service accounts, role Viewer)'), fetch: grafana },
  prometheus: { label: 'Prometheus', widget: 'stats', icon: 'di:prometheus', fields: [{ key: 'username', label: 'Username (if behind basic auth)' }, { key: 'password', label: 'Password', type: 'password' }], fetch: prometheus },
  beszel: { label: 'Beszel', widget: 'stats', icon: 'di:beszel', fields: [{ key: 'username', label: 'Email', required: true }, { key: 'password', label: 'Password', type: 'password', required: true, help: 'A read-only Beszel user is enough' }], fetch: beszel },
  mealie: { label: 'Mealie', widget: 'stats', icon: 'di:mealie', fields: apiKey('User profile → Manage API tokens'), fetch: mealie },
  vikunja: { label: 'Vikunja', widget: 'stats', icon: 'di:vikunja', fields: apiKey('Settings → API tokens, with read access to tasks'), fetch: vikunja },
  freshrss: { label: 'FreshRSS', widget: 'stats', icon: 'di:freshrss', fields: [{ key: 'username', label: 'Username', required: true }, { key: 'password', label: 'API password', type: 'password', required: true, help: 'Profile → API management; allow API access in Settings → Authentication' }], fetch: freshrss },
  octoprint: { label: 'OctoPrint', widget: 'stats', icon: 'di:octoprint', fields: apiKey('Settings → Application Keys (or the global API key)'), fetch: octoprint },
  custom: {
    label: 'Custom JSON API', widget: 'stats', icon: 'di:json',
    fields: [
      { key: 'headers', label: 'Headers', type: 'textarea', help: 'One per line, e.g. Authorization: Bearer abc' },
      { key: 'fields', label: 'Values to show', type: 'textarea', required: true, help: 'One per line: Label = path.to.value (e.g. Temperature = data.sensors.0.value)' },
    ],
    fetch: customJson,
  },
};

// Integrations: Trinity talks to the service server-side (credentials never reach the browser)
// and returns a small normalised payload for a dashboard widget.
import { http, jsonBody, type HttpResponse } from '../http.ts';

export interface Integration { id: number; type: string; name: string; url: string; config: Record<string, string> }
interface Field { key: string; label: string; type?: 'text' | 'password' | 'textarea'; required?: boolean; help?: string }
export interface Adapter { label: string; widget: 'downloads' | 'media' | 'arr' | 'dns' | 'stats'; icon: string; /** fixed address of a cloud service */ url?: string; fields: Field[]; fetch(i: Integration): Promise<unknown> }

const base = (u: string) => u.replace(/\/+$/, '');
const need = (r: HttpResponse, what: string) => {
  if (r.status === 401 || r.status === 403) throw new Error(`${what}: not authorised (check the credentials)`);
  if (r.status >= 400) throw new Error(`${what}: HTTP ${r.status}`);
  return r;
};

// ---------- downloads ----------
export interface Torrent { name: string; progress: number; state: string; down: number; up: number; eta: number; size: number }
export interface Downloads { down: number; up: number; counts: { downloading: number; seeding: number; queued: number; paused: number; total: number }; items: Torrent[] }

async function qbit(i: Integration): Promise<Downloads> {
  const u = base(i.url);
  const call = async (path: string) => {
    const sid = sessions.get(i.id);
    return http(`${u}${path}`, { headers: { Referer: u, ...(sid ? { Cookie: sid } : {}) } });
  };
  const login = async () => {
    const r = await http(`${u}/api/v2/auth/login`, { method: 'POST', headers: { Referer: u, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: i.config.username ?? '', password: i.config.password ?? '' }).toString() });
    if (r.status === 403) throw new Error('qBittorrent: IP banned after too many failed logins');
    if (!/Ok/i.test(r.text) && r.status !== 204) throw new Error('qBittorrent: wrong username or password');
    const c = ([] as string[]).concat(r.headers['set-cookie'] ?? []).find((x) => /^(SID|QBT_SID)/i.test(x));
    if (c) sessions.set(i.id, c.split(';')[0]);
  };
  let r = await call('/api/v2/torrents/info?sort=added_on&reverse=true');
  if (r.status === 403 || r.status === 401) { await login(); r = await call('/api/v2/torrents/info?sort=added_on&reverse=true'); }
  need(r, 'qBittorrent');
  const all = r.json<{ name: string; progress: number; state: string; dlspeed: number; upspeed: number; eta: number; size: number }[]>();
  const t = need(await call('/api/v2/transfer/info'), 'qBittorrent').json<{ dl_info_speed: number; up_info_speed: number }>();
  const is = (s: string, ...k: string[]) => k.some((x) => s.includes(x));
  const counts = {
    downloading: all.filter((x) => is(x.state, 'downloading', 'stalledDL', 'metaDL', 'forcedDL', 'checkingDL')).length,
    seeding: all.filter((x) => is(x.state, 'uploading', 'stalledUP', 'forcedUP')).length,
    queued: all.filter((x) => is(x.state, 'queued')).length,
    paused: all.filter((x) => is(x.state, 'paused', 'stopped')).length,
    total: all.length,
  };
  const active = all.filter((x) => x.progress < 1 || x.upspeed > 0)
    .sort((a, b) => (b.dlspeed - a.dlspeed) || (a.state.includes('queued') ? 1 : -1))
    .slice(0, 12)
    .map((x) => ({ name: x.name, progress: x.progress, state: x.state, down: x.dlspeed, up: x.upspeed, eta: x.eta >= 8640000 ? -1 : x.eta, size: x.size }));
  return { down: t.dl_info_speed, up: t.up_info_speed, counts, items: active };
}

async function transmission(i: Integration): Promise<Downloads> {
  const u = `${base(i.url)}${/\/transmission\/rpc$/.test(i.url) ? '' : '/transmission/rpc'}`;
  const auth: Record<string, string> = i.config.username ? { Authorization: `Basic ${Buffer.from(`${i.config.username}:${i.config.password ?? ''}`).toString('base64')}` } : {};
  const call = async (method: string, args: object) => {
    let r = await http(u, { method: 'POST', ...jsonBody({ method, arguments: args }), headers: { 'content-type': 'application/json', ...auth, 'X-Transmission-Session-Id': sessions.get(i.id) ?? '' } });
    if (r.status === 409) {
      sessions.set(i.id, String(r.headers['x-transmission-session-id'] ?? ''));
      r = await http(u, { method: 'POST', ...jsonBody({ method, arguments: args }), headers: { 'content-type': 'application/json', ...auth, 'X-Transmission-Session-Id': sessions.get(i.id)! } });
    }
    return need(r, 'Transmission').json<{ arguments: Record<string, unknown> }>().arguments;
  };
  const { torrents } = (await call('torrent-get', { fields: ['name', 'percentDone', 'status', 'rateDownload', 'rateUpload', 'eta', 'totalSize'] })) as { torrents: { name: string; percentDone: number; status: number; rateDownload: number; rateUpload: number; eta: number; totalSize: number }[] };
  const STATE = ['paused', 'queuedCheck', 'checking', 'queuedDL', 'downloading', 'queuedUP', 'seeding'];
  const items = torrents.map((x) => ({ name: x.name, progress: x.percentDone, state: STATE[x.status] ?? 'unknown', down: x.rateDownload, up: x.rateUpload, eta: x.eta, size: x.totalSize }));
  return {
    down: items.reduce((n, x) => n + x.down, 0), up: items.reduce((n, x) => n + x.up, 0),
    counts: {
      downloading: items.filter((x) => x.state === 'downloading').length, seeding: items.filter((x) => x.state === 'seeding').length,
      queued: items.filter((x) => x.state.startsWith('queued')).length, paused: items.filter((x) => x.state === 'paused').length, total: items.length,
    },
    items: items.filter((x) => x.progress < 1 || x.up > 0).sort((a, b) => b.down - a.down).slice(0, 12),
  };
}

// ---------- media servers ----------
export interface Session { user: string; title: string; subtitle?: string; progress: number; paused: boolean; transcoding: boolean; device: string; kind: string }
export interface Media { sessions: Session[]; library?: { movies?: number; series?: number; episodes?: number; songs?: number } }

async function jellyfinLike(i: Integration, emby: boolean): Promise<Media> {
  const u = base(i.url);
  const headers: Record<string, string> = emby ? { 'X-Emby-Token': i.config.apiKey } : { Authorization: `MediaBrowser Token="${i.config.apiKey}"`, 'X-Emby-Token': i.config.apiKey };
  const r = need(await http(`${u}/Sessions?activeWithinSeconds=600`, { headers }), emby ? 'Emby' : 'Jellyfin');
  const list = r.json<{ UserName?: string; DeviceName: string; Client: string; NowPlayingItem?: { Name: string; SeriesName?: string; ParentIndexNumber?: number; IndexNumber?: number; Type: string; RunTimeTicks?: number; ProductionYear?: number }; PlayState?: { PositionTicks?: number; IsPaused?: boolean }; TranscodingInfo?: unknown }[]>();
  const sessions = list.filter((s) => s.NowPlayingItem).map((s) => {
    const it = s.NowPlayingItem!;
    const ep = it.SeriesName ? `S${String(it.ParentIndexNumber ?? 0).padStart(2, '0')}E${String(it.IndexNumber ?? 0).padStart(2, '0')}` : '';
    return {
      user: s.UserName ?? 'Unknown', title: it.SeriesName ?? it.Name, subtitle: it.SeriesName ? `${ep} · ${it.Name}` : it.ProductionYear ? String(it.ProductionYear) : undefined,
      progress: it.RunTimeTicks ? (s.PlayState?.PositionTicks ?? 0) / it.RunTimeTicks : 0, paused: !!s.PlayState?.IsPaused,
      transcoding: !!s.TranscodingInfo, device: `${s.Client} · ${s.DeviceName}`, kind: it.Type,
    };
  });
  let library: Media['library'];
  try {
    const c = (await http(`${u}/Items/Counts`, { headers })).json<{ MovieCount: number; SeriesCount: number; EpisodeCount: number; SongCount: number }>();
    library = { movies: c.MovieCount, series: c.SeriesCount, episodes: c.EpisodeCount, songs: c.SongCount };
  } catch { /* optional */ }
  return { sessions, library };
}

async function plex(i: Integration): Promise<Media> {
  const headers = { 'X-Plex-Token': i.config.token, Accept: 'application/json' };
  const r = need(await http(`${base(i.url)}/status/sessions`, { headers }), 'Plex');
  const md = r.json<{ MediaContainer: { Metadata?: { title: string; grandparentTitle?: string; parentIndex?: number; index?: number; type: string; year?: number; viewOffset?: number; duration?: number; User?: { title: string }; Player?: { state: string; product?: string; title?: string }; TranscodeSession?: unknown }[] } }>().MediaContainer.Metadata ?? [];
  return {
    sessions: md.map((m) => ({
      user: m.User?.title ?? 'Unknown', title: m.grandparentTitle ?? m.title,
      subtitle: m.grandparentTitle ? `S${String(m.parentIndex ?? 0).padStart(2, '0')}E${String(m.index ?? 0).padStart(2, '0')} · ${m.title}` : m.year ? String(m.year) : undefined,
      progress: m.duration ? (m.viewOffset ?? 0) / m.duration : 0, paused: m.Player?.state === 'paused', transcoding: !!m.TranscodeSession,
      device: [m.Player?.product, m.Player?.title].filter(Boolean).join(' · '), kind: m.type,
    })),
  };
}

// ---------- *arr ----------
export interface Arr { queue: { title: string; progress: number; status: string; timeleft?: string }[]; upcoming: { title: string; subtitle?: string; date: string; hasFile: boolean }[]; missing?: number }

async function arr(i: Integration, kind: 'sonarr' | 'radarr'): Promise<Arr> {
  const u = `${base(i.url)}/api/v3`;
  const headers = { 'X-Api-Key': i.config.apiKey };
  const q = need(await http(`${u}/queue?pageSize=20&${kind === 'sonarr' ? 'includeSeries=true&includeEpisode=true' : 'includeMovie=true'}`, { headers }), kind)
    .json<{ records: { title: string; size: number; sizeleft: number; status: string; timeleft?: string; series?: { title: string }; episode?: { seasonNumber: number; episodeNumber: number; title: string }; movie?: { title: string } }[] }>();
  const start = new Date(), end = new Date(Date.now() + 14 * 86_400_000);
  const cal = need(await http(`${u}/calendar?start=${start.toISOString()}&end=${end.toISOString()}${kind === 'sonarr' ? '&includeSeries=true' : ''}`, { headers }), kind)
    .json<{ title: string; seasonNumber?: number; episodeNumber?: number; airDateUtc?: string; digitalRelease?: string; physicalRelease?: string; inCinemas?: string; hasFile: boolean; series?: { title: string } }[]>();
  return {
    queue: q.records.map((r) => ({
      title: r.series ? `${r.series.title} S${String(r.episode?.seasonNumber ?? 0).padStart(2, '0')}E${String(r.episode?.episodeNumber ?? 0).padStart(2, '0')}` : r.movie?.title ?? r.title,
      progress: r.size ? 1 - r.sizeleft / r.size : 0, status: r.status, timeleft: r.timeleft,
    })),
    upcoming: cal.slice(0, 15).map((c) => ({
      title: c.series?.title ?? c.title,
      subtitle: c.series ? `S${String(c.seasonNumber ?? 0).padStart(2, '0')}E${String(c.episodeNumber ?? 0).padStart(2, '0')} · ${c.title}` : undefined,
      date: c.airDateUtc ?? c.digitalRelease ?? c.physicalRelease ?? c.inCinemas ?? '', hasFile: c.hasFile,
    })),
  };
}

// ---------- DNS filters ----------
export interface Dns { total: number; blocked: number; percent: number; domains?: number; clients?: number; enabled: boolean }

async function pihole(i: Integration): Promise<Dns> {
  const u = base(i.url).replace(/\/admin$/, '');
  // Pi-hole v6 REST API (session id), falls back to the v5 api.php
  const get = async () => {
    const sid = sessions.get(i.id);
    return http(`${u}/api/stats/summary`, { headers: sid ? { 'X-FTL-SID': sid } : {} });
  };
  let r = await get();
  if (r.status === 401 && i.config.password) {
    const a = await http(`${u}/api/auth`, { method: 'POST', ...jsonBody({ password: i.config.password }) });
    const sid = a.json<{ session?: { sid?: string; valid?: boolean } }>().session;
    if (!sid?.valid || !sid.sid) throw new Error('Pi-hole: wrong password (use an app password from Settings → Web interface / API)');
    sessions.set(i.id, sid.sid);
    r = await get();
  }
  if (r.status === 200) {
    const s = r.json<{ queries: { total: number; blocked: number; percent_blocked: number }; gravity?: { domains_being_blocked: number }; clients?: { active: number } }>();
    let enabled = true;
    try { enabled = (await http(`${u}/api/dns/blocking`, { headers: { 'X-FTL-SID': sessions.get(i.id) ?? '' } })).json<{ blocking: string }>().blocking === 'enabled'; } catch { /* keep */ }
    return { total: s.queries.total, blocked: s.queries.blocked, percent: s.queries.percent_blocked, domains: s.gravity?.domains_being_blocked, clients: s.clients?.active, enabled };
  }
  if (r.status === 404) {
    const v5 = need(await http(`${u}/admin/api.php?summaryRaw&auth=${encodeURIComponent(i.config.password ?? '')}`), 'Pi-hole').json<{ dns_queries_today: number; ads_blocked_today: number; ads_percentage_today: number; domains_being_blocked: number; unique_clients: number; status: string }>();
    return { total: v5.dns_queries_today, blocked: v5.ads_blocked_today, percent: v5.ads_percentage_today, domains: v5.domains_being_blocked, clients: v5.unique_clients, enabled: v5.status === 'enabled' };
  }
  need(r, 'Pi-hole');
  throw new Error('Pi-hole: unexpected response');
}

async function adguard(i: Integration): Promise<Dns> {
  const headers: Record<string, string> = i.config.username ? { Authorization: `Basic ${Buffer.from(`${i.config.username}:${i.config.password ?? ''}`).toString('base64')}` } : {};
  const u = `${base(i.url)}/control`;
  const s = need(await http(`${u}/stats`, { headers }), 'AdGuard Home').json<{ num_dns_queries: number; num_blocked_filtering: number }>();
  const st = need(await http(`${u}/status`, { headers }), 'AdGuard Home').json<{ protection_enabled: boolean }>();
  return { total: s.num_dns_queries, blocked: s.num_blocked_filtering, percent: s.num_dns_queries ? (s.num_blocked_filtering / s.num_dns_queries) * 100 : 0, enabled: st.protection_enabled };
}

const userPass: Field[] = [{ key: 'username', label: 'Username' }, { key: 'password', label: 'Password', type: 'password' }];
const apiKey = (help: string): Field[] => [{ key: 'apiKey', label: 'API key', type: 'password', required: true, help }];

import { EXTRA } from './extra.ts';
import { MORE, sessions } from './more.ts';

export const ADAPTERS: Record<string, Adapter> = {
  qbittorrent: { label: 'qBittorrent', widget: 'downloads', icon: 'di:qbittorrent', fields: userPass, fetch: qbit },
  transmission: { label: 'Transmission', widget: 'downloads', icon: 'di:transmission', fields: userPass, fetch: transmission },
  jellyfin: { label: 'Jellyfin', widget: 'media', icon: 'di:jellyfin', fields: apiKey('Dashboard → API Keys'), fetch: (i) => jellyfinLike(i, false) },
  emby: { label: 'Emby', widget: 'media', icon: 'di:emby', fields: apiKey('Settings → Advanced → API Keys'), fetch: (i) => jellyfinLike(i, true) },
  plex: { label: 'Plex', widget: 'media', icon: 'di:plex', fields: [{ key: 'token', label: 'X-Plex-Token', type: 'password', required: true, help: 'support.plex.tv: “Finding an authentication token”' }], fetch: plex },
  sonarr: { label: 'Sonarr', widget: 'arr', icon: 'di:sonarr', fields: apiKey('Settings → General → API Key'), fetch: (i) => arr(i, 'sonarr') },
  radarr: { label: 'Radarr', widget: 'arr', icon: 'di:radarr', fields: apiKey('Settings → General → API Key'), fetch: (i) => arr(i, 'radarr') },
  pihole: { label: 'Pi-hole', widget: 'dns', icon: 'di:pi-hole', fields: [{ key: 'password', label: 'App password (v6) or API token (v5)', type: 'password' }], fetch: pihole },
  adguard: { label: 'AdGuard Home', widget: 'dns', icon: 'di:adguard-home', fields: userPass, fetch: adguard },
  ...MORE,
  ...EXTRA,
};

export const forgetSession = (id: number) => sessions.delete(id);

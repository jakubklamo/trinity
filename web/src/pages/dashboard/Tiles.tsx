import { useState } from 'react';
import { Link } from 'react-router';
import { Globe, Search, Play, Square, RotateCw, Box, Power, Sun, CloudSun, Cloud, CloudFog, CloudRain, CloudSnow, CloudLightning } from 'lucide-react';
import { api, revalidate } from '../../api.ts';
import { useApi, useNow } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast } from '../../ui/Feedback.tsx';
import { Dot, containerState } from '../../ui/Bits.tsx';
import { bytes, bytesPair, duration } from '../../format.ts';
import type { Container, Stack, Tile } from '../../types.ts';
import { IntegrationTile } from './Widgets.tsx';
import { Beats } from '../../ui/Chart.tsx';

// Tiles show this server, never the one picked for the Docker pages.
const LOCAL = '?host=local';
import { usePrefs } from '../../prefs.ts';
import { statusDot, pctText, type Monitor } from '../monitor/shared.tsx';
import { powerDot, powerText, type Power as PowerData } from '../monitor/Power.tsx';
import { locale, tr } from '../../i18n.ts';

export const TILE_TYPES: { type: Tile['type']; label: string; w: number; h: number; hint: string }[] = [
  { type: 'app', label: 'App / link', w: 1, h: 1, hint: 'A service with icon and live status' },
  { type: 'container', label: 'Container', w: 1, h: 1, hint: 'State and quick actions' },
  { type: 'stack', label: 'Stack', w: 1, h: 1, hint: 'Compose stack health' },
  { type: 'system', label: 'System', w: 2, h: 1, hint: 'CPU, memory, disk' },
  { type: 'clock', label: 'Clock', w: 1, h: 1, hint: 'Time and date' },
  { type: 'search', label: 'Search', w: 2, h: 1, hint: 'Web search box' },
  { type: 'links', label: 'Bookmarks', w: 1, h: 2, hint: 'A compact list of links' },
  { type: 'note', label: 'Note', w: 2, h: 1, hint: 'Free text' },
  { type: 'monitors', label: 'Monitors', w: 2, h: 2, hint: 'Uptime of a group of monitors' },
  { type: 'weather', label: 'Weather', w: 2, h: 1, hint: 'Now and the next days (Open-Meteo)' },
  { type: 'machine', label: 'Machine', w: 1, h: 1, hint: 'Is it on? Wake it with Wake-on-LAN' },
  { type: 'ups', label: 'UPS', w: 1, h: 1, hint: 'Battery and mains power' },
  { type: 'top', label: 'Top containers', w: 2, h: 2, hint: 'What uses the most memory or CPU right now' },
  { type: 'integration', label: 'Integration', w: 2, h: 2, hint: 'qBittorrent, Jellyfin, Plex, Sonarr, Pi-hole…' },
];

export function iconSrc(icon?: string) {
  if (!icon) return null;
  if (icon.startsWith('di:')) return `/api/icons/di/${encodeURIComponent(icon.slice(3))}`;
  if (icon.startsWith('custom:')) return `/api/icons/custom/${encodeURIComponent(icon.slice(7))}`;
  if (/^https?:\/\//.test(icon) || icon.startsWith('/')) return icon;
  return `/api/icons/di/${encodeURIComponent(icon)}`;
}

export function AppIcon({ icon, title }: { icon?: string; title?: string }) {
  const [broken, setBroken] = useState(false);
  const src = iconSrc(icon);
  return (
    <span className="app-icon">
      {src && !broken ? <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
        : title ? <b style={{ fontWeight: 500, fontSize: 17 }}>{title[0].toUpperCase()}</b> : <Globe />}
    </span>
  );
}

type Status = Record<string, { ok: boolean; status?: number; ms?: number; error?: string }>;

export function TileBody({ t, status, editing }: { t: Tile; status?: Status; editing: boolean }) {
  switch (t.type) {
    case 'app': return <AppTile t={t} st={status?.[t.id]} />;
    case 'clock': return <ClockTile t={t} />;
    case 'system': return <SystemTile tall={(t.h ?? 1) > 1} />;
    case 'search': return <SearchTile t={t} editing={editing} />;
    case 'note': return <div className="note-tile" style={{ minHeight: 0, display: 'flex', flexDirection: 'column' }}>{t.title && <div className="t">{tr(t.title)}</div>}<div className="x">{tr(t.text ?? '')}</div></div>;
    case 'links': return (
      <div className="links-tile" style={{ overflow: 'auto' }}>
        {t.title && <div className="label" style={{ marginBottom: 6 }}>{t.title}</div>}
        {(t.links ?? []).map((l, i) => <a key={i} href={l.url} target="_blank" rel="noreferrer"><Globe width={13} />{l.title || l.url}</a>)}
      </div>
    );
    case 'container': return <ContainerTile t={t} editing={editing} />;
    case 'stack': return <StackTile t={t} />;
    case 'integration': return <IntegrationTile t={t} />;
    case 'monitors': return <MonitorsTile t={t} />;
    case 'top': return <TopTile t={t} />;
    case 'machine': return <MachineTile t={t} />;
    case 'ups': return <UpsTile t={t} />;
    case 'weather': return <WeatherTile t={t} />;
    default: return <span className="dim">Unknown tile</span>;
  }
}

/** Response time, coloured: quick, slow, very slow. */
export function Latency({ ms }: { ms?: number }) {
  const [prefs] = usePrefs();
  if (ms === undefined || prefs.latency === false) return null;
  return <span className="latency" style={{ color: ms < 300 ? undefined : ms < 1000 ? 'var(--warn)' : 'var(--danger)' }}>{ms}ms</span>;
}

function AppTile({ t, st }: { t: Tile; st?: Status[string] }) {
  return (
    <>
      <AppIcon icon={t.icon} title={t.title} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="t ellipsis">{t.title || t.url}</div>
        {t.description && <div className="d ellipsis">{t.description}</div>}
      </div>
      {t.ping !== false && st && (
        <span className="corner" title={st.ok ? `HTTP ${st.status}` : st.error ?? `HTTP ${st.status}`}>
          {st.ok && <Latency ms={st.ms} />}<Dot state={st.ok ? 'running' : 'down'} />
        </span>
      )}
    </>
  );
}

function ClockTile({ t }: { t: Tile }) {
  const now = useNow(1000);
  const opts: Intl.DateTimeFormatOptions = t.timezone ? { timeZone: t.timezone } : {};
  const time = now.toLocaleTimeString(locale, { ...opts, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return (
    <div className="clock-tile" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', height: '100%' }}>
      <div className="time">{time}<small>:{String(now.getSeconds()).padStart(2, '0')}</small></div>
      <div className="date">{now.toLocaleDateString(locale, { ...opts, weekday: 'long', day: 'numeric', month: 'short' })}{t.title ? ` · ${t.title}` : ''}</div>
    </div>
  );
}

function SystemTile({ tall }: { tall: boolean }) {
  const { data } = useApi<{ cpu: number; cores: number; memory: { total: number; used: number }; disks: { path: string; total: number; used: number }[]; uptime: number; hostname: string }>(`/api/system${LOCAL}`, { interval: 5000 });
  if (!data) return <div className="col" style={{ gap: 10, justifyContent: 'center', height: '100%' }}><div className="sk line" /><div className="sk line" /><div className="sk line" /></div>;
  const disk = data.disks[0];
  const rows: [string, number, string][] = [
    ['CPU', data.cpu, `${data.cpu.toFixed(0)}%`],
    ['RAM', (data.memory.used / data.memory.total) * 100, bytesPair(data.memory.used, data.memory.total)],
    ...(disk ? [['DISK', (disk.used / disk.total) * 100, bytesPair(disk.used, disk.total)] as [string, number, string]] : []),
  ];
  return (
    <div className="col" style={{ gap: tall ? 12 : 5, justifyContent: 'center', height: '100%' }} title={`${data.hostname} · up ${duration(data.uptime)}`}>
      {tall && <div className="row dim" style={{ fontSize: 11, justifyContent: 'space-between' }}><span className="mono">{data.hostname}</span><span>up {duration(data.uptime)}</span></div>}
      {rows.map(([k, pct, v]) => <div key={k} className="meter"><span className="label" style={{ fontSize: 9.5 }}>{k}</span><div className="bar"><i style={{ width: `${Math.min(100, pct)}%` }} /></div><span>{v}</span></div>)}
    </div>
  );
}

function SearchTile({ t, editing }: { t: Tile; editing: boolean }) {
  const [q, setQ] = useState('');
  const engine = t.engine || 'https://duckduckgo.com/?q=%s';
  return (
    <form className="search search-tile" style={{ display: 'flex', alignItems: 'center', height: '100%' }}
      onSubmit={(e) => { e.preventDefault(); if (q) window.open(engine.replace('%s', encodeURIComponent(q)), '_blank', 'noopener'); setQ(''); }}>
      <Search style={{ left: 12 }} />
      <input className="input" style={{ width: '100%', height: 40 }} placeholder={t.title || 'Search the web'} value={q} disabled={editing} onChange={(e) => setQ(e.target.value)} />
    </form>
  );
}

function useStacks() {
  const { docker } = useAuth();
  return useApi<{ stacks: Stack[]; standalone: Container[] }>(docker ? `/api/stacks${LOCAL}` : null, { interval: 15000 }).data;
}

function ContainerTile({ t, editing }: { t: Tile; editing: boolean }) {
  const data = useStacks();
  const { can } = useAuth();
  const toast = useToast();
  const c = data && [...data.stacks.flatMap((s) => s.containers), ...data.standalone].find((x) => x.name === t.container);
  const act = async (a: string) => {
    if (!c) return;
    try { await api.post(`/api/containers/${c.id}/actions/${a}${LOCAL}`); toast.ok(`${c.name}: ${a}`); revalidate(`/api/stacks${LOCAL}`); } catch (e) { toast.error(e); }
  };
  return (
    <div className="col" style={{ gap: 8, height: '100%', justifyContent: 'center' }}>
      <div className="row"><Dot state={c ? containerState(c) : data ? 'inactive' : 'unknown'} /><b className="ellipsis grow" style={{ fontWeight: 500 }}>{t.title || t.container}</b></div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="dim ellipsis" style={{ fontSize: 11.5 }}>{c ? c.status : data ? 'not found' : '…'}</span>
        {c && can('operator') && !editing && (
          <span className="row" style={{ gap: 2 }}>
            {c.state === 'running'
              ? <><button className="btn ghost sm icon" title="Restart" onClick={() => act('restart')}><RotateCw /></button><button className="btn ghost sm icon" title="Stop" onClick={() => act('stop')}><Square /></button></>
              : <button className="btn ghost sm icon" title="Start" onClick={() => act('start')}><Play /></button>}
          </span>
        )}
      </div>
    </div>
  );
}

function UpsTile({ t }: { t: Tile }) {
  const { data: p } = useApi<PowerData>('/api/ups', { interval: 15_000 });
  const u = p?.ups;
  return (
    <Link to="/monitor/ups" className="col" style={{ gap: 3, height: '100%', justifyContent: 'center' }}>
      <div className="row"><b className="ellipsis grow" style={{ fontWeight: 500 }}>{t.title || 'UPS'}</b><Dot state={p?.enabled ? powerDot(p) : 'inactive'} /></div>
      {u?.charge != null && <div className="meter" style={{ gridTemplateColumns: '1fr auto' }}><div className="bar"><i style={{ width: `${u.charge}%` }} /></div><span>{u.charge}%</span></div>}
      <div className="dim ellipsis" style={{ fontSize: 11.5 }}>{!p ? '…' : !p.enabled ? 'not set up' : p.error ?? `${powerText(u)}${u?.runtime != null ? ` · ${duration(u.runtime)}` : ''}`}</div>
    </Link>
  );
}

function StackTile({ t }: { t: Tile }) {
  const data = useStacks();
  const s = data?.stacks.find((x) => x.name === t.stack);
  return (
    <Link to={`/docker/stacks/${t.stack}`} className="col" style={{ gap: 8, height: '100%', justifyContent: 'center' }}>
      <div className="row"><Box width={15} className="dim" /><b className="ellipsis grow" style={{ fontWeight: 500 }}>{t.title || t.stack}</b><Dot state={s?.status ?? (data ? 'inactive' : 'unknown')} /></div>
      <div className="dim" style={{ fontSize: 11.5 }}>{s ? `${s.containers.filter((c) => c.state === 'running').length}/${Math.max(s.services.length, s.containers.length)} services up` : data ? 'not found' : '…'}</div>
    </Link>
  );
}

const WMO: [number[], string, typeof Sun][] = [
  [[0], 'Clear', Sun], [[1, 2], 'Partly cloudy', CloudSun], [[3], 'Cloudy', Cloud], [[45, 48], 'Fog', CloudFog],
  [[51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82], 'Rain', CloudRain], [[71, 73, 75, 77, 85, 86], 'Snow', CloudSnow], [[95, 96, 99], 'Thunderstorm', CloudLightning],
];
const wmo = (code: number) => WMO.find(([c]) => c.includes(code)) ?? WMO[2];

/** Current weather and a few days ahead for a place (or "lat,lon"). */
function WeatherTile({ t }: { t: Tile }) {
  type W = { place: string; units: string; now: { temp: number; feels: number; humidity: number; wind: number; code: number; day: boolean }; days: { date: string; code: number; max: number; min: number; rain: number }[] };
  const { data, error } = useApi<W>(t.place ? `/api/weather?place=${encodeURIComponent(t.place)}&units=${t.units ?? 'c'}` : null, { interval: 15 * 60_000 });
  if (!t.place) return <span className="dim" style={{ fontSize: 12 }}>Set a place in the tile settings.</span>;
  if (error) return <span className="dim" style={{ fontSize: 12 }}>{error.message}</span>;
  if (!data) return <span className="dim" style={{ fontSize: 12 }}>Loading…</span>;
  const [, label, Icon] = wmo(data.now.code);
  const deg = '°';
  const wide = (t.w ?? 2) > 1;
  return (
    <div className="weather">
      <div className="row" style={{ gap: 14 }}>
        <Icon width={28} height={28} strokeWidth={1.4} />
        <div><div className="weather-temp">{Math.round(data.now.temp)}{deg}</div><div className="dim" style={{ fontSize: 12 }}>{label} · {t.title || data.place}</div></div>
        {wide && <div className="dim grow" style={{ fontSize: 11.5, textAlign: 'right', lineHeight: 1.6 }}><div>feels {Math.round(data.now.feels)}{deg}</div><div>{data.now.humidity}% · wind {Math.round(data.now.wind)} {data.units === 'f' ? 'mph' : 'km/h'}</div></div>}
      </div>
      {wide && <div className="weather-days">{data.days.slice(1, 5).map((d) => { const [, l, I] = wmo(d.code); return (
        <div key={d.date} title={`${l}, rain ${d.rain}%`}><span className="dim">{new Date(d.date).toLocaleDateString(locale, { weekday: 'short' })}</span><I width={13} height={13} strokeWidth={1.6} /><span>{Math.round(d.max)}{deg}<span className="dim"> {Math.round(d.min)}{deg}</span></span></div>
      ); })}</div>}
    </div>
  );
}

/** A computer on the network: whether it answers, and a button to wake it. */
function MachineTile({ t }: { t: Tile }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data, reload } = useApi<{ online: boolean; ms?: number }>(t.host ? `/api/wol/status?host=${encodeURIComponent(t.host)}` : null, { interval: 30000 });
  const [waking, setWaking] = useState(false);
  const wake = async (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    setWaking(true);
    try { await api.post('/api/wol/wake', { mac: t.mac, broadcast: t.broadcast || undefined, name: t.title }); toast.ok(`Wake-up sent to ${t.title || t.mac}`); setTimeout(reload, 20000); }
    catch (err) { toast.error(err); } finally { setTimeout(() => setWaking(false), 3000); }
  };
  return (
    <div className="row" style={{ gap: 14, width: '100%', height: '100%' }}>
      <AppIcon icon={t.icon || 'di:server'} title={t.title} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="ellipsis" style={{ fontWeight: 500, fontSize: 14 }}>{t.title || t.host || 'Machine'}</div>
        <div className="row dim" style={{ gap: 6, fontSize: 11.5 }}>
          {t.host ? <><Dot state={!data ? 'unknown' : data.online ? 'running' : 'stopped'} />{!data ? 'checking…' : data.online ? `online${data.ms ? ` · ${data.ms} ms` : ''}` : 'offline'}</> : 'no address to check'}
        </div>
      </div>
      {t.mac && can('operator') && !data?.online && <button className="btn sm icon" disabled={waking} onClick={wake} title="Wake it up (Wake-on-LAN)" aria-label="Wake"><Power /></button>}
    </div>
  );
}

/** The busiest containers right now (last sample), by memory or CPU. */
function TopTile({ t }: { t: Tile }) {
  const { docker } = useAuth();
  const [by, setBy] = useState<'mem' | 'cpu'>('mem');
  const { data } = useApi<{ name: string; cpu: number[]; mem: number[] }[]>(docker ? `/api/metrics/containers${LOCAL}` : null, { interval: 60000 });
  const list = (data ?? []).map((c) => ({ name: c.name, cpu: c.cpu.at(-1) ?? 0, mem: c.mem.at(-1) ?? 0 })).sort((a, b) => b[by] - a[by]).slice(0, (t.h ?? 2) > 1 ? 7 : 3);
  const max = Math.max(1, ...list.map((x) => x[by]));
  return (
    <div className="col" style={{ gap: 8, minHeight: 0 }}>
      <div className="row"><span className="label grow">{t.title || 'Top containers'}</span>
        <div className="seg" onClick={(e) => e.preventDefault()}><button className={by === 'mem' ? 'active' : ''} onClick={() => setBy('mem')}>RAM</button><button className={by === 'cpu' ? 'active' : ''} onClick={() => setBy('cpu')}>CPU</button></div></div>
      {!docker ? <span className="dim" style={{ fontSize: 12 }}>Needs Docker access.</span> : !data ? <span className="dim" style={{ fontSize: 12 }}>Loading…</span> : !list.length ? <span className="dim" style={{ fontSize: 12 }}>No samples yet: containers are measured every minute.</span> : list.map((c) => (
        <div key={c.name} className="meter" style={{ gridTemplateColumns: 'minmax(0, 1fr) 70px 62px' }}>
          <span className="ellipsis" style={{ color: 'var(--fg-2)' }}>{c.name}</span>
          <div className="bar"><i style={{ width: `${(c[by] / max) * 100}%` }} /></div>
          <span>{by === 'mem' ? bytes(c.mem) : `${c.cpu.toFixed(1)}%`}</span>
        </div>
      ))}
    </div>
  );
}

function MonitorsTile({ t }: { t: Tile }) {
  const { data } = useApi<Monitor[]>('/api/monitors', { interval: 30000 });
  const list = (data ?? []).filter((m) => !t.group || m.group === t.group);
  const down = list.filter((m) => m.status === 0).length;
  const tall = (t.h ?? 1) > 1;
  return (
    <div className="widget">
      <div className="whead"><Dot state={!data ? 'unknown' : down ? 'error' : 'running'} /><Link to="/monitor" className="ellipsis grow" style={{ fontWeight: 500 }}>{t.title || t.group || 'Monitors'}</Link>
        <span className="wstat">{data ? (down ? `${down} down` : `${list.length} up`) : ''}</span></div>
      <div className="wlist">
        {list.slice(0, tall ? 20 : 3).map((m) => (
          <Link key={m.id} to={`/monitor/${m.id}`} className="row" style={{ gap: 8, fontSize: 12.5 }}>
            <Dot state={statusDot(m.status)} /><span className="ellipsis grow">{m.name}</span>
            {tall && (t.w ?? 1) > 1 && <Beats list={m.recent} slots={20} />}
            <span className="dim mono" style={{ fontSize: 11, minWidth: 44, textAlign: 'right' }}>{pctText(m.uptime24)}</span>
          </Link>
        ))}
        {data && !list.length && <span className="dim">No monitors{t.group ? ` in “${t.group}”` : ''} yet</span>}
      </div>
    </div>
  );
}

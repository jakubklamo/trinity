import { ArrowDown, ArrowUp, Pause, Cpu, Shield, ShieldOff, Clapperboard, Plug, MoreHorizontal, Power } from 'lucide-react';
import { api, revalidate } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast } from '../../ui/Feedback.tsx';
import { Menu, Dot } from '../../ui/Bits.tsx';
import { useApi } from '../../hooks.ts';
import { speed, eta } from '../../format.ts';
import { AppIcon, Latency } from './Tiles.tsx';
import type { Tile } from '../../types.ts';
import { locale, tr } from '../../i18n.ts';

export interface ActionDef { id: string; label: string; confirm?: string; param?: 'entity' }
export interface IntegrationInfo { id: number; type: string; name: string; widget: 'downloads' | 'media' | 'arr' | 'dns' | 'stats'; icon: string; label: string; actions: ActionDef[] }
interface Stats { stats?: { label: string; value: string; hint?: string }[]; items?: { title: string; subtitle?: string; state?: 'ok' | 'warn' | 'error' | 'info' | 'off'; progress?: number; right?: string }[] }
const STATE_DOT = { ok: 'running', warn: 'partial', error: 'error', info: 'restarting', off: 'stopped' } as const;

interface Downloads { down: number; up: number; counts: { downloading: number; seeding: number; queued: number; paused: number; total: number }; items: { name: string; progress: number; state: string; down: number; up: number; eta: number }[] }
interface Media { sessions: { user: string; title: string; subtitle?: string; progress: number; paused: boolean; transcoding: boolean; device: string }[]; library?: { movies?: number; series?: number; episodes?: number } }
interface Arr { queue: { title: string; progress: number; status: string; timeleft?: string }[]; upcoming: { title: string; subtitle?: string; date: string; hasFile: boolean }[] }
interface Dns { total: number; blocked: number; percent: number; domains?: number; clients?: number; enabled: boolean }

const n = (v?: number) => (v ?? 0).toLocaleString(locale);
const Bar = ({ v }: { v: number }) => <div className="wbar"><i style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%` }} /></div>;

export function IntegrationTile({ t }: { t: Tile }) {
  const { data: list } = useApi<IntegrationInfo[]>('/api/integrations');
  const info = list?.find((i) => i.id === t.integration);
  const { data, error } = useApi<unknown>(info ? `/api/integrations/${info.id}/data` : null, { interval: 10000 });
  const tall = (t.h ?? 1) > 1;
  const { can } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const act = async (a: ActionDef, param?: string) => {
    if (a.confirm && !(await dialog.confirm(a.label, a.confirm, { confirm: a.label }))) return;
    try { await api.post(`/api/integrations/${info!.id}/actions/${a.id}`, param ? { param } : {}); toast.ok(`${info!.name}: ${a.label.toLowerCase()}`); setTimeout(() => revalidate(`/api/integrations/${info!.id}/data`).catch(() => {}), 800); }
    catch (e) { toast.error(e); }
  };
  const menuActions = info?.actions.filter((a) => !a.param) ?? [];
  const entityAction = info?.actions.find((a) => a.param === 'entity');

  if (list && !info) return <div className="widget"><div className="whead"><Plug width={15} className="dim" /><b>{t.title || 'Integration'}</b></div><span className="dim">Integration was removed.</span></div>;
  const head = (extra?: React.ReactNode) => (
    <div className="whead">
      {info && <AppIcon icon={info.icon} title={info.name} />}
      <b className="ellipsis grow">{t.title || info?.name || '…'}</b>
      <Latency ms={(data as { _ms?: number } | undefined)?._ms} />
      {extra}
      {can('operator') && menuActions.length > 0 && (
        <span onClick={(e) => e.preventDefault()}>
          <Menu trigger={(o) => <button className="btn ghost sm icon" style={{ width: 22, height: 22 }} onClick={o} aria-label="Actions"><MoreHorizontal /></button>}>
            {menuActions.map((a) => <button key={a.id} onClick={() => act(a)}>{a.label}</button>)}
          </Menu>
        </span>
      )}
    </div>
  );
  if (error && !data) return <div className="widget">{head()}<div className="werr">{error.message}</div></div>;
  if (!info || !data) return <div className="widget">{head()}<div className="col" style={{ gap: 8 }}><div className="sk line" /><div className="sk line" style={{ width: '70%' }} /></div></div>;

  switch (info.widget) {
    case 'downloads': {
      const d = data as Downloads;
      return (
        <div className="widget">
          {head(<span className="wstat mono"><ArrowDown width={12} />{speed(d.down)} <ArrowUp width={12} />{speed(d.up)}</span>)}
          <div className="wchips">
            <span className="pill">{d.counts.downloading} downloading</span><span className="pill">{d.counts.seeding} seeding</span>
            {d.counts.queued > 0 && <span className="pill">{d.counts.queued} queued</span>}{d.counts.paused > 0 && <span className="pill">{d.counts.paused} paused</span>}
          </div>
          {tall && (
            <div className="wlist">
              {d.items.length === 0 && <span className="dim">Nothing downloading</span>}
              {d.items.map((x, i) => (
                <div key={i} className="witem">
                  <div className="row" style={{ gap: 8 }}><span className="ellipsis grow">{x.name}</span><span className="dim mono">{x.state.includes('queued') ? 'queued' : x.progress >= 1 ? 'seeding' : `${(x.progress * 100).toFixed(0)}% · ${eta(x.eta)}`}</span></div>
                  <Bar v={x.progress} />
                  {x.down > 0 && <div className="dim mono" style={{ fontSize: 10.5 }}>↓ {speed(x.down)}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
    case 'media': {
      const d = data as Media;
      return (
        <div className="widget">
          {head(<span className="wstat">{d.sessions.length ? `${d.sessions.length} playing` : 'idle'}</span>)}
          <div className="wlist">
            {d.sessions.length === 0 && (
              <div className="dim col" style={{ gap: 6 }}>
                <span className="row" style={{ gap: 6 }}><Clapperboard width={14} />Nobody is watching</span>
                {d.library && <span className="mono" style={{ fontSize: 11 }}>{[d.library.movies && `${n(d.library.movies)} movies`, d.library.series && `${n(d.library.series)} series`, d.library.episodes && `${n(d.library.episodes)} episodes`].filter(Boolean).join(' · ')}</span>}
              </div>
            )}
            {d.sessions.map((s, i) => (
              <div key={i} className="witem">
                <div className="row" style={{ gap: 8 }}>
                  <b className="ellipsis grow" style={{ fontWeight: 500 }}>{s.title}</b>
                  {s.paused && <Pause width={12} className="dim" />}{s.transcoding && <span title="Transcoding"><Cpu width={12} className="dim" /></span>}
                </div>
                {tall && s.subtitle && <div className="dim ellipsis" style={{ fontSize: 11.5 }}>{s.subtitle}</div>}
                <Bar v={s.progress} />
                <div className="dim ellipsis" style={{ fontSize: 11 }}>{s.user}{tall ? ` · ${s.device}` : ''}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'arr': {
      const d = data as Arr;
      return (
        <div className="widget">
          {head(<span className="wstat">{d.queue.length} in queue</span>)}
          <div className="wlist">
            {d.queue.slice(0, tall ? 6 : 2).map((q, i) => (
              <div key={i} className="witem">
                <div className="row" style={{ gap: 8 }}><span className="ellipsis grow">{q.title}</span><span className="dim mono">{q.timeleft?.replace(/^00:/, '') ?? q.status}</span></div>
                <Bar v={q.progress} />
              </div>
            ))}
            {tall && d.upcoming.length > 0 && <div className="label" style={{ marginTop: 6 }}>Upcoming</div>}
            {tall && d.upcoming.slice(0, 8).map((u, i) => (
              <div key={`u${i}`} className="row" style={{ gap: 8, fontSize: 12.5 }}>
                <span className="ellipsis grow">{u.title}{u.subtitle && <span className="dim"> · {u.subtitle}</span>}</span>
                <span className="dim mono" style={{ fontSize: 11 }}>{u.hasFile ? '✓' : u.date ? new Date(u.date).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : ''}</span>
              </div>
            ))}
            {!d.queue.length && (!tall || !d.upcoming.length) && <span className="dim">Queue is empty</span>}
          </div>
        </div>
      );
    }
    case 'dns': {
      const d = data as Dns;
      return (
        <div className="widget">
          {head(<span className="wstat" title={d.enabled ? 'Blocking on' : 'Blocking off'}>{d.enabled ? <Shield width={14} /> : <ShieldOff width={14} style={{ color: 'var(--warn)' }} />}</span>)}
          <div className="row" style={{ gap: 18, alignItems: 'flex-end' }}>
            <div className="stat"><b>{d.percent.toFixed(1)}%</b><span>blocked</span></div>
            <div className="stat"><b style={{ fontSize: 16 }}>{n(d.blocked)}</b><span>of {n(d.total)}</span></div>
            {tall && d.clients !== undefined && <div className="stat"><b style={{ fontSize: 16 }}>{n(d.clients)}</b><span>clients</span></div>}
          </div>
          {tall && d.domains !== undefined && <div className="dim" style={{ fontSize: 12 }}>{n(d.domains)} domains on block lists</div>}
        </div>
      );
    }
    case 'stats': {
      const d = data as Stats;
      return (
        <div className="widget">
          {head()}
          {d.stats && d.stats.length > 0 && (
            <div className="wstats">{d.stats.map((s, i) => <div key={i} className="stat" title={s.hint}><b>{s.value}</b><span>{tr(s.label)}</span></div>)}</div>
          )}
          {(tall || !d.stats?.length) && d.items && (
            <div className="wlist">
              {d.items.map((x, i) => (
                <div key={i} className="witem">
                  <div className="row" style={{ gap: 8 }}>
                    {x.state && <Dot state={STATE_DOT[x.state]} />}
                    <span className="ellipsis grow">{x.title}{x.subtitle && tall && entityAction == null ? <span className="dim"> · {x.subtitle}</span> : null}</span>
                    {x.right && <span className="dim mono" style={{ fontSize: 11 }}>{x.right}</span>}
                    {entityAction && can('operator') && x.subtitle && /^[a-z_]+\.[a-z0-9_]+$/.test(x.subtitle) && /^(light|switch|fan|input_boolean|cover|lock|media_player|climate|automation|script)\./.test(x.subtitle) && (
                      <button className="btn ghost sm icon" style={{ width: 22, height: 22 }} title={`Toggle ${x.subtitle}`} onClick={() => act(entityAction, x.subtitle)}><Power width={12} /></button>
                    )}
                  </div>
                  {x.progress !== undefined && <Bar v={x.progress} />}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
  }
  return null;
}

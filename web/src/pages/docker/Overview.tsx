import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Server, AlertTriangle, ArrowUpCircle, ArrowRight, Activity, LineChart } from 'lucide-react';
import { useApi } from '../../hooks.ts';
import { api } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useToast } from '../../ui/Feedback.tsx';
import { AsyncButton } from '../../ui/Bits.tsx';
import { Dot, Skeleton } from '../../ui/Bits.tsx';
import { bytesPair, duration } from '../../format.ts';
import { setHost } from '../../host.ts';

interface Row {
  id: string; name: string; ok: boolean; error?: string; hostname?: string; cpu?: number; cores?: number;
  memory?: { used: number; total: number }; disk?: { path: string; used: number; total: number } | null; uptime?: number;
  docker?: string | null; dockerError?: string | null; containers?: { running: number; total: number };
  stacks?: { total: number; running: number; partial: number; stopped: number }; updates?: number;
  problems?: { name: string; stack: string | null; why: string }[];
  list?: { name: string; status: string; updates: number; running: number; total: number }[];
  standalone?: { name: string; state: string }[];
}

const DOT: Record<string, string> = { running: 'running', partial: 'restarting', stopped: 'exited', inactive: 'exited' };

function Meter({ label, v, text }: { label: string; v: number; text: string }) {
  return <div className="meter"><span className="dim">{label}</span><div className="bar"><i style={{ width: `${Math.min(100, Math.max(0, v))}%` }} /></div><span>{text}</span></div>;
}

/** Every Docker server side by side: load, containers, stacks, updates and what needs attention. */
export default function Overview() {
  const { data, reload } = useApi<Row[]>('/api/hosts/overview');
  const nav = useNavigate();
  useEffect(() => { const t = setInterval(reload, 30_000); return () => clearInterval(t); }, [reload]);
  const open = (id: string, path = '/docker') => { setHost(id); nav(path); };
  const { can } = useAuth();
  const toast = useToast();
  const { data: monitors, reload: reloadMonitors } = useApi<{ id: number; type: string; target: string; status: number | null }[]>('/api/monitors');
  const monitorOf = (id: string) => monitors?.find((m) => m.type === 'server' && m.target === id);
  /** Opens the server's uptime monitor, making one first (up, Docker answering, disk and memory). */
  const watch = async (r: Row) => {
    let m = monitorOf(r.id);
    try {
      if (!m) { m = await api.post<{ id: number; type: string; target: string; status: null }>('/api/monitors', { name: r.id === 'local' ? (r.hostname ?? 'This server') : r.name, type: 'server', target: r.id, interval: 60, retries: 2, group: 'Servers' }); reloadMonitors(); }
      nav(`/monitor/${m.id}`);
    } catch (e) { toast.error(e); }
  };
  if (!data) return <div className="grid cols-2"><div className="card card-body"><Skeleton lines={6} /></div><div className="card card-body"><Skeleton lines={6} /></div></div>;
  const tot = data.reduce((a, r) => ({ running: a.running + (r.containers?.running ?? 0), total: a.total + (r.containers?.total ?? 0), updates: a.updates + (r.updates ?? 0), problems: a.problems + (r.problems?.length ?? 0) }), { running: 0, total: 0, updates: 0, problems: 0 });
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row wrap dim" style={{ gap: 22, fontSize: 13 }}>
        <span><b className="mono" style={{ color: 'var(--fg)' }}>{data.filter((r) => r.ok).length}/{data.length}</b> servers up</span>
        <span><b className="mono" style={{ color: 'var(--fg)' }}>{tot.running}/{tot.total}</b> containers running</span>
        <span><b className="mono" style={{ color: 'var(--fg)' }}>{tot.updates}</b> updates</span>
        <span><b className="mono" style={{ color: tot.problems ? 'var(--danger)' : 'var(--fg)' }}>{tot.problems}</b> need attention</span>
      </div>
      <div className="server-grid stagger">
        {data.map((r) => (
          <div key={r.id} className="card">
            <div className="card-head">
              <Dot state={!r.ok || r.dockerError ? 'error' : r.problems?.length ? 'restarting' : 'running'} />
              <div className="grow" style={{ minWidth: 0 }}>
                <h3 style={{ margin: 0 }}>{r.name}</h3>
                <div className="dim mono" style={{ fontSize: 11 }}>{r.ok ? `${r.hostname} · Docker ${r.docker ?? '?'} · up ${duration(r.uptime ?? 0)}` : 'unreachable'}</div>
              </div>
              <button className="btn sm ghost icon" title="Usage history (Metrics)" onClick={() => open(r.id, '/monitor/metrics')}><LineChart /></button>
              {(monitorOf(r.id) || can('operator')) && <AsyncButton className="btn sm ghost icon" title={monitorOf(r.id) ? 'Uptime monitor' : 'Watch this server: alerts when it goes down, Docker stops answering or the disk fills up'} onClick={() => watch(r)}>
                <Activity style={monitorOf(r.id) ? { color: monitorOf(r.id)!.status === 0 ? 'var(--danger)' : 'var(--ok)' } : undefined} /></AsyncButton>}
              <button className="btn sm" onClick={() => open(r.id)}>Open<ArrowRight /></button>
            </div>
            <div className="card-body col" style={{ gap: 12 }}>
              {!r.ok ? <div className="error-box">{r.error}</div> : <>
                {r.dockerError && <div className="error-box" style={{ fontSize: 12 }}>{r.dockerError}</div>}
                <div className="col" style={{ gap: 8 }}>
                  <Meter label="CPU" v={r.cpu ?? 0} text={`${r.cpu?.toFixed(0)}% · ${r.cores} cores`} />
                  {r.memory && <Meter label="RAM" v={(r.memory.used / r.memory.total) * 100} text={bytesPair(r.memory.used, r.memory.total)} />}
                  {r.disk && <Meter label="Disk" v={(r.disk.used / r.disk.total) * 100} text={bytesPair(r.disk.used, r.disk.total)} />}
                </div>
                <div className="server-stats">
                  <div><b>{r.containers!.running}<span className="dim">/{r.containers!.total}</span></b><span>containers</span></div>
                  <div><b>{r.stacks!.running}<span className="dim">/{r.stacks!.total}</span></b><span>stacks up</span></div>
                  <div role="button" style={{ cursor: r.updates ? 'pointer' : undefined }} onClick={() => r.updates && open(r.id)}><b>{r.updates}</b><span><ArrowUpCircle width={11} /> updates</span></div>
                </div>
                {!!r.list?.length && (
                  <div className="stack-mini">
                    {r.list.map((s) => (
                      <button key={s.name} onClick={() => open(r.id, `/docker/stacks/${encodeURIComponent(s.name)}`)} title={`${s.name}: ${s.running}/${s.total} running`}>
                        <Dot state={DOT[s.status] ?? 'exited'} /><span className="ellipsis grow">{s.name}</span>
                        {s.updates > 0 && <ArrowUpCircle width={11} style={{ color: 'var(--info)', flex: 'none' }} />}
                        <span className="dim mono">{s.running}/{s.total}</span>
                      </button>
                    ))}
                    {!!r.standalone?.length && <span className="dim" style={{ fontSize: 11.5, padding: '2px 6px' }}>+ {r.standalone.length} container{r.standalone.length > 1 ? 's' : ''} outside stacks</span>}
                  </div>
                )}
                {!!r.problems?.length && (
                  <div className="col" style={{ gap: 4 }}>
                    {r.problems.slice(0, 5).map((p) => (
                      <div key={p.name} className="row problem-row" role="button" onClick={() => open(r.id, p.stack ? `/docker/stacks/${p.stack}` : '/docker')}>
                        <AlertTriangle width={13} style={{ color: 'var(--danger)', flex: 'none' }} />
                        <span className="mono" style={{ fontSize: 12 }}>{p.name}</span><span className="dim" style={{ fontSize: 11.5 }}>{p.why}</span>
                      </div>
                    ))}
                    {r.problems.length > 5 && <span className="dim" style={{ fontSize: 11.5 }}>+{r.problems.length - 5} more</span>}
                  </div>
                )}
              </>}
            </div>
          </div>
        ))}
      </div>
      {data.length === 1 && <p className="dim" style={{ fontSize: 12.5 }}><Server width={13} style={{ verticalAlign: -2 }} /> Add more Docker servers in Settings → Servers to see them here.</p>}
    </div>
  );
}

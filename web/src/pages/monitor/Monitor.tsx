import { lazy, Suspense, useMemo, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router';
import { Plus, Activity, Globe, Gauge, MoreHorizontal, Pause, Play, Pencil, Trash2, Download, ExternalLink, Wrench, PlugZap, FileUp, LayoutGrid } from 'lucide-react';
import ImportTools, { TOOLS } from '../settings/ImportTools.tsx';
import { MaintenanceDialog } from '../../ui/Maintenance.tsx';
import { api } from '../../api.ts';
import { useApi, useLive } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { Dot, Menu, Empty, Skeleton, AsyncButton } from '../../ui/Bits.tsx';
import { Beats, Sparkline } from '../../ui/Chart.tsx';
import { ago } from '../../format.ts';
import type { Board } from '../../types.ts';
import { MonitorEditor, statusDot, statusText, pctText, type Monitor } from './shared.tsx';
import StatusPages from './StatusPages.tsx';

const MonitorDetail = lazy(() => import('./MonitorDetail.tsx'));
const Metrics = lazy(() => import('./Metrics.tsx'));
const PowerPage = lazy(() => import('./Power.tsx'));

export default function MonitorPage() {
  const params = useParams();
  const sub = (params['*'] ?? '').split('/')[0];
  if (/^\d+$/.test(sub)) return <Suspense fallback={<div className="page"><Skeleton lines={8} /></div>}><MonitorDetail id={Number(sub)} /></Suspense>;
  const tab = sub || 'monitors';
  return (
    <div className="page">
      <div className="page-head"><div className="grow"><div className="label">Monitor</div><h1>{tab === 'metrics' ? 'Metrics' : tab === 'ups' ? 'UPS' : tab === 'status-pages' ? 'Status pages' : 'Uptime'}</h1></div></div>
      <div className="tabs">
        <NavLink to="/monitor" end className={tab === 'monitors' ? 'active' : ''}><Activity />Uptime</NavLink>
        <NavLink to="/monitor/metrics" className={tab === 'metrics' ? 'active' : ''}><Gauge />Metrics</NavLink>
        <NavLink to="/monitor/ups" className={tab === 'ups' ? 'active' : ''}><PlugZap />UPS</NavLink>
        <NavLink to="/monitor/status-pages" className={tab === 'status-pages' ? 'active' : ''}><Globe />Status pages</NavLink>
      </div>
      <div key={tab} className="fade-in">
        {tab === 'monitors' && <Monitors />}
        {tab === 'metrics' && <Suspense fallback={<Skeleton lines={8} />}><Metrics /></Suspense>}
        {tab === 'ups' && <Suspense fallback={<Skeleton lines={6} />}><PowerPage /></Suspense>}
        {tab === 'status-pages' && <StatusPages />}
      </div>
    </div>
  );
}

function Monitors() {
  const { data, reload } = useApi<Monitor[]>('/api/monitors', { interval: 30000 });
  useLive(() => reload(), (e) => e.type === 'monitor', 800);
  const { can } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const dialog = useDialog();
  const [edit, setEdit] = useState<Partial<Monitor> | null>(null);
  const [importing, setImporting] = useState(false);
  const [work, setWork] = useState<number[] | null>(null);
  const [tool, setTool] = useState<string | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, Monitor[]>();
    for (const x of data ?? []) m.set(x.group ?? '', [...(m.get(x.group ?? '') ?? []), x]);
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [data]);
  const up = (data ?? []).filter((m) => m.status === 1).length;
  const down = (data ?? []).filter((m) => m.status === 0).length;

  return (
    <>
      <div className="row wrap" style={{ marginBottom: 18 }}>
        <div className="stats grow">
          <div className="stat"><b>{data ? up : '-'}</b><span>up</span></div>
          <div className="stat"><b style={down ? { color: 'var(--danger)' } : undefined}>{data ? down : '-'}</b><span>down</span></div>
          <div className="stat"><b>{data ? data.length : '-'}</b><span>monitors</span></div>
        </div>
        {can('operator') && <><button className="btn" onClick={() => setWork([])}><Wrench />Maintenance</button><Menu trigger={(t) => <button className="btn" onClick={t}><Download />Import from</button>}>
          <button onClick={() => setImporting(true)}><LayoutGrid />Dashboard</button>
          {can('admin') && TOOLS.filter((x) => x.gives === 'monitors').map((x) => <button key={x.name} onClick={() => setTool(x.name)}><FileUp />{x.name}</button>)}
        </Menu><button className="btn primary" onClick={() => setEdit({})}><Plus />New monitor</button></>}
      </div>
      {!data ? <div className="card card-body"><Skeleton lines={6} /></div> : data.length === 0 ? (
        <div className="card"><Empty icon={<Activity />}>No monitors yet. Watch websites, ports, hosts, DNS, certificates, containers or cron jobs, and get notified when something goes down.</Empty></div>
      ) : groups.map(([g, list]) => (
        <section key={g} className="section">
          {(groups.length > 1 || g) && <div className="section-head"><span className="label">{g || 'Ungrouped'}</span><span className="line" /></div>}
          <div className="card stagger">
            {list.map((m) => (
              <div key={m.id} className="mon-row" onClick={() => nav(`/monitor/${m.id}`)}>
                <Dot state={statusDot(m.status)} title={statusText(m.status)} />
                <div style={{ minWidth: 0 }}>
                  <b className="ellipsis" style={{ display: 'block', fontWeight: 500 }}>{m.name}{m.maintenance && <span className="pill" style={{ marginLeft: 8 }}>maintenance</span>}</b>
                  <span className="dim mono ellipsis" style={{ display: 'block', fontSize: 11 }}>{m.type === 'push' ? 'push heartbeat' : m.type === 'server' ? 'Trinity server' : m.target}</span>
                </div>
                <Beats list={m.recent} />
                <Sparkline values={m.recent.map((b) => b.ping)} width={70} />
                <span className="mono" style={{ fontSize: 12, textAlign: 'right' }} title="Uptime last 24 hours">{pctText(m.uptime24)}</span>
                <span className="row" style={{ justifyContent: 'flex-end', gap: 6 }} onClick={(e) => e.stopPropagation()}>
                  <span className="dim mono" style={{ fontSize: 11 }}>{m.ping != null ? `${m.ping} ms` : ''}</span>
                  {can('operator') && (
                    <Menu trigger={(t) => <button className="btn ghost sm icon" onClick={t}><MoreHorizontal /></button>}>
                      <div className="hint label">{m.lastCheck ? `checked ${ago(m.lastCheck)}` : 'not checked yet'}</div>
                      <button onClick={() => setEdit(m)}><Pencil />Edit</button>
                      <button onClick={async () => { await api.post(`/api/monitors/${m.id}/toggle`); reload(); }}>{m.enabled ? <><Pause />Pause</> : <><Play />Resume</>}</button>
                      <button onClick={() => setWork([m.id])}><Wrench />Maintenance…</button>
                      <div className="sep" />
                      <button onClick={async () => {
                        if (!(await dialog.confirm(`Delete ${m.name}?`, 'Its history is deleted too.', { confirm: 'Delete', danger: true }))) return;
                        await api.del(`/api/monitors/${m.id}`); reload();
                      }}><Trash2 />Delete</button>
                    </Menu>
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
      {edit && <MonitorEditor monitor={edit} onClose={() => setEdit(null)} onSaved={(m) => { setEdit(null); reload(); toast.ok(`${m.name} saved`); if (m.type === 'push' && !edit.id) setEdit(m); }} />}
      {tool && <ImportTools only={tool} onClose={() => setTool(null)} onDone={() => { reload(); }} />}
      {work && <MaintenanceDialog monitors={work} onClose={() => { setWork(null); reload(); }} />}
      {importing && <ImportFromDashboard existing={data ?? []} onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
    </>
  );
}

/** Suggests HTTP monitors for app tiles that are not monitored yet. */
function ImportFromDashboard({ existing, onClose, onDone }: { existing: Monitor[]; onClose: () => void; onDone: () => void }) {
  const { data: boards } = useApi<Board[]>('/api/boards');
  const toast = useToast();
  const known = new Set(existing.map((m) => m.target));
  const tiles = useMemo(() => {
    const seen = new Set<string>();
    return (boards ?? []).flatMap((b) => b.data.sections.flatMap((s) => s.tiles.filter((t) => t.type === 'app' && t.url).map((t) => ({ name: t.title || t.url!, url: (t.pingUrl || t.url)!, group: s.title }))))
      .filter((t) => !known.has(t.url) && !seen.has(t.url) && seen.add(t.url));
  }, [boards]); // eslint-disable-line react-hooks/exhaustive-deps
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const sel = picked ?? new Set(tiles.map((t) => t.url));
  return (
    <Modal title="Monitors from dashboard tiles" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <AsyncButton className="btn primary" disabled={!sel.size} onClick={async () => {
          try {
            await api.post('/api/monitors/bulk', { monitors: tiles.filter((t) => sel.has(t.url)).map((t) => ({ name: t.name, type: 'http', target: t.url, group: t.group, interval: 60, retries: 1, config: {} })) });
            toast.ok(`${sel.size} monitors created`); onDone();
          } catch (e) { toast.error(e); }
        }}>Create {sel.size}</AsyncButton></>}>
      {!boards ? <Skeleton lines={4} /> : !tiles.length ? <Empty icon={<ExternalLink />}>Every app tile is already monitored.</Empty> : (
        <table className="table"><tbody>{tiles.map((t) => (
          <tr key={t.url} style={{ cursor: 'pointer' }} onClick={() => { const n = new Set(sel); if (n.has(t.url)) n.delete(t.url); else n.add(t.url); setPicked(n); }}>
            <td style={{ width: 30 }}><input type="checkbox" readOnly checked={sel.has(t.url)} /></td>
            <td><b style={{ fontWeight: 500 }}>{t.name}</b><div className="dim mono" style={{ fontSize: 11 }}>{t.url}</div></td>
            <td className="dim">{t.group}</td>
          </tr>
        ))}</tbody></table>
      )}
    </Modal>
  );
}

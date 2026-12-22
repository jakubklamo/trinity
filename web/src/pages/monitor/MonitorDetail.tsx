import { useState } from 'react';
import { t } from '../../i18n.ts';
import { Pencil, Pause, Play } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi, useLive } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast } from '../../ui/Feedback.tsx';
import { BackButton, Dot, Empty } from '../../ui/Bits.tsx';
import { LineChart, DayBars } from '../../ui/Chart.tsx';
import { ago, dateTime } from '../../format.ts';
import { MonitorEditor, statusDot, statusText, pctText, TYPES, type Monitor } from './shared.tsx';

interface Detail extends Monitor {
  beats: { ts: number; status: number; ping: number | null; message: string | null }[];
  days: { day: string; up: number; down: number }[];
  uptimes: Record<'24h' | '7d' | '30d' | '90d', { uptime: number | null; ping: number | null }>;
  events: { ts: number; status: number; message: string | null }[];
}

export default function MonitorDetail({ id }: { id: number }) {
  const [range, setRange] = useState<'1h' | '24h' | '7d'>('24h');
  const { data: m, reload, error } = useApi<Detail>(`/api/monitors/${id}?range=${range}`, { interval: 30000 });
  useLive(() => reload(), (e) => e.type === 'monitor' && (e as unknown as { id: number }).id === id, 500);
  const { can } = useAuth();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  if (error) return <div className="page"><BackButton to="/monitor" label="Monitors" /><div className="error-box">{error.message}</div></div>;
  if (!m) return <div className="page"><BackButton to="/monitor" label="Monitors" /><div className="sk title" style={{ marginBottom: 20 }} /><div className="sk block" /></div>;
  const pings = m.beats.map((b) => ({ t: b.ts, v: b.status === 0 ? null : b.ping }));

  return (
    <div className="page">
      <BackButton to="/monitor" label="Monitors" />
      <div className="page-head">
        <div className="grow">
          <div className="label">{TYPES.find((t) => t.id === m.type)?.label} monitor{m.group ? ` · ${m.group}` : ''}</div>
          <h1 className="row" style={{ gap: 14 }}><Dot state={statusDot(m.status)} />{m.name}</h1>
          <p className="mono dim" style={{ fontSize: 12 }}>{statusText(m.status)}{m.message ? ` · ${m.message}` : ''}{m.lastCheck ? ` · checked ${ago(m.lastCheck)}` : ''} · every {m.interval}s</p>
        </div>
        {can('operator') && <>
          <button className="btn" onClick={async () => { await api.post(`/api/monitors/${m.id}/toggle`); reload(); toast.ok(m.enabled ? 'Paused' : 'Resumed'); }}>{m.enabled ? <><Pause />Pause</> : <><Play />Resume</>}</button>
          <button className="btn primary" onClick={() => setEdit(true)}><Pencil />Edit</button>
        </>}
      </div>

      <div className="uptime-cards stagger" style={{ marginBottom: 14 }}>
        {(['24h', '7d', '30d', '90d'] as const).map((k) => (
          <div key={k} className="card card-body">
            <div className="label">Uptime {k}</div>
            <div className="stat" style={{ marginTop: 8 }}><b>{pctText(m.uptimes[k].uptime)}</b><span>{m.uptimes[k].ping != null ? t('avg {0} ms', [m.uptimes[k].ping]) : ''}</span></div>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-head"><h3 className="grow">Response time</h3>
          <div className="seg">{(['1h', '24h', '7d'] as const).map((r) => <button key={r} className={range === r ? 'active' : ''} onClick={() => setRange(r)}>{r}</button>)}</div>
        </div>
        <div className="card-body">{m.type === 'push' && !pings.some((p) => p.v != null) ? <div className="chart-empty" style={{ height: 160 }}>Push monitors only have a response time when the script sends ping=</div>
          : <LineChart height={180} series={[{ label: 'Response', points: pings, unit: ' ms', color: 'var(--ok)' }]} from={Date.now() - { '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 }[range]} to={Date.now()} />}</div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-head"><h3 className="grow">Last 90 days</h3><span className="dim" style={{ fontSize: 12 }}>{pctText(m.uptimes['90d'].uptime)}</span></div>
        <div className="card-body"><DayBars days={m.days} /></div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Changes (7 days)</h3></div>
        {m.events.length === 0 ? <Empty icon={<Dot state="running" />}>No changes yet.</Empty> : (
          <table className="table"><tbody>{m.events.map((e, i) => (
            <tr key={i}><td style={{ width: 120 }}><span className="row"><Dot state={statusDot(e.status)} />{statusText(e.status)}</span></td><td className="dim">{e.message}</td><td className="dim" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{dateTime(e.ts)}</td></tr>
          ))}</tbody></table>
        )}
      </div>
      {edit && <MonitorEditor monitor={m} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    </div>
  );
}

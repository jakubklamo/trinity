import { useState } from 'react';
import { BatteryCharging, BatteryLow, BatteryFull, PlugZap, Settings2, Play } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { Modal, useToast } from '../../ui/Feedback.tsx';
import { AsyncButton, Empty, Skeleton, Switch } from '../../ui/Bits.tsx';
import { Checks } from '../../ui/Maintenance.tsx';
import { LineChart } from '../../ui/Chart.tsx';
import { duration } from '../../format.ts';
import type { Stack } from '../../types.ts';
import { RangePicker, type Range } from './Metrics.tsx';

interface Ups { name: string; model: string; flags: string[]; charge: number | null; runtime: number | null; load: number | null; voltage: number | null }
export interface Power { enabled: boolean; at?: number; ups?: Ups; error?: string; below?: number; stops?: number; stopped?: string[] | null }
interface Conf { enabled: boolean; host: string; port: number; name: string; username: string; password: string; below: number; stacks: string[]; start: boolean }

/** What the status flags of NUT mean, the important one first. */
export function powerText(u?: Ups) {
  const f = u?.flags ?? [];
  if (f.includes('OB')) return f.includes('LB') ? 'On battery, almost empty' : 'On battery';
  if (f.includes('OFF')) return 'Off';
  if (f.includes('OL')) return f.includes('CHRG') ? 'On mains, charging' : 'On mains';
  return 'Unknown';
}
export const powerDot = (p: Power) => (p.error || !p.ups ? 'unknown' : p.ups.flags.includes('OB') ? (p.ups.flags.includes('LB') ? 'error' : 'partial') : p.ups.flags.includes('OL') ? 'running' : 'stopped');

export default function PowerPage() {
  const { can } = useAuth();
  const { data: p, reload } = useApi<Power>('/api/ups', { interval: 15_000 });
  const [range, setRange] = useState<Range>('24h');
  const { data: q } = useApi<{ from: number; to: number; series: Record<string, [number, number][]> }>(p?.enabled ? `/api/metrics?keys=ups.charge,ups.load&range=${range}&host=local` : null, { interval: 60_000 });
  const [edit, setEdit] = useState(false);
  const line = (k: string) => (q?.series[k] ?? []).map(([t, v]) => ({ t, v }));
  if (!p) return <div className="card card-body"><Skeleton lines={5} /></div>;
  const u = p.ups;
  const Icon = !u ? PlugZap : u.flags.includes('OB') ? BatteryLow : u.flags.includes('CHRG') ? BatteryCharging : BatteryFull;
  return (
    <div className="col" style={{ gap: 14 }}>
      {!p.enabled ? (
        <div className="card"><Empty icon={<PlugZap />}>Trinity can watch a UPS through a NUT server (Network UPS Tools): it tells you about a power cut and stops chosen stacks before the battery runs out.
          {can('admin') && <div style={{ marginTop: 14 }}><button className="btn primary" onClick={() => setEdit(true)}><PlugZap />Connect a UPS</button></div>}</Empty></div>
      ) : <>
        <div className="row wrap">
          <div className="stats grow">
            <div className="stat"><b>{u?.charge ?? '-'}%</b><span>battery</span></div>
            <div className="stat"><b>{u?.runtime != null ? duration(u.runtime) : '-'}</b><span>time left</span></div>
            <div className="stat"><b>{u?.load ?? '-'}%</b><span>load</span></div>
            {u?.voltage != null && <div className="stat"><b>{u.voltage}</b><span>volts in</span></div>}
          </div>
          {can('admin') && <button className="btn" onClick={() => setEdit(true)}><Settings2 />Settings</button>}
          <RangePicker value={range} onChange={setRange} />
        </div>
        {p.error && <div className="error-box">{p.error}</div>}
        <div className="card card-body row" style={{ gap: 14 }}><Icon width={22} />
          <div className="grow"><b style={{ fontWeight: 500 }}>{powerText(u)}</b><div className="dim" style={{ fontSize: 12.5 }}>{u?.model ?? 'waiting for the first reading'}{p.stops ? ` · stops ${p.stops} stack${p.stops === 1 ? '' : 's'} at ${p.below}%` : ' · no stacks are stopped'}</div></div>
          {!!p.stopped?.length && <span className="pill update">Stopped: {p.stopped.join(', ')}</span>}</div>
        {q && <div className="grid cols-2">
          <div className="card card-body"><div className="label" style={{ marginBottom: 10 }}>Battery</div><LineChart height={170} max={100} from={q.from} to={q.to} series={[{ label: 'Battery', points: line('ups.charge'), unit: '%', color: 'var(--ok)' }]} /></div>
          <div className="card card-body"><div className="label" style={{ marginBottom: 10 }}>Load</div><LineChart height={170} max={100} from={q.from} to={q.to} series={[{ label: 'Load', points: line('ups.load'), unit: '%', color: 'var(--info)' }]} /></div>
        </div>}
      </>}
      {edit && <Settings onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    </div>
  );
}

function Settings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data } = useApi<Conf>('/api/ups/config');
  const { data: st } = useApi<{ stacks: Stack[] }>('/api/stacks?host=local');
  const [draft, setDraft] = useState<Partial<Conf>>({});
  const [found, setFound] = useState<Ups | null>(null);
  const toast = useToast();
  if (!data) return null;
  const c = { ...data, ...(data.host ? {} : { enabled: true }), ...draft };
  const set = (p: Partial<Conf>) => { setDraft({ ...draft, ...p }); if (!('below' in p || 'stacks' in p || 'start' in p)) setFound(null); };
  const picked = new Set(c.stacks);
  return (
    <Modal wide title="UPS" onClose={onClose} footer={<>
      <AsyncButton className="btn" disabled={!c.host} onClick={async () => { try { setFound(await api.post<Ups>('/api/ups/test', c)); } catch (e) { toast.error(e); } }}><Play />Test</AsyncButton>
      {found && <span className="dim ellipsis" style={{ fontSize: 12.5 }}>{found.model} · {powerText(found)}{found.charge !== null ? ` · ${found.charge}%` : ''}</span>}
      <span className="grow" />
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={c.enabled && !c.host} onClick={async () => { try { await api.put('/api/ups/config', c); onSaved(); } catch (e) { toast.error(e); } }}>Save</AsyncButton></>}>
      <Switch on={c.enabled} onChange={(enabled) => set({ enabled })} label="Watch the UPS" />
      <div className="grid cols-2">
        <label className="field"><span>NUT server</span><input className="input mono" placeholder="192.168.1.10" value={c.host} onChange={(e) => set({ host: e.target.value.trim() })} /><small>Synology, TrueNAS, Proxmox, Home Assistant or a machine with nut-server.</small></label>
        <label className="field"><span>Port</span><input className="input mono" type="number" value={c.port} onChange={(e) => set({ port: Number(e.target.value) })} /></label>
        <label className="field"><span>UPS name</span><input className="input mono" placeholder="the first one" value={c.name} onChange={(e) => set({ name: e.target.value.trim() })} /></label>
        <div className="grid cols-2">
          <label className="field"><span>User</span><input className="input" autoComplete="off" placeholder="if needed" value={c.username} onChange={(e) => set({ username: e.target.value })} /></label>
          <label className="field"><span>Password</span><input className="input" type="password" autoComplete="new-password" value={c.password} onChange={(e) => set({ password: e.target.value })} /></label>
        </div>
      </div>
      <label className="field"><span>On battery, stop these stacks at {c.below}%</span><input type="range" min={5} max={95} step={5} value={c.below} onChange={(e) => set({ below: Number(e.target.value) })} /><small>Also when the UPS itself says the battery is low. Trinity does not switch the machine off; NUT does that.</small></label>
      <Checks title="Stacks to stop" items={(st?.stacks ?? []).filter((s) => !s.self).map((s) => ({ id: s.name, name: s.name }))} on={picked} flip={(x) => set({ stacks: picked.has(x) ? c.stacks.filter((s) => s !== x) : [...c.stacks, x] })} />
      <Switch on={c.start} onChange={(start) => set({ start })} label="Start them again when the power is back and the battery has recovered" />
    </Modal>
  );
}

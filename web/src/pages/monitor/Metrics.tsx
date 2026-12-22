import { useMemo, useState } from 'react';
import { Cpu, MemoryStick, HardDrive, Bell } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Skeleton, Empty } from '../../ui/Bits.tsx';
import { LineChart, Sparkline } from '../../ui/Chart.tsx';
import { bytes } from '../../format.ts';

export type Range = '1h' | '6h' | '24h' | '7d' | '30d';
interface Q { from: number; to: number; series: Record<string, [number, number][]> }
const toPoints = (s?: [number, number][]) => (s ?? []).map(([t, v]) => ({ t, v }));

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return <div className="seg">{(['1h', '6h', '24h', '7d', '30d'] as Range[]).map((r) => <button key={r} className={value === r ? 'active' : ''} onClick={() => onChange(r)}>{r}</button>)}</div>;
}

/** CPU + memory history of one container (used on the container page). */
export function ContainerHistory({ name }: { name: string }) {
  const [range, setRange] = useState<Range>('6h');
  const { data } = useApi<Q>(`/api/metrics?keys=${encodeURIComponent(`ct.cpu:${name}`)},${encodeURIComponent(`ct.mem:${name}`)},${encodeURIComponent(`ct.net:${name}`)}&range=${range}`, { interval: 60000 });
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="card-head"><h3 className="grow">History</h3><RangePicker value={range} onChange={setRange} /></div>
      <div className="card-body grid cols-2">
        {!data ? <><div className="sk block" /><div className="sk block" /></> : <>
          <div><div className="label" style={{ marginBottom: 8 }}>CPU</div><LineChart height={140} from={data.from} to={data.to} series={[{ label: 'CPU', points: toPoints(data.series[`ct.cpu:${name}`]), unit: '%', color: 'var(--info)' }]} /></div>
          <div><div className="label" style={{ marginBottom: 8 }}>Memory</div><LineChart height={140} from={data.from} to={data.to} series={[{ label: 'Memory', points: toPoints(data.series[`ct.mem:${name}`]), format: bytes, color: 'var(--ok)' }]} /></div>
          <div style={{ gridColumn: '1 / -1' }}><div className="label" style={{ marginBottom: 8 }}>Network (in + out)</div><LineChart height={110} from={data.from} to={data.to} series={[{ label: 'Network', points: toPoints(data.series[`ct.net:${name}`]), format: (v: number) => `${bytes(v)}/s`, color: 'var(--warn)' }]} /></div>
        </>}
      </div>
    </div>
  );
}

export default function Metrics() {
  const { can, docker } = useAuth();
  const [range, setRange] = useState<Range>('24h');
  const { data } = useApi<Q>(`/api/metrics?keys=host.cpu,host.mem,host.mem.bytes,host.disk&range=${range}`, { interval: 30000 });
  const { data: cts } = useApi<{ name: string; cpu: number[]; mem: number[] }[]>(docker ? '/api/metrics/containers' : null, { interval: 60000 });
  const [sort, setSort] = useState<'cpu' | 'mem'>('mem');
  const [limits, setLimits] = useState(false);
  const list = useMemo(() => [...(cts ?? [])].sort((a, b) => (sort === 'cpu' ? (b.cpu.at(-1) ?? 0) - (a.cpu.at(-1) ?? 0) : (b.mem.at(-1) ?? 0) - (a.mem.at(-1) ?? 0))), [cts, sort]);
  const last = (k: string) => data?.series[k]?.at(-1)?.[1];

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <div className="stats grow">
          <div className="stat"><b>{last('host.cpu')?.toFixed(0) ?? '-'}%</b><span>CPU</span></div>
          <div className="stat"><b>{last('host.mem')?.toFixed(0) ?? '-'}%</b><span>Memory</span></div>
          <div className="stat"><b>{last('host.disk')?.toFixed(0) ?? '-'}%</b><span>Disk</span></div>
        </div>
        {can('admin') && <button className="btn" onClick={() => setLimits(true)}><Bell />Alert limits</button>}
        <RangePicker value={range} onChange={setRange} />
      </div>
      {!data ? <div className="grid cols-2"><div className="sk block" /><div className="sk block" /></div> : (
        <div className="grid cols-2 stagger">
          <div className="card card-body"><div className="label row" style={{ marginBottom: 10 }}><Cpu width={13} />CPU</div>
            <LineChart height={170} max={100} from={data.from} to={data.to} series={[{ label: 'CPU', points: toPoints(data.series['host.cpu']), unit: '%', color: 'var(--info)' }]} /></div>
          <div className="card card-body"><div className="label row" style={{ marginBottom: 10 }}><MemoryStick width={13} />Memory</div>
            <LineChart height={170} max={100} from={data.from} to={data.to} series={[{ label: 'Memory', points: toPoints(data.series['host.mem']), unit: '%', color: 'var(--ok)' }]} /></div>
          <div className="card card-body" style={{ gridColumn: '1 / -1' }}><div className="label row" style={{ marginBottom: 10 }}><HardDrive width={13} />Disk (stacks folder)</div>
            <LineChart height={110} max={100} from={data.from} to={data.to} series={[{ label: 'Disk', points: toPoints(data.series['host.disk']), unit: '%', color: 'var(--warn)' }]} /></div>
        </div>
      )}
      {docker && (
        <div className="card">
          <div className="card-head"><h3 className="grow">Containers (last hour)</h3>
            <div className="seg"><button className={sort === 'mem' ? 'active' : ''} onClick={() => setSort('mem')}>By memory</button><button className={sort === 'cpu' ? 'active' : ''} onClick={() => setSort('cpu')}>By CPU</button></div></div>
          {!cts ? <div className="card-body"><Skeleton lines={5} /></div> : !list.length ? <Empty icon={<Cpu />}>No samples yet. Containers are measured every minute.</Empty> : (
            <div style={{ overflowX: 'auto' }}><table className="table"><thead><tr><th>Container</th><th>CPU</th><th /><th>Memory</th><th /></tr></thead><tbody>
              {list.map((c) => (
                <tr key={c.name}>
                  <td>{c.name}</td>
                  <td className="mono" style={{ width: 70 }}>{c.cpu.at(-1)?.toFixed(1) ?? '-'}%</td>
                  <td style={{ width: 110 }}><Sparkline values={c.cpu} width={100} /></td>
                  <td className="mono" style={{ width: 90 }}>{bytes(c.mem.at(-1) ?? 0)}</td>
                  <td style={{ width: 110 }}><Sparkline values={c.mem} width={100} /></td>
                </tr>
              ))}
            </tbody></table></div>
          )}
        </div>
      )}
      {docker && <TopConsumers />}
      {limits && <LimitsEditor onClose={() => setLimits(false)} />}
    </div>
  );
}

interface Top { name: string; cpu: number; cpuPeak: number; mem: number; memPeak: number; net: number }
/** Who used the most over a longer period: averages and peaks. */
function TopConsumers() {
  const [range, setRange] = useState<Range>('7d');
  const [by, setBy] = useState<'mem' | 'cpu' | 'net'>('mem');
  const { data } = useApi<Top[]>(`/api/metrics/top?range=${range}`, { interval: 300000 });
  const list = [...(data ?? [])].sort((a, b) => b[by] - a[by]).slice(0, 15);
  const max = Math.max(1, ...list.map((x) => x[by]));
  return (
    <div className="card">
      <div className="card-head wrap"><h3 className="grow">Top consumers</h3>
        <div className="seg">{(['mem', 'cpu', 'net'] as const).map((k) => <button key={k} className={by === k ? 'active' : ''} onClick={() => setBy(k)}>{k === 'mem' ? 'Memory' : k === 'cpu' ? 'CPU' : 'Network'}</button>)}</div>
        <RangePicker value={range} onChange={setRange} /></div>
      {!data ? <div className="card-body"><Skeleton lines={5} /></div> : !list.length ? <Empty icon={<Cpu />}>No data for this period yet.</Empty> : (
        <div style={{ overflowX: 'auto' }}><table className="table"><thead><tr><th>Container</th><th style={{ width: '35%' }} /><th>CPU avg / peak</th><th>Memory avg / peak</th><th>Network avg</th></tr></thead><tbody>
          {list.map((c) => (
            <tr key={c.name}>
              <td>{c.name}</td>
              <td><div className="meter" style={{ gridTemplateColumns: '1fr' }}><div className="bar"><i style={{ width: `${(c[by] / max) * 100}%` }} /></div></div></td>
              <td className="mono" style={{ fontSize: 12 }}>{c.cpu.toFixed(1)}% / {c.cpuPeak.toFixed(0)}%</td>
              <td className="mono" style={{ fontSize: 12 }}>{bytes(c.mem)} / {bytes(c.memPeak)}</td>
              <td className="mono" style={{ fontSize: 12 }}>{bytes(c.net)}/s</td>
            </tr>
          ))}
        </tbody></table></div>
      )}
    </div>
  );
}

function LimitsEditor({ onClose }: { onClose: () => void }) {
  const { data, reload } = useApi<{ cpu: number; mem: number; disk: number; minutes: number }>('/api/metrics/limits');
  const toast = useToast();
  const [v, setV] = useState<typeof data>(undefined);
  const cur = v ?? data;
  return (
    <Modal title="Alert limits" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!cur} onClick={async () => { try { await api.put('/api/metrics/limits', cur); reload(); toast.ok('Saved'); onClose(); } catch (e) { toast.error(e); } }}>Save</AsyncButton></>}>
      {!cur ? <Skeleton lines={4} /> : <>
        <p className="dim" style={{ margin: 0, fontSize: 13 }}>A “System” notification is sent when a value stays over its limit, and again when it recovers. 100 turns a limit off.</p>
        <div className="grid cols-3">
          {(['cpu', 'mem', 'disk'] as const).map((k) => (
            <label key={k} className="field"><span>{k === 'mem' ? 'Memory' : k === 'disk' ? 'Disk' : 'CPU'} over (%)</span><input className="input" type="number" min={1} max={100} value={cur[k]} onChange={(e) => setV({ ...cur, [k]: Number(e.target.value) })} /></label>
          ))}
        </div>
        <label className="field" style={{ maxWidth: 220 }}><span>For at least (minutes)</span><input className="input" type="number" min={1} max={120} value={cur.minutes} onChange={(e) => setV({ ...cur, minutes: Number(e.target.value) })} /></label>
      </>}
    </Modal>
  );
}

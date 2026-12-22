import { useState } from 'react';
import { Wrench } from 'lucide-react';
import { api } from '../api.ts';
import { useApi, useLive } from '../hooks.ts';
import { useAuth } from '../auth.tsx';
import { Modal, useToast } from './Feedback.tsx';
import { AsyncButton, Menu, Switch } from './Bits.tsx';
import { duration } from '../format.ts';
import type { Stack } from '../types.ts';

export interface Work { until: number; note: string; by: string; all: boolean; stacks: string[]; monitors: number[] }

const TIMES: [number, string][] = [[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [480, '8 hours'], [1440, '1 day']];

/** Quiet alerts while someone works on the server: everything, or chosen stacks and monitors. */
export function MaintenanceDialog({ stacks = [], monitors = [], onClose }: { stacks?: string[]; monitors?: number[]; onClose: () => void }) {
  const { docker } = useAuth();
  const toast = useToast();
  const { data: st } = useApi<{ stacks: Stack[] }>(docker ? '/api/stacks?host=local' : null);
  const { data: mo } = useApi<{ id: number; name: string; group: string | null }[]>('/api/monitors');
  const [all, setAll] = useState(!stacks.length && !monitors.length);
  const [minutes, setMinutes] = useState(60);
  const [note, setNote] = useState('');
  const [s, setS] = useState(new Set(stacks));
  const [m, setM] = useState(new Set(monitors));
  const flip = <T,>(set: Set<T>, x: T) => { const n = new Set(set); if (!n.delete(x)) n.add(x); return n; };
  return (
    <Modal wide title="Maintenance" onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!all && !s.size && !m.size} onClick={async () => {
        try { await api.put('/api/maintenance', { minutes, note, all, stacks: [...s], monitors: [...m] }); onClose(); } catch (e) { toast.error(e); }
      }}><Wrench />Start</AsyncButton></>}>
      <p className="muted" style={{ margin: 0 }}>Alerts are not sent out while you work, they only stay in the list in Trinity. A monitor that is down does not count as an outage. It ends by itself; whatever is still down then is reported.</p>
      <div className="grid cols-2">
        <label className="field"><span>For</span><select className="input" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{TIMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field"><span>Note (optional)</span><input className="input" maxLength={200} placeholder="Shown on status pages" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <Switch on={all} onChange={setAll} label="Everything on this server" />
      {!all && <div className="grid cols-2">
        <Checks title="Stacks" items={(st?.stacks ?? []).map((x) => ({ id: x.name, name: x.name }))} on={s} flip={(x) => setS(flip(s, x))} />
        <Checks title="Monitors" items={mo ?? []} on={m} flip={(x) => setM(flip(m, x))} />
      </div>}
    </Modal>
  );
}

export function Checks<T extends string | number>({ title, items, on, flip }: { title: string; items: { id: T; name: string }[]; on: Set<T>; flip: (id: T) => void }) {
  return (
    <fieldset className="checks"><legend className="label">{title}</legend>
      {items.map((x) => <label key={x.id}><input type="checkbox" checked={on.has(x.id)} onChange={() => flip(x.id)} /><span className="ellipsis">{x.name}</span></label>)}
      {!items.length && <span className="dim">None</span>}
    </fieldset>
  );
}

/** In the top bar while maintenance goes on. */
export function MaintenanceChip() {
  const { data, reload } = useApi<Work | null>('/api/maintenance', { interval: 30_000 });
  useLive(() => reload(), (e) => e.type === 'maintenance');
  const { can } = useAuth();
  const toast = useToast();
  if (!data) return null;
  const what = data.all ? 'everything' : `${data.stacks.length + data.monitors.length} chosen`;
  return (
    <Menu trigger={(t) => <button className="btn sm maintenance" onClick={t}><Wrench /><span className="hide-sm">Maintenance · </span>{duration(Math.max(60, (data.until - Date.now()) / 1000))}</button>}>
      <div className="hint label">{what} · by {data.by}{data.note ? ` · ${data.note}` : ''}</div>
      {can('operator') && <button onClick={async () => { try { await api.del('/api/maintenance'); reload(); } catch (e) { toast.error(e); } }}>End now</button>}
    </Menu>
  );
}

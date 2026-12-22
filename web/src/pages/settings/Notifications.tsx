import { useState } from 'react';
import { Plus, Send, Pencil, Trash2, BellRing, Globe, AlertTriangle, CalendarClock } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Switch, Skeleton, Empty } from '../../ui/Bits.tsx';
import { ago } from '../../format.ts';
import { tr } from '../../i18n.ts';

interface Field { key: string; label: string; type?: 'text' | 'password' | 'number' | 'bool' | 'textarea'; required?: boolean; placeholder?: string; help?: string }
interface Types { types: { id: string; label: string; fields: Field[] }[]; events: Record<string, string> }
interface Channel { id: number; type: string; name: string; config: Record<string, string>; events: string[]; enabled: boolean; mine: boolean; lastSentAt: number | null; lastError: string | null }

export default function Notifications() {
  const { can } = useAuth();
  const { data: types } = useApi<Types>('/api/notify/types');
  const { data: channels, reload } = useApi<Channel[]>('/api/notify/channels');
  const [edit, setEdit] = useState<Partial<Channel> | null>(null);
  const toast = useToast();
  const dialog = useDialog();
  const shared = channels ?? [];

  return (
    <div className="col" style={{ gap: 18 }}>
      {!can('admin') && <div className="note-box">Notifications go out through the channels an admin sets up here (Discord, email, Telegram…). The bell in the top bar shows them inside Trinity.</div>}
      {can('admin') && <General />}
      {can('admin') && <Digest />}
      {can('admin') && (
        <div className="card">
          <div className="card-head"><BellRing width={16} /><h3 className="grow">Channels</h3><button className="btn sm primary" onClick={() => setEdit({ events: Object.keys(types?.events ?? {}), enabled: true })}><Plus />Add channel</button></div>
          {!channels || !types ? <div className="card-body"><Skeleton lines={3} /></div> : shared.length === 0 ? (
            <Empty icon={<BellRing />}>No channels yet. Add Discord, Telegram, ntfy, email or any other - as many as you like.</Empty>
          ) : (
            <div className="col" style={{ gap: 0 }}>
              {shared.map((c) => (
                <div key={c.id} className="row wrap channel-row">
                  <Switch on={c.enabled} onChange={async (v) => { await api.put(`/api/notify/channels/${c.id}`, { enabled: v }); reload(); }} />
                  <div className="grow" style={{ minWidth: 200 }}>
                    <b style={{ fontWeight: 500 }}>{c.name}</b> <span className="pill">{types.types.find((t) => t.id === c.type)?.label ?? c.type}</span>
                    <div className="dim" style={{ fontSize: 12, marginTop: 4 }}>{c.events.map((e) => tr(types.events[e] ?? e).split(/[ ,(]/)[0]).join(' · ') || 'no events'}{c.lastSentAt ? ` · last sent ${ago(c.lastSentAt)}` : ''}</div>
                    {c.lastError && <div className="row" style={{ fontSize: 12, color: 'var(--danger)', gap: 6, marginTop: 4 }}><AlertTriangle width={12} />{c.lastError}</div>}
                  </div>
                  <AsyncButton className="btn sm" onClick={async () => { try { await api.post(`/api/notify/channels/${c.id}/test`); toast.ok('Test sent'); } catch (e) { toast.error(e); } reload(); }}><Send />Test</AsyncButton>
                  <button className="btn sm ghost icon" onClick={() => setEdit(c)}><Pencil /></button>
                  <button className="btn sm ghost icon" onClick={async () => {
                    if (!(await dialog.confirm(`Remove “${c.name}”?`, undefined, { confirm: 'Remove', danger: true }))) return;
                    await api.del(`/api/notify/channels/${c.id}`); reload();
                  }}><Trash2 /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {edit && types && <ChannelEditor types={types} channel={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function EventPicker({ events, value, onChange }: { events: Record<string, string>; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      {Object.entries(events).map(([k, label]) => (
        <Switch key={k} on={value.includes(k)} label={tr(label)} onChange={(on) => onChange(on ? [...value, k] : value.filter((x) => x !== k))} />
      ))}
    </div>
  );
}

function General() {
  const { data, reload } = useApi<{ publicUrl: string; updateCheckHours: number }>('/api/notify/settings');
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [hours, setHours] = useState<number | null>(null);
  if (!data) return <div className="card card-body"><Skeleton lines={2} /></div>;
  const u = url ?? data.publicUrl;
  const h = hours ?? data.updateCheckHours;
  const dirty = u !== data.publicUrl || h !== data.updateCheckHours;
  return (
    <div className="card">
      <div className="card-head"><Globe width={16} /><h3 className="grow">General</h3></div>
      <div className="card-body grid cols-2">
        <label className="field"><span>Trinity address</span>
          <input className="input" placeholder={location.origin} value={u} onChange={(e) => setUrl(e.target.value)} />
          <small>Used for links in messages. {!data.publicUrl && <button className="btn ghost sm" style={{ height: 20, padding: '0 6px' }} onClick={() => setUrl(location.origin)}>Use {location.origin}</button>}</small>
        </label>
        <label className="field"><span>Check for image updates every</span>
          <select className="input" value={h} onChange={(e) => setHours(Number(e.target.value))}>
            {[0, 1, 3, 6, 12, 24, 48].map((x) => <option key={x} value={x}>{x === 0 ? 'Never (manual only)' : `${x} hour${x > 1 ? 's' : ''}`}</option>)}
          </select>
          <small>Uses Docker's own registry access. Docker Hub rate limits apply to frequent checks.</small>
        </label>
        <div style={{ gridColumn: '1 / -1' }}>
          <AsyncButton className="btn primary" disabled={!dirty} onClick={async () => {
            try { await api.patch('/api/notify/settings', { publicUrl: u, updateCheckHours: h }); setUrl(null); setHours(null); reload(); toast.ok('Saved'); } catch (e) { toast.error(e); }
          }}>Save</AsyncButton>
        </div>
      </div>
    </div>
  );
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Digest() {
  type Conf = { every: 'off' | 'day' | 'week'; hour: number; weekday: number };
  const { data, reload } = useApi<Conf>('/api/notify/digest');
  const toast = useToast();
  if (!data) return <div className="card card-body"><Skeleton lines={2} /></div>;
  const save = async (p: Partial<Conf>) => { try { await api.put('/api/notify/digest', { ...data, ...p }); reload(); } catch (e) { toast.error(e); } };
  return (
    <div className="card">
      <div className="card-head"><CalendarClock width={16} /><h3 className="grow">Summary</h3>
        <AsyncButton className="btn sm" onClick={async () => { try { await api.post('/api/notify/digest/send'); toast.ok('Summary sent'); } catch (e) { toast.error(e); } }}><Send />Send now</AsyncButton></div>
      <div className="card-body col" style={{ gap: 12 }}>
        <div className="grid cols-3">
          <label className="field"><span>How often</span><select className="input" value={data.every} onChange={(e) => save({ every: e.target.value as Conf['every'] })}><option value="off">Never</option><option value="day">Every day</option><option value="week">Every week</option></select></label>
          {data.every === 'week' && <label className="field"><span>Day</span><select className="input" value={data.weekday} onChange={(e) => save({ weekday: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{DAYS[d]}</option>)}</select></label>}
          {data.every !== 'off' && <label className="field"><span>At</span><select className="input" value={data.hour} onChange={(e) => save({ hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></label>}
        </div>
        <small className="dim">One message with outages, waiting updates, backups and disk space, to every channel that has “Summary” on.</small>
      </div>
    </div>
  );
}

function ChannelEditor({ types, channel, onClose, onSaved }: { types: Types; channel: Partial<Channel>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [type, setType] = useState(channel.type ?? '');
  const [name, setName] = useState(channel.name ?? '');
  const [cfg, setCfg] = useState<Record<string, string>>(channel.config ?? {});
  const [events, setEvents] = useState<string[]>(channel.events ?? Object.keys(types.events));
  const def = types.types.find((t) => t.id === type);
  const choosable = types.types;

  if (!type) {
    return (
      <Modal title="Add channel" onClose={onClose}>
        <div className="choice" style={{ gridTemplateColumns: '1fr 1fr' }}>
          {choosable.map((t) => <button key={t.id} onClick={() => { setType(t.id); setName(t.label); }}><div><b>{t.label}</b></div></button>)}
        </div>
      </Modal>
    );
  }
  const save = async () => {
    try {
      if (channel.id) await api.put(`/api/notify/channels/${channel.id}`, { name, config: cfg, events });
      else await api.post('/api/notify/channels', { type, name, config: cfg, events, enabled: true });
      onSaved();
    } catch (e) { toast.error(e); }
  };
  return (
    <Modal title={channel.id ? `Edit channel: ${def?.label}` : `New channel: ${def?.label}`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><AsyncButton className="btn primary" disabled={!name} onClick={save}>Save</AsyncButton></>}>
      <label className="field"><span>Name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
      {def?.fields.map((f) => f.type === 'bool' ? (
        <Switch key={f.key} on={cfg[f.key] === 'true'} label={tr(f.label)} onChange={(v) => setCfg({ ...cfg, [f.key]: String(v) })} />
      ) : (
        <label key={f.key} className="field"><span>{tr(f.label)}{f.required ? '' : <span className="dim"> (optional)</span>}</span>
          {f.type === 'textarea'
            ? <textarea className="input mono" rows={3} placeholder={f.placeholder} value={cfg[f.key] ?? ''} onChange={(e) => setCfg({ ...cfg, [f.key]: e.target.value })} />
            : <input className="input" type={f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text'} placeholder={f.placeholder} autoComplete="off"
                value={cfg[f.key] ?? ''} onChange={(e) => setCfg({ ...cfg, [f.key]: e.target.value })} />}
          {f.help && <small>{tr(f.help)}</small>}
        </label>
      ))}
      <div className="field"><span>What to send</span><EventPicker events={types.events} value={events} onChange={setEvents} /></div>
    </Modal>
  );
}

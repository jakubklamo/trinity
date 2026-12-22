import { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Plug, CheckCircle2, Search, Sparkles } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Skeleton, Empty } from '../../ui/Bits.tsx';
import { AppIcon } from '../dashboard/Tiles.tsx';
import { tr } from '../../i18n.ts';

interface Field { key: string; label: string; type?: 'text' | 'password' | 'textarea'; required?: boolean; help?: string }
interface Type { id: string; label: string; widget: string; icon: string; url?: string; fields: Field[] }
interface Detected { type: string; container: string; stack?: string; url: string; config: Record<string, string>; added: boolean }
interface Item { id: number; type: string; name: string; label: string; icon: string; widget: string; url?: string; config?: Record<string, string> }

const WIDGET: Record<string, string> = { downloads: 'Downloads & queue', media: 'Who is watching', arr: 'Queue & upcoming', dns: 'Blocked queries', stats: 'Status & numbers' };

export default function Integrations() {
  const { data: types } = useApi<Type[]>('/api/integrations/types');
  const { data: list, reload } = useApi<Item[]>('/api/integrations');
  const [edit, setEdit] = useState<Partial<Item> | null>(null);
  const dialog = useDialog();
  const { data: found } = useApi<Detected[]>('/api/integrations/detect');
  const fresh = (found ?? []).filter((d) => !d.added);
  const label = (t: string) => types?.find((x) => x.id === t)?.label ?? t;
  const addFrom = (d: Detected) => setEdit({ type: d.type, name: label(d.type), url: d.url, config: d.config });
  // opened from a stack page: Settings → Integrations?add=<container>
  const want = new URLSearchParams(location.search).get('add');
  useEffect(() => {
    const d = want && found?.find((x) => x.container === want);
    if (d && types) { addFrom(d); history.replaceState(null, '', location.pathname); }
  }, [want, found, types]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="col" style={{ gap: 18 }}>
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>Trinity talks to these services on the server, so API keys never reach the browser. Add one here, then place it on a dashboard with an <b>Integration</b> tile.</p>
      {fresh.length > 0 && types && (
        <div className="card">
          <div className="card-head"><Sparkles width={16} /><h3 className="grow">Running in Docker</h3><span className="dim" style={{ fontSize: 12 }}>Found on this server, not connected yet</span></div>
          <table className="table"><tbody>{fresh.map((d) => (
            <tr key={d.container}>
              <td style={{ width: 54 }}><AppIcon icon={types.find((t) => t.id === d.type)?.icon} title={label(d.type)} /></td>
              <td><b style={{ fontWeight: 500 }}>{label(d.type)}</b><div className="dim mono" style={{ fontSize: 11 }}>{d.container}{d.stack ? ` · ${d.stack}` : ''} · {d.url}</div></td>
              <td className="dim hide-sm" style={{ fontSize: 12 }}>{d.config.apiKey ? 'address and API key found' : 'address found'}</td>
              <td className="actions"><button className="btn sm primary" onClick={() => addFrom(d)}><Plus />Add</button></td>
            </tr>
          ))}</tbody></table>
        </div>
      )}
      <div className="card">
        <div className="card-head"><Plug width={16} /><h3 className="grow">Services</h3><button className="btn sm primary" onClick={() => setEdit({})}><Plus />Add integration</button></div>
        {!list ? <div className="card-body"><Skeleton lines={3} /></div> : list.length === 0 ? (
          <Empty icon={<Plug />}>Nothing connected yet. More than 80 services are supported, and “Custom JSON API” shows values from anything else with a JSON endpoint. Services can run on any server: Trinity reaches them by URL.</Empty>
        ) : (
          <table className="table"><tbody>{list.map((i) => (
            <tr key={i.id}>
              <td style={{ width: 54 }}><AppIcon icon={i.icon} title={i.name} /></td>
              <td><b style={{ fontWeight: 500 }}>{i.name}</b><div className="dim mono" style={{ fontSize: 11 }}>{i.url}</div></td>
              <td className="dim hide-sm">{i.label} · {WIDGET[i.widget]}</td>
              <td className="actions">
                <button className="btn sm ghost icon" onClick={() => setEdit(i)}><Pencil /></button>
                <button className="btn sm ghost icon" onClick={async () => {
                  if (!(await dialog.confirm(`Remove ${i.name}?`, 'Dashboard tiles using it will show a notice.', { confirm: 'Remove', danger: true }))) return;
                  await api.del(`/api/integrations/${i.id}`); reload();
                }}><Trash2 /></button>
              </td>
            </tr>
          ))}</tbody></table>
        )}
      </div>
      {edit && types && <Editor types={types} item={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function Editor({ types, item, onClose, onSaved }: { types: Type[]; item: Partial<Item>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [type, setType] = useState(item.type ?? '');
  const [name, setName] = useState(item.name ?? '');
  const [url, setUrl] = useState(item.url ?? '');
  const [cfg, setCfg] = useState<Record<string, string>>(item.config ?? {});
  const [tested, setTested] = useState(false);
  const [q, setQ] = useState('');
  const def = types.find((t) => t.id === type);

  if (!def) {
    const shown = types.filter((t) => !q || `${t.label} ${t.id} ${WIDGET[t.widget]}`.toLowerCase().includes(q.toLowerCase()));
    return (
      <Modal title="Add integration" onClose={onClose}>
        <div className="search"><Search /><input className="input" style={{ width: '100%' }} autoFocus placeholder="Search services" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="choice" style={{ gridTemplateColumns: '1fr 1fr', maxHeight: '60vh', overflow: 'auto' }}>
          {!shown.length && <span className="dim" style={{ fontSize: 13 }}>Nothing matches. “Custom JSON API” works with anything that has a JSON endpoint.</span>}
          {shown.map((t) => (
            <button key={t.id} onClick={() => { setType(t.id); setName(t.label); if (t.url) setUrl(t.url); }}>
              <AppIcon icon={t.icon} title={t.label} /><div><b>{t.label}</b><small>{WIDGET[t.widget]}</small></div>
            </button>
          ))}
        </div>
      </Modal>
    );
  }
  const payload = { type, name, url, config: cfg, id: item.id };
  return (
    <Modal title={<span className="row"><AppIcon icon={def.icon} title={def.label} />{item.id ? `Edit ${item.name}` : def.label}</span>} onClose={onClose}
      footer={<>
        <AsyncButton className="btn" disabled={!url} onClick={async () => { try { await api.post('/api/integrations/test', payload); setTested(true); toast.ok('Connected'); } catch (e) { setTested(false); toast.error(e); } }}>
          {tested ? <CheckCircle2 /> : null}Test connection
        </AsyncButton>
        <span className="grow" />
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <AsyncButton className="btn primary" disabled={!url || !name} onClick={async () => {
          try {
            if (item.id) await api.put(`/api/integrations/${item.id}`, { name, url, config: cfg });
            else await api.post('/api/integrations', { type, name, url, config: cfg });
            onSaved();
          } catch (e) { toast.error(e); }
        }}>Save</AsyncButton>
      </>}>
      {!item.id && item.url && <div className="note-box" style={{ fontSize: 12.5 }}>Filled in from the running container{cfg.apiKey ? ', including the API key from its config file' : ''}. Test the connection, then save.</div>}
      <label className="field"><span>Name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
      {!def.url && <label className="field"><span>URL</span><input className="input mono" placeholder="http://192.168.1.10:8080" value={url} onChange={(e) => { setUrl(e.target.value); setTested(false); }} />
        <small>As Trinity's server reaches it (container name, LAN IP or domain). Self-signed HTTPS is fine.</small></label>}
      {def.fields.map((f) => (
        <label key={f.key} className="field"><span>{tr(f.label)}{f.required ? '' : <span className="dim"> (optional)</span>}</span>
          {f.type === 'textarea'
            ? <textarea className="input mono" rows={4} value={cfg[f.key] ?? ''} onChange={(e) => { setCfg({ ...cfg, [f.key]: e.target.value }); setTested(false); }} />
            : <input className="input" type={f.type === 'password' ? 'password' : 'text'} autoComplete="off" value={cfg[f.key] ?? ''} onChange={(e) => { setCfg({ ...cfg, [f.key]: e.target.value }); setTested(false); }} />}
          {f.help && <small>{tr(f.help)}</small>}
        </label>
      ))}
    </Modal>
  );
}

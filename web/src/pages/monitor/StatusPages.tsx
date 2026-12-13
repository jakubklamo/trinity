import { useState } from 'react';
import { Plus, Globe, ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Empty, Skeleton, Dot } from '../../ui/Bits.tsx';
import { statusDot, type Monitor } from './shared.tsx';

interface Page { id: number; slug: string; title: string; description: string | null; monitors: number[] }

export default function StatusPages() {
  const { data, reload } = useApi<Page[]>('/api/status-pages');
  const { can } = useAuth();
  const dialog = useDialog();
  const [edit, setEdit] = useState<Partial<Page> | null>(null);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row"><p className="dim grow" style={{ margin: 0, fontSize: 13 }}>Public, read-only pages for family or users: only the names, state and uptime of the monitors you pick. No login needed.</p>
        {can('operator') && <button className="btn primary" onClick={() => setEdit({ monitors: [] })}><Plus />New status page</button>}</div>
      {!data ? <Skeleton lines={3} /> : !data.length ? <div className="card"><Empty icon={<Globe />}>No status pages yet.</Empty></div> : (
        <div className="card"><table className="table"><tbody>{data.map((p) => (
          <tr key={p.id}>
            <td><b style={{ fontWeight: 500 }}>{p.title}</b><div className="dim" style={{ fontSize: 12 }}>{p.monitors.length} monitors</div></td>
            <td><a className="port" href={`/status/${p.slug}`} target="_blank" rel="noreferrer">/status/{p.slug} <ExternalLink width={11} /></a></td>
            <td className="actions">{can('operator') && <>
              <button className="btn sm ghost icon" onClick={() => setEdit(p)}><Pencil /></button>
              <button className="btn sm ghost icon" onClick={async () => { if (await dialog.confirm(`Delete “${p.title}”?`, undefined, { confirm: 'Delete', danger: true })) { await api.del(`/api/status-pages/${p.id}`); reload(); } }}><Trash2 /></button>
            </>}</td>
          </tr>
        ))}</tbody></table></div>
      )}
      {edit && <Editor page={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function Editor({ page, onClose, onSaved }: { page: Partial<Page>; onClose: () => void; onSaved: () => void }) {
  const { data: monitors } = useApi<Monitor[]>('/api/monitors');
  const toast = useToast();
  const [p, setP] = useState<Partial<Page>>(page);
  const sel = new Set(p.monitors ?? []);
  return (
    <Modal title={p.id ? 'Edit status page' : 'New status page'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <AsyncButton className="btn primary" disabled={!p.title || !p.slug} onClick={async () => {
          try {
            const body = { slug: p.slug, title: p.title, description: p.description || undefined, monitors: p.monitors ?? [] };
            if (p.id) await api.put(`/api/status-pages/${p.id}`, body); else await api.post('/api/status-pages', body);
            onSaved();
          } catch (e) { toast.error(e); }
        }}>Save</AsyncButton></>}>
      <label className="field"><span>Title</span><input className="input" value={p.title ?? ''} onChange={(e) => setP({ ...p, title: e.target.value, slug: p.id || p.slug ? p.slug : e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })} /></label>
      <label className="field"><span>Address</span><input className="input mono" value={p.slug ?? ''} onChange={(e) => setP({ ...p, slug: e.target.value.toLowerCase() })} /><small>{location.origin}/status/{p.slug || '…'}</small></label>
      <label className="field"><span>Description <span className="dim">(optional)</span></span><textarea className="input" rows={2} value={p.description ?? ''} onChange={(e) => setP({ ...p, description: e.target.value })} /></label>
      <div className="field"><span>Monitors</span>
        <div className="col" style={{ gap: 4, maxHeight: 260, overflow: 'auto' }}>
          {(monitors ?? []).map((m) => (
            <label key={m.id} className="check" style={{ padding: '4px 0' }}>
              <input type="checkbox" checked={sel.has(m.id)} onChange={(e) => setP({ ...p, monitors: e.target.checked ? [...sel, m.id] : [...sel].filter((x) => x !== m.id) })} />
              <Dot state={statusDot(m.status)} />{m.name}{m.group && <span className="dim">· {m.group}</span>}
            </label>
          ))}
        </div>
      </div>
    </Modal>
  );
}

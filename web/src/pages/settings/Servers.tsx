import { useState } from 'react';
import { Plus, Trash2, Pencil, Network, Copy, KeyRound, CheckCircle2, ArrowUpCircle } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Empty, Skeleton, Dot } from '../../ui/Bits.tsx';

interface Host { id: number; name: string; url?: string }
interface Status { id: number; ok: boolean; error?: string; warning?: string; version?: string; outdated?: boolean; docker?: string | null; hostname?: string | null; containers?: { running: number; total: number } | null }

const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

export default function Servers() {
  const { data, reload } = useApi<{ agent: boolean; hosts: Host[] }>('/api/hosts');
  const { data: status, reload: reloadStatus } = useApi<Status[]>('/api/hosts/status');
  const { data: release } = useApi<{ version: string }>('/api/release');
  const dialog = useDialog();
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<Host> | null>(null);
  return (
    <div className="col" style={{ gap: 18 }}>
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>
        Manage Docker on other machines from here. Install Trinity on each one as usual and give it an agent token; this Trinity then forwards
        stacks, containers, logs, images, networks, metrics, automation and backups to it. Pick the server in the sidebar under Docker.
      </p>
      {data?.agent && <div className="note-box">This Trinity itself is an agent (TRINITY_AGENT_TOKEN is set), so another Trinity can manage it.</div>}
      <div className="card">
        <div className="card-head"><Network width={16} /><h3 className="grow">Servers</h3><button className="btn sm primary" onClick={() => setEdit({})}><Plus />Add server</button></div>
        {!data ? <div className="card-body"><Skeleton lines={3} /></div> : !data.hosts.length ? (
          <Empty icon={<Network />}>Only this server so far.</Empty>
        ) : (
          <table className="table"><tbody>{data.hosts.map((h) => {
            const s = status?.find((x) => x.id === h.id);
            return (
              <tr key={h.id}>
                <td><span className="row"><Dot state={!s ? 'unknown' : s.ok ? 'running' : 'error'} /><span><b style={{ fontWeight: 500 }}>{h.name}</b><div className="dim mono" style={{ fontSize: 11 }}>{h.url}</div></span></span></td>
                <td className="dim" style={{ fontSize: 12 }}>{!s ? 'checking…' : !s.ok ? <span style={{ color: 'var(--danger)' }}>{s.error}</span> : s.warning ? <span style={{ color: 'var(--warn)' }}>{s.warning}</span> : `${s.hostname} · Docker ${s.docker} · ${s.containers?.running}/${s.containers?.total} running · Trinity ${s.version}`}
                  {s?.outdated && <div style={{ color: 'var(--warn)', marginTop: 3 }}>Older than this Trinity ({release?.version}); newer features may not work there.</div>}</td>
                <td className="actions">
                  {s?.outdated && <AsyncButton className="btn sm" onClick={async () => {
                    if (!(await dialog.confirm(`Update Trinity on ${h.name}?`, 'It restarts there and is unreachable for a moment. Its other stacks keep running.', { confirm: 'Update' }))) return;
                    try {
                      const r = await api.post<{ builds: boolean }>(`/api/hosts/${h.id}/update`);
                      toast.info(r.builds ? `${h.name} builds Trinity from its own source code: pull the new code there first, otherwise the version stays the same` : `${h.name} is updating, check again in a minute`);
                      setTimeout(reloadStatus, 60_000);
                    } catch (e) { toast.error(e); }
                  }}><ArrowUpCircle />Update</AsyncButton>}
                  <button className="btn sm ghost icon" onClick={() => setEdit(h)}><Pencil /></button>
                  <button className="btn sm ghost icon" onClick={async () => { if (await dialog.confirm(`Remove ${h.name}?`, 'Trinity on that machine keeps running; it is just no longer managed from here.', { confirm: 'Remove', danger: true })) { await api.del(`/api/hosts/${h.id}`); reload(); reloadStatus(); } }}><Trash2 /></button>
                </td>
              </tr>
            );
          })}</tbody></table>
        )}
      </div>
      {edit && <Editor host={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); reloadStatus(); }} />}
    </div>
  );
}

function Editor({ host, onClose, onSaved }: { host: Partial<Host>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [h, setH] = useState({ name: host.name ?? '', url: host.url ?? 'http://', token: host.id ? '••••••••' : newToken() });
  const [ok, setOk] = useState<string | null>(null);
  const snippet = `    environment:\n      TRINITY_AGENT_TOKEN: "${h.token}"`;
  return (
    <Modal wide title={host.id ? `Edit ${host.name}` : 'Add a Docker server'} onClose={onClose}
      footer={<>
        <AsyncButton className="btn" onClick={async () => {
          try { const r = await api.post<Status>('/api/hosts/test', { ...h, id: host.id }); setOk(r.warning ?? `${r.hostname} · Docker ${r.docker} · ${r.containers?.running}/${r.containers?.total} running`); } catch (e) { setOk(null); toast.error(e); }
        }}>{ok ? <CheckCircle2 /> : null}Test</AsyncButton>
        {ok && <span className="dim" style={{ fontSize: 12.5 }}>{ok}</span>}
        <span className="grow" />
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <AsyncButton className="btn primary" disabled={!h.name || h.url.length < 10} onClick={async () => {
          try { if (host.id) await api.put(`/api/hosts/${host.id}`, h); else await api.post('/api/hosts', h); onSaved(); } catch (e) { toast.error(e); }
        }}>Save</AsyncButton>
      </>}>
      {!host.id && (
        <div className="note-box col" style={{ gap: 8 }}>
          <div><b>1.</b> On the other machine, install Trinity as usual and add this to its <span className="mono">compose.yaml</span>, then restart it:</div>
          <pre className="mono" style={{ margin: 0, padding: 10, background: 'var(--editor-bg)', borderRadius: 6, fontSize: 12, overflowX: 'auto' }}>{snippet}</pre>
          <div className="row"><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(snippet); toast.ok('Copied'); }}><Copy />Copy</button>
            <button className="btn sm ghost" onClick={() => setH({ ...h, token: newToken() })}><KeyRound />New token</button></div>
          <div><b>2.</b> Enter its address below. Use HTTPS (port 6483) or a private network: the token gives full control of Docker there.</div>
        </div>
      )}
      <div className="grid cols-2">
        <label className="field"><span>Name</span><input className="input" placeholder="e.g. NAS" value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} /></label>
        <label className="field"><span>Address</span><input className="input mono" placeholder="https://192.168.1.20:6483" value={h.url} onChange={(e) => { setH({ ...h, url: e.target.value }); setOk(null); }} /></label>
      </div>
      <label className="field"><span>Agent token</span><input className="input mono" value={h.token} onChange={(e) => { setH({ ...h, token: e.target.value }); setOk(null); }} /></label>
    </Modal>
  );
}

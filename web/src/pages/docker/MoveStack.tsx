import { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { currentHost, setHost } from '../../host.ts';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton } from '../../ui/Bits.tsx';

interface Repo { id: number; name: string; kind: string; location: string }
interface Outside { stack: string; folders: { path: string; choice: 'include' | 'skip' | 'new' }[] }

/** Moves a stack with its data to another server, through a backup repository. */
export default function MoveStack({ name, onClose }: { name: string; onClose: () => void }) {
  const from = currentHost();
  const { data: hosts } = useApi<{ hosts: { id: number; name: string }[] }>('/api/hosts');
  const { data: repos } = useApi<Repo[]>('/api/backup/repos');
  const { data: outside } = useApi<Outside[]>('/api/backup/outside');
  const targets = [{ id: 'local', name: 'This server' }, ...(hosts?.hosts ?? []).map((h) => ({ id: String(h.id), name: h.name }))].filter((h) => h.id !== from);
  const [to, setTo] = useState('');
  const [repo, setRepo] = useState(0);
  const [folder, setFolder] = useState('');
  const [log, setLog] = useState<string | null>(null);
  const [state, setState] = useState<'running' | 'ok' | 'failed'>('running');
  const toast = useToast();
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [log]);
  const target = to || targets[0]?.id || '';
  const chosen = repos?.find((r) => r.id === repo) ?? repos?.find((r) => r.kind !== 'local') ?? repos?.[0];
  const missing = outside?.find((o) => o.stack === name)?.folders.filter((f) => f.choice !== 'include') ?? [];

  const go = async () => {
    try {
      const { job } = await api.post<{ job: { id: string } }>('/api/hosts/move', { stack: name, from, to: target, repo: chosen!.id, folder });
      setLog('');
      // the task runs on this server, also when the Docker pages show another one
      await api.stream('GET', `/api/jobs/${job.id}/stream?host=local`, undefined, (o) => {
        if (o.t === 'out') setLog((l) => (l ?? '') + o.d);
        else if (o.t === 'exit') setState(o.code === 0 ? 'ok' : 'failed');
      });
    } catch (e) { toast.error(e); }
  };
  return (
    <Modal wide title={`Move ${name} to another server`} onClose={onClose} footer={log === null ? <>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!target || !chosen} onClick={go}><ArrowRightLeft />Move</AsyncButton>
    </> : <>
      <span className="grow dim" style={{ fontSize: 12.5 }}>{state === 'running' ? 'You can close this, it goes on.' : state === 'ok' ? 'Moved.' : 'Not moved. The stack keeps running where it was.'}</span>
      {state === 'ok' && <button className="btn primary" onClick={() => { onClose(); setHost(target); }}>Open the other server</button>}
      <button className="btn" onClick={onClose}>Close</button></>}>
      {log !== null ? <pre ref={pre} className="mono code-preview" style={{ maxHeight: 360, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{log || 'Starting…'}</pre> : !repos ? null : !repos.length ? (
        <div className="note-box">The files travel through a backup repository that both servers reach. Add one in Backups first: S3, B2 or a REST server.</div>
      ) : <>
        <p className="muted" style={{ margin: 0 }}>Its folder, volumes and included outside folders are copied while it runs. Then it is stopped for a moment, the last changes are copied, and it starts on the other server. Here it is taken down, but its files and volumes stay until you delete them.</p>
        <div className="grid cols-2">
          <label className="field"><span>Move to</span><select className="input" value={target} onChange={(e) => setTo(e.target.value)}>{targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="field"><span>Through the repository</span><select className="input" value={chosen?.id} onChange={(e) => setRepo(Number(e.target.value))}>{repos.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        </div>
        {chosen?.kind === 'local' && <div className="note-box">{chosen.location} is a folder. This works only when it is the same shared drive on both servers.</div>}
        {missing.length > 0 && <div className="note-box">These folders are not part of its backups and do not move: {missing.map((m) => m.path).join(', ')}. Include them in Backups, or make them available on the other server first.</div>}
        <label className="field"><span>Folder there (optional)</span><input className="input mono" placeholder="e.g. media" value={folder} onChange={(e) => setFolder(e.target.value)} /></label>
        <small className="dim">Networks shared with other stacks, for example with a reverse proxy, must exist on the other server. DNS and proxy records are not changed.</small>
      </>}
    </Modal>
  );
}

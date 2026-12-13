import { useMemo, useState } from 'react';
import { Plus, Archive, Database, Pencil, Trash2, RotateCcw, Play, CheckCircle2, RefreshCw } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { AsyncButton, Empty, Skeleton, Switch } from '../../ui/Bits.tsx';
import { bytes, dateTime, ago } from '../../format.ts';
import type { Stack } from '../../types.ts';
import FleetBackups from './FleetBackups.tsx';

interface Repo { id: number; name: string; kind: 'local' | 's3' | 'b2' | 'rest'; location: string; env: Record<string, string> }
interface Snap { id: string; short: string; time: string; paths: string[]; stack?: string; size?: number; added?: number }

const KINDS: { id: Repo['kind']; label: string; placeholder: string; env: string[]; help: string }[] = [
  { id: 'local', label: 'Folder on the host', placeholder: '/mnt/backup/trinity', env: [], help: 'Absolute path on the Docker host (a NAS mount works too).' },
  { id: 's3', label: 'S3 compatible', placeholder: 's3:https://s3.eu-central-1.amazonaws.com/bucket/trinity', env: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'], help: 'AWS, MinIO, Wasabi, Garage, Cloudflare R2…' },
  { id: 'b2', label: 'Backblaze B2', placeholder: 'b2:bucket-name:trinity', env: ['B2_ACCOUNT_ID', 'B2_ACCOUNT_KEY'], help: 'Application key ID and key.' },
  { id: 'rest', label: 'restic REST server', placeholder: 'rest:https://user:pass@backup.lan:8000/trinity', env: [], help: 'rest-server, e.g. on another machine.' },
];

export default function Backups() {
  const { can } = useAuth();
  const { data: repos, reload } = useApi<Repo[]>('/api/backup/repos');
  const { data: stacks } = useApi<{ stacks: Stack[] }>('/api/stacks');
  const [repoId, setRepoId] = useState<number | null>(null);
  const repo = repos?.find((r) => r.id === repoId) ?? repos?.[0];
  const [edit, setEdit] = useState<Partial<Repo> | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  const task = useTask();
  const dialog = useDialog();
  const { data: hosts } = useApi<{ hosts: unknown[] }>('/api/hosts');

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow"><div className="label">Docker</div><h1>Backups</h1><p>Stack folders and their Docker volumes, encrypted and deduplicated with restic. Schedule them in Automation.</p></div>
        {can('admin') && <button className="btn" onClick={() => setEdit({ kind: 'local' })}><Plus />Add repository</button>}
      </div>
      {!!hosts?.hosts.length && can('operator') && <FleetBackups />}
      {!repos ? <Skeleton lines={4} /> : !repos.length ? (
        <div className="card"><Empty icon={<Database />}>No backup repository yet. {can('admin') ? 'Add one: a folder on the host, S3, B2 or a restic REST server.' : 'An admin has to add one first.'}</Empty></div>
      ) : (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-head"><Database width={16} /><h3 className="grow">Repositories</h3></div>
            <table className="table"><tbody>{repos.map((r) => (
              <tr key={r.id} style={{ cursor: 'pointer', background: r.id === repo?.id ? 'rgba(var(--accent-rgb), .03)' : undefined }} onClick={() => setRepoId(r.id)}>
                <td><b style={{ fontWeight: 500 }}>{r.name}</b>{r.id === repo?.id && <span className="pill" style={{ marginLeft: 8 }}>selected</span>}<div className="dim mono" style={{ fontSize: 11 }}>{r.location}</div></td>
                <td className="dim hide-sm">{KINDS.find((k) => k.id === r.kind)?.label}</td>
                <td className="actions" onClick={(e) => e.stopPropagation()}>
                  <AsyncButton className="btn sm" onClick={() => task('POST', `/api/backup/repos/${r.id}/check`)}><CheckCircle2 />Check</AsyncButton>
                  {can('admin') && <>
                    <button className="btn sm ghost icon" onClick={() => setEdit(r)}><Pencil /></button>
                    <button className="btn sm ghost icon" onClick={async () => { if (await dialog.confirm(`Remove ${r.name} from Trinity?`, 'The backups themselves stay where they are.', { confirm: 'Remove', danger: true })) { await api.del(`/api/backup/repos/${r.id}`); reload(); } }}><Trash2 /></button>
                  </>}
                </td>
              </tr>
            ))}</tbody></table>
          </div>
          {repo && <Snapshots repo={repo} stacks={stacks?.stacks ?? []} onBackup={setBackup} />}
        </>
      )}
      {edit && <RepoEditor repo={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {backup !== null && repo && <BackupNow repo={repo} stacks={stacks?.stacks ?? []} initial={backup} onClose={() => setBackup(null)} />}
    </div>
  );
}

function Snapshots({ repo, stacks, onBackup }: { repo: Repo; stacks: Stack[]; onBackup: (s: string) => void }) {
  const { data, error, reload } = useApi<Snap[]>(`/api/backup/snapshots?repo=${repo.id}`);
  const { can } = useAuth();
  const task = useTask();
  const dialog = useDialog();
  const byStack = useMemo(() => {
    const m = new Map<string, Snap[]>();
    for (const s of data ?? []) m.set(s.stack ?? '?', [...(m.get(s.stack ?? '?') ?? []), s]);
    return m;
  }, [data]);
  const names = [...new Set([...stacks.filter((s) => s.managed && !s.self).map((s) => s.name), ...byStack.keys()])].sort();
  return (
    <div className="card">
      <div className="card-head"><Archive width={16} /><h3 className="grow">Backups in {repo.name}</h3>
        <button className="btn sm ghost icon" title="Reload" onClick={reload}><RefreshCw /></button>
        <button className="btn sm primary" onClick={() => onBackup('')}><Play />Back up now</button></div>
      {error ? <div className="card-body"><div className="note-box">{error.message}</div></div> : !data ? <div className="card-body"><Skeleton lines={4} /></div> : (
        <table className="table"><tbody>{names.map((n) => {
          const list = byStack.get(n) ?? [];
          const last = list[0];
          return (
            <tr key={n}>
              <td><b style={{ fontWeight: 500 }}>{n}</b><div className="dim" style={{ fontSize: 12 }}>{list.length} backup{list.length === 1 ? '' : 's'}{last ? ` · last ${ago(Date.parse(last.time))}` : ' · never backed up'}</div></td>
              <td className="dim mono hide-sm" style={{ fontSize: 11.5 }}>{last?.size ? bytes(last.size) : ''}{last?.added != null ? ` (+${bytes(last.added)})` : ''}</td>
              <td className="actions">
                <button className="btn sm" onClick={() => onBackup(n)}><Play />Back up</button>
                {can('admin') && list.length > 0 && (
                  <select className="input" style={{ width: 200, height: 28, display: 'inline-block', marginLeft: 6 }} value="" onChange={async (e) => {
                    const snap = list.find((x) => x.id === e.target.value);
                    if (!snap) return;
                    if (!(await dialog.confirm(`Restore ${n}?`, `Files and volumes from ${dateTime(Date.parse(snap.time))} are written back. The stack is stopped during the restore and started again afterwards. Newer changes in those files are overwritten.`, { confirm: 'Restore', danger: true }))) return;
                    await task('POST', '/api/backup/restore', { stack: n, repo: repo.id, snapshot: snap.id });
                  }}>
                    <option value="">Restore from…</option>
                    {list.map((x) => <option key={x.id} value={x.id}>{dateTime(Date.parse(x.time))} · {x.short}</option>)}
                  </select>
                )}
              </td>
            </tr>
          );
        })}</tbody></table>
      )}
      {can('admin') && data && data.length > 0 && <div className="card-body dim" style={{ fontSize: 12 }}><RotateCcw width={12} /> Restores always use the stack's current folder and volumes.</div>}
    </div>
  );
}

function BackupNow({ repo, stacks, initial, onClose }: { repo: Repo; stacks: Stack[]; initial: string; onClose: () => void }) {
  const task = useTask();
  const [stack, setStack] = useState(initial || stacks.find((s) => s.managed && !s.self)?.name || '');
  const [stop, setStop] = useState(true);
  return (
    <Modal title="Back up now" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!stack} onClick={() => { onClose(); task('POST', '/api/backup/run', { stack, repo: repo.id, stop, keep: { daily: 7, weekly: 4, monthly: 6 } }); }}><Play />Start backup</button></>}>
      <label className="field"><span>Stack</span><select className="input" value={stack} onChange={(e) => setStack(e.target.value)}>{stacks.filter((s) => s.managed && !s.self).map((s) => <option key={s.name}>{s.name}</option>)}</select></label>
      <Switch on={stop} onChange={setStop} label="Stop the stack during the backup (recommended for databases)" />
      <small className="dim">Backs up the stack folder and all named volumes of its containers to {repo.name}. Keeps 7 daily, 4 weekly and 6 monthly backups.</small>
    </Modal>
  );
}

function RepoEditor({ repo, onClose, onSaved }: { repo: Partial<Repo>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [r, setR] = useState<Partial<Repo> & { password?: string }>({ ...repo, password: repo.id ? '••••••••' : '' });
  const kind = KINDS.find((k) => k.id === r.kind) ?? KINDS[0];
  return (
    <Modal title={r.id ? `Edit ${r.name}` : 'Add backup repository'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <AsyncButton className="btn primary" disabled={!r.name || !r.location} onClick={async () => {
          try { const body = { name: r.name, kind: r.kind, location: r.location, password: r.password, env: r.env ?? {} }; if (r.id) await api.put(`/api/backup/repos/${r.id}`, body); else await api.post('/api/backup/repos', body); onSaved(); } catch (e) { toast.error(e); }
        }}>Save</AsyncButton></>}>
      <div className="type-grid">{KINDS.map((k) => <button key={k.id} className={r.kind === k.id ? 'active' : ''} onClick={() => setR({ ...r, kind: k.id })}><b style={{ fontWeight: 500 }}>{k.label}</b></button>)}</div>
      <label className="field"><span>Name</span><input className="input" placeholder="e.g. NAS" value={r.name ?? ''} onChange={(e) => setR({ ...r, name: e.target.value })} /></label>
      <label className="field"><span>Location</span><input className="input mono" placeholder={kind.placeholder} value={r.location ?? ''} onChange={(e) => setR({ ...r, location: e.target.value })} /><small>{kind.help}</small></label>
      {kind.env.map((k) => (
        <label key={k} className="field"><span className="mono">{k}</span><input className="input" type={/KEY$|SECRET/.test(k) ? 'password' : 'text'} value={r.env?.[k] ?? ''} onChange={(e) => setR({ ...r, env: { ...r.env, [k]: e.target.value } })} /></label>
      ))}
      <label className="field"><span>Repository password</span><input className="input" type="password" autoComplete="new-password" value={r.password ?? ''} onChange={(e) => setR({ ...r, password: e.target.value })} />
        <small>Encrypts the backups. Store it somewhere else too: without it the backups cannot be restored.</small></label>
    </Modal>
  );
}

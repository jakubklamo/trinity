import { useRef, useState } from 'react';
import { Plus, Database, Pencil, Trash2, Play, CheckCircle2, CalendarClock, Download, FolderInput, Upload, ShieldCheck } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { AsyncButton, Empty, Skeleton, Switch } from '../../ui/Bits.tsx';
import { ago } from '../../format.ts';
import { currentHost } from '../../host.ts';
import type { Stack } from '../../types.ts';
import FleetBackups from './FleetBackups.tsx';
import BackupHistory from './BackupHistory.tsx';

export interface Repo { id: number; name: string; kind: 'local' | 's3' | 'b2' | 'rest'; location: string; env: Record<string, string> }
interface Outside { stack: string; folders: { path: string; services: string[]; choice: 'include' | 'skip' | 'new' }[] }
interface Verify { id: number; name: string; enabled: boolean; lastRun: number | null; lastStatus: string | null; action: { type: string; repo?: number } }

const KINDS: { id: Repo['kind']; label: string; placeholder: string; env: string[]; help: string }[] = [
  { id: 'local', label: 'Folder on the host', placeholder: '/mnt/backup/trinity', env: [], help: 'Absolute path on the Docker host (a NAS mount works too).' },
  { id: 's3', label: 'S3 compatible', placeholder: 's3:https://s3.eu-central-1.amazonaws.com/bucket/trinity', env: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'], help: 'AWS, MinIO, Wasabi, Garage, Cloudflare R2…' },
  { id: 'b2', label: 'Backblaze B2', placeholder: 'b2:bucket-name:trinity', env: ['B2_ACCOUNT_ID', 'B2_ACCOUNT_KEY'], help: 'Application key ID and key.' },
  { id: 'rest', label: 'restic REST server', placeholder: 'rest:https://user:pass@backup.lan:8000/trinity', env: [], help: 'rest-server, e.g. on another machine.' },
];

export default function Backups() {
  const { can, me } = useAuth();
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
        <div className="grow"><div className="label">Docker</div><h1>Backups</h1><p>Stack folders, their Docker volumes and Trinity itself, encrypted and deduplicated with restic. Schedule them in Automation.</p></div>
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
            {repo && can('operator') && <Tested repo={repo} />}
          </div>
          {can('operator') && <OutsideFolders />}
          {repo && <BackupHistory key={repo.id} repo={repo} stacks={stacks?.stacks ?? []} onBackup={setBackup} />}
        </>
      )}
      {me?.user.owner && currentHost() === 'local' && <OwnData />}
      {edit && <RepoEditor repo={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {backup !== null && repo && <BackupNow repo={repo} stacks={stacks?.stacks ?? []} initial={backup} onClose={() => setBackup(null)} />}
    </div>
  );
}

/** When the backups were last read back, and a weekly test with one click. */
function Tested({ repo }: { repo: Repo }) {
  const { data, reload } = useApi<Verify[]>('/api/schedules');
  const task = useTask();
  const toast = useToast();
  if (!data) return null;
  const s = data.find((x) => x.action.type === 'verify' && x.action.repo === repo.id);
  return (
    <div className="card-body row wrap" style={{ gap: 10, fontSize: 12.5 }}>
      <ShieldCheck width={14} />
      <span className="grow dim" style={{ minWidth: 200 }}>{!s ? 'A test reads the newest backup of every stack from start to end, so you know it can be restored.'
        : <>{s.name}: {s.lastRun ? <>last {ago(s.lastRun)} · <span style={s.lastStatus === 'ok' || s.lastStatus === 'running' ? undefined : { color: 'var(--danger)' }}>{s.lastStatus}</span></> : 'not run yet'}</>}</span>
      <AsyncButton className="btn sm" onClick={() => task('POST', `/api/backup/repos/${repo.id}/check`, { full: true })}><Play />Test now</AsyncButton>
      {!s && <AsyncButton className="btn sm" onClick={async () => {
        try { await api.post('/api/schedules', { name: `Test backups in ${repo.name}`, cron: '0 5 * * 0', enabled: true, action: { type: 'verify', repo: repo.id, full: true } }); toast.ok('Backups are tested every Sunday at 5:00'); reload(); } catch (e) { toast.error(e); }
      }}><CalendarClock />Test every week</AsyncButton>}
    </div>
  );
}

/** Host folders that containers use outside their stack's folder: nobody but the user knows if that is config or a film library. */
function OutsideFolders() {
  const { data, reload } = useApi<Outside[]>('/api/backup/outside');
  const toast = useToast();
  const [all, setAll] = useState(false);
  const rows = (data ?? []).flatMap((s) => s.folders.map((f) => ({ ...f, stack: s.stack })));
  const open = rows.filter((r) => r.choice === 'new');
  if (!rows.length) return null;
  const set = async (r: (typeof rows)[number], choice: 'include' | 'skip') => { try { await api.put('/api/backup/outside', { stack: r.stack, path: r.path, choice }); reload(); } catch (e) { toast.error(e); } };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><FolderInput width={16} /><h3 className="grow">Folders outside the stacks</h3>
        <button className="btn sm ghost" onClick={() => setAll(!all)}>{all ? 'Only undecided' : `Show all ${rows.length}`}</button></div>
      <div className="card-body dim" style={{ fontSize: 12.5 }}>{open.length
        ? <span style={{ color: 'var(--warn)' }}>These folders are not backed up yet. Include settings and data; leave out film libraries and other big folders you keep elsewhere.</span>
        : 'Every folder is decided. New ones show up here and in the output of the backup.'}</div>
      {(all || open.length > 0) && <table className="table"><tbody>{(all ? rows : open).map((r) => (
        <tr key={r.stack + r.path}>
          <td><span className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }}>{r.path}</span><div className="dim" style={{ fontSize: 11.5 }}>{r.stack}: {r.services.join(', ')}</div></td>
          <td className="actions"><div className="seg">
            <button className={r.choice === 'include' ? 'active' : ''} onClick={() => set(r, 'include')}>Back up</button>
            <button className={r.choice === 'skip' ? 'active' : ''} onClick={() => set(r, 'skip')}>Leave out</button>
          </div></td>
        </tr>
      ))}</tbody></table>}
    </div>
  );
}

/** Trinity's own database as one file, for moving to a new machine without a repository. */
function OwnData() {
  const { elevate } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><Database width={16} /><h3 className="grow">Trinity itself</h3></div>
      <div className="card-body col" style={{ gap: 12 }}>
        <span className="dim" style={{ fontSize: 12.5 }}>Backing up Trinity's own stack saves a consistent copy of its database, so a repository is all you need. You can also keep the database as a file: accounts, dashboards, monitors, schedules and settings, but not uploaded pictures and stack snapshots. It holds passwords and tokens, so store it safely.</span>
        <div className="row wrap" style={{ gap: 8 }}>
          <AsyncButton className="btn sm" onClick={async () => { try { if (await elevate()) window.location.assign('/api/backup/self/download'); } catch (e) { toast.error(e); } }}><Download />Download database</AsyncButton>
          <button className="btn sm" onClick={() => file.current?.click()}><Upload />Restore from a file</button>
          <input ref={file} type="file" accept=".db" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f || !(await dialog.confirm('Replace everything in Trinity?', `Accounts, dashboards, monitors and settings are replaced by ${f.name}. Trinity restarts and you sign in with the password from that file.`, { confirm: 'Replace', danger: true }))) return;
            try {
              if (!(await elevate())) return;
              const r = await fetch('/api/backup/self/restore', { method: 'POST', headers: { 'x-trinity': '1', 'content-type': 'application/octet-stream' }, body: f });
              if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`);
              toast.ok('Restored. Trinity is restarting…');
              setTimeout(() => window.location.assign('/'), 12_000);
            } catch (x) { toast.error(x); }
          }} />
        </div>
      </div>
    </div>
  );
}

function BackupNow({ repo, stacks, initial, onClose }: { repo: Repo; stacks: Stack[]; initial: string; onClose: () => void }) {
  const task = useTask();
  const [stack, setStack] = useState(initial || stacks.find((s) => s.managed)?.name || '');
  const [stop, setStop] = useState(true);
  return (
    <Modal title="Back up now" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!stack} onClick={() => { onClose(); task('POST', '/api/backup/run', { stack, repo: repo.id, stop, keep: { daily: 7, weekly: 4, monthly: 6 } }); }}><Play />Start backup</button></>}>
      <label className="field"><span>Stack</span><select className="input" value={stack} onChange={(e) => setStack(e.target.value)}>{stacks.filter((s) => s.managed || s.self).map((s) => <option key={s.name}>{s.name}</option>)}</select></label>
      {stacks.find((s) => s.name === stack)?.self ? <small className="dim">Trinity keeps running; its database is saved as a consistent copy.</small>
        : <Switch on={stop} onChange={setStop} label="Stop the stack during the backup (recommended for databases)" />}
      <small className="dim">Backs up the stack folder, all named volumes and the outside folders you included to {repo.name}. Keeps 7 daily, 4 weekly and 6 monthly backups.</small>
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

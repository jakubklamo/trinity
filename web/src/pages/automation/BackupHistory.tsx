import { useMemo, useState } from 'react';
import { Archive, ArrowLeft, Download, File, Folder, FolderSearch, HardDrive, History, Play, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { currentHost } from '../../host.ts';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { AsyncButton, Skeleton, Switch } from '../../ui/Bits.tsx';
import { bytes, dateTime, ago } from '../../format.ts';
import type { Stack } from '../../types.ts';
import type { Repo } from './Backups.tsx';

interface Snap { id: string; short: string; time: string; paths: string[]; stack?: string; server?: string; size?: number; added?: number; beforeRestore?: boolean; trinity?: boolean }
interface Entry { name: string; path: string; dir: boolean; size?: number; mtime?: string }
interface Group { stack: string; server?: string; list: Snap[] }

/** Every stack with its backups in one repository. */
export default function BackupHistory({ repo, stacks, onBackup }: { repo: Repo; stacks: Stack[]; onBackup: (s: string) => void }) {
  const [others, setOthers] = useState(false);
  const { data, error, reload } = useApi<Snap[]>(`/api/backup/snapshots?repo=${repo.id}${others ? '&all=1' : ''}`);
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    for (const s of stacks) if (s.managed || s.self) m.set(`/${s.name}`, { stack: s.name, list: [] });
    for (const s of data ?? []) {
      const k = `${s.server ?? ''}/${s.stack ?? '?'}`;
      if (!m.has(k)) m.set(k, { stack: s.stack ?? '?', server: s.server, list: [] });
      m.get(k)!.list.push(s);
    }
    return [...m].sort(([, a], [, b]) => (a.server ?? '').localeCompare(b.server ?? '') || a.stack.localeCompare(b.stack));
  }, [data, stacks]);
  const shown = groups.find(([k]) => k === open)?.[1];
  return (
    <div className="card">
      <div className="card-head"><Archive width={16} /><h3 className="grow">Backups in {repo.name}</h3>
        <button className="btn sm ghost icon" title="Reload" onClick={reload}><RefreshCw /></button>
        <button className="btn sm primary" onClick={() => onBackup('')}><Play />Back up now</button></div>
      {error ? <div className="card-body"><div className="note-box">{error.message}</div></div> : !data ? <div className="card-body"><Skeleton lines={4} /></div> : (
        <table className="table"><tbody>{groups.map(([k, g]) => {
          const last = g.list[0];
          return (
            <tr key={k}>
              <td><b style={{ fontWeight: 500 }}>{g.stack}</b>{g.server && <span className="pill" style={{ marginLeft: 8 }}>{g.server}</span>}
                <div className="dim" style={{ fontSize: 12 }}>{last ? <>{g.list.length} backup{g.list.length === 1 ? '' : 's'} · last {ago(Date.parse(last.time))}</> : 'never backed up'}</div></td>
              <td className="dim mono hide-sm" style={{ fontSize: 11.5 }}>{last?.size ? bytes(last.size) : ''}{last?.added != null ? ` (+${bytes(last.added)})` : ''}</td>
              <td className="actions">
                {!g.server && stacks.some((s) => s.name === g.stack) && <button className="btn sm" onClick={() => onBackup(g.stack)}><Play />Back up</button>}
                {g.list.length > 0 && <button className="btn sm" style={{ marginLeft: 6 }} onClick={() => setOpen(k)}><History />Backups</button>}
              </td>
            </tr>
          );
        })}</tbody></table>
      )}
      <div className="card-body"><Switch on={others} onChange={setOthers} label="Also show backups of other servers in this repository" /></div>
      {shown && <Snapshots repo={repo} group={shown} stacks={stacks} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

function Snapshots({ repo, group, stacks, onClose, onChanged }: { repo: Repo; group: Group; stacks: Stack[]; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const task = useTask();
  const dialog = useDialog();
  const [browse, setBrowse] = useState<Snap | null>(null);
  const [restore, setRestore] = useState<Snap | null>(null);
  if (restore) return <Restore repo={repo} snap={restore} group={group} stacks={stacks} onClose={() => setRestore(null)} onStarted={onClose} />;
  return (
    <Modal wide title={browse ? `${group.stack} · ${dateTime(Date.parse(browse.time))}` : `Backups of ${group.stack}`} onClose={onClose}>
      {browse ? <Browser repo={repo} snap={browse} onBack={() => setBrowse(null)} /> : (
        <table className="table"><tbody>{group.list.map((x) => (
          <tr key={x.id}>
            <td>{dateTime(Date.parse(x.time))}{x.beforeRestore && <span className="pill" style={{ marginLeft: 8 }}>before a restore</span>}<div className="dim mono" style={{ fontSize: 11 }}>{x.short}</div></td>
            <td className="dim mono hide-sm" style={{ fontSize: 11.5 }}>{x.size ? bytes(x.size) : ''}{x.added != null ? ` (+${bytes(x.added)})` : ''}</td>
            <td className="actions">
              {can('admin') && <>
                <button className="btn sm" onClick={() => setBrowse(x)}><FolderSearch />Browse</button>
                <button className="btn sm" style={{ marginLeft: 6 }} onClick={() => setRestore(x)}><RotateCcw />Restore</button>
                {!group.server && <button className="btn sm ghost icon" title="Delete this backup" onClick={async () => {
                  if (await dialog.confirm('Delete this backup?', `${group.stack} from ${dateTime(Date.parse(x.time))} cannot be restored after that.`, { confirm: 'Delete', danger: true }) && await task('POST', '/api/backup/forget', { repo: repo.id, snapshot: x.id })) onChanged();
                }}><Trash2 /></button>}
              </>}
            </td>
          </tr>
        ))}</tbody></table>
      )}
    </Modal>
  );
}

const rootLabel = (p: string) => (p.startsWith('/volumes/') ? `Volume ${p.slice(9)}` : p.startsWith('/host/') ? p.slice(5) : 'Stack folder');

function Browser({ repo, snap, onBack }: { repo: Repo; snap: Snap; onBack: () => void }) {
  const { elevate } = useAuth();
  const toast = useToast();
  const [path, setPath] = useState<string | null>(null);
  const root = path ? snap.paths.find((p) => path === p || path.startsWith(`${p}/`)) : undefined;
  const { data, error } = useApi<Entry[]>(path ? `/api/backup/files?${new URLSearchParams({ repo: String(repo.id), snapshot: snap.id, path })}` : null);
  const download = async (p: string, folder: boolean) => {
    try {
      if (!(await elevate())) return;
      const a = document.createElement('a');
      a.href = `/api/backup/download?${new URLSearchParams({ repo: String(repo.id), snapshot: snap.id, path: p, folder: folder ? '1' : '0', host: currentHost() })}`;
      a.download = '';
      a.click();
      toast.info('The download starts in a moment');
    } catch (e) { toast.error(e); }
  };
  const row = (e: Entry, label: string) => (
    <tr key={e.path} style={e.dir ? { cursor: 'pointer' } : undefined} onClick={e.dir ? () => setPath(e.path) : undefined}>
      <td><span className="row" style={{ gap: 8 }}>{path === null ? <HardDrive width={14} /> : e.dir ? <Folder width={14} /> : <File width={14} />}<span style={{ wordBreak: 'break-all' }}>{label}</span></span></td>
      <td className="dim mono hide-sm" style={{ fontSize: 11.5 }}>{e.size != null ? bytes(e.size) : ''}</td>
      <td className="dim hide-sm" style={{ fontSize: 11.5 }}>{e.mtime ? dateTime(Date.parse(e.mtime)) : ''}</td>
      <td className="actions" onClick={(ev) => ev.stopPropagation()}><AsyncButton className="btn sm ghost icon" title={e.dir ? 'Download as a zip' : 'Download'} onClick={() => download(e.path, e.dir)}><Download /></AsyncButton></td>
    </tr>
  );
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm ghost" onClick={() => (path === null ? onBack() : setPath(path === root ? null : path.slice(0, path.lastIndexOf('/'))))}><ArrowLeft />Back</button>
        <span className="dim mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{path && root ? `${rootLabel(root)}${path.slice(root.length)}` : ''}</span>
      </div>
      {path === null ? <table className="table"><tbody>{snap.paths.map((p) => row({ name: p, path: p, dir: true }, rootLabel(p)))}</tbody></table>
        : error ? <div className="note-box">{error.message}</div> : !data ? <Skeleton lines={5} />
          : !data.length ? <span className="dim">This folder is empty.</span>
            : <table className="table"><tbody>{data.map((e) => row(e, e.name))}</tbody></table>}
    </div>
  );
}

function Restore({ repo, snap, group, stacks, onClose, onStarted }: { repo: Repo; snap: Snap; group: Group; stacks: Stack[]; onClose: () => void; onStarted: () => void }) {
  const { confirmed, me } = useAuth();
  const toast = useToast();
  const task = useTask();
  const [exact, setExact] = useState(true);
  const [saveFirst, setSaveFirst] = useState(true);
  const [folder, setFolder] = useState('');
  // Trinity's own backup always goes to the Trinity that is running here, whatever its stack is called
  const target = snap.trinity ? stacks.find((s) => s.self) : stacks.find((s) => s.name === group.stack);
  const when = dateTime(Date.parse(snap.time));
  const go = async () => {
    try {
      const started = await confirmed(async () => {
        const p = target
          ? task('POST', '/api/backup/restore', { stack: target.name, repo: repo.id, snapshot: snap.id, exact, saveFirst, ...(group.server || target.name !== group.stack ? { from: group.stack } : {}) })
          : task('POST', '/api/backup/receive', { stack: group.stack, repo: repo.id, snapshot: snap.id, folder });
        await Promise.race([p, new Promise((r) => setTimeout(r, 800))]); // long enough to hear a refusal, the rest shows in the task console
        return true;
      });
      if (started) onStarted();
    } catch (e) { toast.error(e); }
  };
  const blocked = snap.trinity && (!target ? 'Trinity does not see its own stack here, so it cannot restore itself.' : !me?.user.owner ? 'Only the owner can restore Trinity itself.' : null);
  return (
    <Modal title={snap.trinity ? 'Restore Trinity' : target ? `Restore ${target.name}` : `Bring ${group.stack} here`} onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn danger-solid" disabled={!!blocked} onClick={go}><RotateCcw />Restore</AsyncButton></>}>
      {blocked ? <div className="note-box">{blocked}</div> : snap.trinity ? (
        <p className="muted" style={{ margin: 0 }}>Accounts, dashboards, monitors, schedules and settings go back to {when}. Trinity restarts and you sign in with the password from that time. The current database stays next to it as trinity.db.before-restore.</p>
      ) : target ? <>
        <p className="muted" style={{ margin: 0 }}>Files and volumes go back to {when}. The stack is stopped meanwhile and started again afterwards.</p>
        <Switch on={saveFirst} onChange={setSaveFirst} label="Back up the current state first, so this can be undone" />
        <Switch on={exact} onChange={setExact} label="Remove files that were created since then (databases need this)" />
        <small className="dim">Folders outside the stack folder are written back too, but nothing is ever removed from them.</small>
      </> : <>
        <p className="muted" style={{ margin: 0 }}>This server has no stack called {group.stack}. It is created from the backup of {when}, with its files and volumes, and started.</p>
        <label className="field"><span>Folder (optional)</span><input className="input mono" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="e.g. media" /><small>Where to put it inside the stacks folder.</small></label>
      </>}
    </Modal>
  );
}

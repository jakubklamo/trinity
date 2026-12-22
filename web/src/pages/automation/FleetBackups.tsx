import { useState } from 'react';
import { Server, ShieldCheck, AlertTriangle, CopyPlus } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Skeleton, Switch, Dot } from '../../ui/Bits.tsx';
import { ago } from '../../format.ts';
import { setHost } from '../../host.ts';

interface Row {
  id: string; name: string; ok: boolean; error?: string;
  repos?: { id: number; name: string; kind: string; location: string }[];
  schedules?: { id: number; name: string; cron: string; enabled: boolean; lastRun: number | null; lastStatus: string | null; next: number | null; stacks: string[] | 'all'; repo: string }[];
  stacks?: number; unprotected?: string[];
}

/** Backups of every Docker server at a glance, and one repository + schedule rolled out to all of them. */
export default function FleetBackups() {
  const { data, reload } = useApi<Row[]>('/api/hosts/backups');
  const { can } = useAuth();
  const [apply, setApply] = useState(false);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><Server width={16} /><h3 className="grow">All servers</h3>
        {can('admin') && <button className="btn sm" onClick={() => setApply(true)}><CopyPlus />Set up on other servers</button>}</div>
      {!data ? <div className="card-body"><Skeleton lines={3} /></div> : (
        <table className="table"><tbody>{data.map((r) => {
          const last = r.schedules?.filter((s) => s.lastRun).sort((a, b) => (b.lastRun ?? 0) - (a.lastRun ?? 0))[0];
          const failing = r.schedules?.some((s) => s.lastStatus && s.lastStatus !== 'ok' && s.lastStatus !== 'running');
          return (
            <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setHost(r.id)} title="Switch to this server">
              <td><span className="row"><Dot state={!r.ok || failing ? 'error' : r.unprotected?.length ? 'restarting' : 'running'} /><b style={{ fontWeight: 500 }}>{r.name}</b></span></td>
              {!r.ok ? <td colSpan={3} style={{ color: 'var(--danger)', fontSize: 12 }}>{r.error}</td> : <>
                <td className="dim" style={{ fontSize: 12 }}>{r.repos!.length ? r.repos!.map((x) => x.name).join(', ') : 'no repository'}</td>
                <td className="dim" style={{ fontSize: 12 }}>{last ? <>last run {ago(last.lastRun!)} · <span style={{ color: failing ? 'var(--danger)' : undefined }}>{failing ? 'failed' : last.lastStatus}</span></> : r.schedules!.length ? 'not run yet' : 'no backup schedule'}</td>
                <td style={{ fontSize: 12 }}>{r.unprotected!.length
                  ? <span style={{ color: 'var(--warn)' }} title={r.unprotected!.join('\n')}><AlertTriangle width={12} style={{ verticalAlign: -2 }} /> {r.unprotected!.length} of {r.stacks} stacks not backed up</span>
                  : <span className="dim"><ShieldCheck width={12} style={{ verticalAlign: -2 }} /> {r.stacks === 1 ? 'the only stack is covered' : `all ${r.stacks} stacks covered`}</span>}</td>
              </>}
            </tr>
          );
        })}</tbody></table>
      )}
      {apply && data && <Apply rows={data} onClose={() => setApply(false)} onDone={() => { setApply(false); reload(); }} />}
    </div>
  );
}

function Apply({ rows, onClose, onDone }: { rows: Row[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const local = rows.find((r) => r.id === 'local');
  const [repo, setRepo] = useState(local?.repos?.[0]?.id ?? 0);
  const [servers, setServers] = useState<string[]>(rows.filter((r) => r.ok && r.id !== 'local' && !r.schedules?.length).map((r) => r.id));
  const [name, setName] = useState('Nightly backup');
  const [cron, setCron] = useState('0 3 * * *');
  const [stop, setStop] = useState(true);
  const [verify, setVerify] = useState(true);
  const [keep, setKeep] = useState({ daily: 7, weekly: 4, monthly: 6 });
  const [result, setResult] = useState<{ name: string; ok: boolean; error?: string; note?: string }[] | null>(null);
  const src = local?.repos?.find((r) => r.id === repo);
  return (
    <Modal wide title="Back up every server" onClose={onClose} footer={<>
      <span className="grow" />
      <button className="btn ghost" onClick={result ? onDone : onClose}>{result ? 'Close' : 'Cancel'}</button>
      {!result && <AsyncButton className="btn primary" disabled={!repo || !servers.length} onClick={async () => {
        try { setResult(await api.post('/api/hosts/backups/apply', { repo, servers, name, cron, stop, keep, verify })); } catch (e) { toast.error(e); }
      }}>Set up</AsyncButton>}
    </>}>
      {!local?.repos?.length ? <div className="note-box">Add a backup repository on this server first; it is then copied to the others.</div> : <>
        <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Copies a repository of this server to the chosen servers and gives each a schedule that backs up all of its stacks, also ones added later. Servers sharing one repository keep their snapshots apart.</p>
        <label className="field"><span>Repository</span><select className="input" value={repo} onChange={(e) => setRepo(Number(e.target.value))}>{local.repos.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.location}</option>)}</select>
          {src?.kind === 'local' && <small style={{ color: 'var(--warn)' }}>A folder repository is a path on each server's own disk ({src.location}); use S3, B2 or a REST server to keep backups off the machines.</small>}</label>
        <div className="field"><span>Servers</span><div className="col" style={{ gap: 6 }}>
          {rows.map((r) => (
            <label key={r.id} className="row" style={{ gap: 8, opacity: r.ok ? 1 : 0.5 }}>
              <input type="checkbox" disabled={!r.ok} checked={servers.includes(r.id)} onChange={(e) => setServers(e.target.checked ? [...servers, r.id] : servers.filter((x) => x !== r.id))} />
              {r.name}<span className="dim" style={{ fontSize: 11.5 }}>{!r.ok ? 'unreachable' : r.schedules?.length ? `already has ${r.schedules.length} backup schedule${r.schedules.length > 1 ? 's' : ''}` : `${r.stacks} stacks`}</span>
            </label>
          ))}
        </div></div>
        <div className="grid cols-2">
          <label className="field"><span>Schedule name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field"><span>When (cron)</span><input className="input mono" value={cron} onChange={(e) => setCron(e.target.value)} /><small>0 3 * * * = every night at 3:00</small></label>
        </div>
        <div className="grid cols-3">{(['daily', 'weekly', 'monthly'] as const).map((k) => (
          <label key={k} className="field"><span>Keep {k}</span><input className="input" type="number" min={0} value={keep[k]} onChange={(e) => setKeep({ ...keep, [k]: Number(e.target.value) })} /></label>
        ))}</div>
        <Switch on={stop} onChange={setStop} label="Stop each stack during its backup (consistent databases)" />
        <Switch on={verify} onChange={setVerify} label="Also test the backups every Sunday at 5:00" />
        {result && <div className="col" style={{ gap: 4 }}>{result.map((r) => <div key={r.name} className="row" style={{ gap: 8, fontSize: 12.5 }}><Dot state={r.ok ? 'running' : 'error'} />{r.name}<span className="dim">{r.ok ? r.note ?? 'done' : r.error}</span></div>)}</div>}
      </>}
    </Modal>
  );
}

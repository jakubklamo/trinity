import { useEffect, useState } from 'react';
import { Plus, CalendarClock, Play, Pencil, Trash2 } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi, useLive } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Empty, Skeleton, Switch, Dot } from '../../ui/Bits.tsx';
import { ago, dateTime } from '../../format.ts';
import type { Stack } from '../../types.ts';

type Action =
  | { type: 'update'; stacks: 'all' | 'with-updates' | string[]; rollback: boolean }
  | { type: 'stack'; stack: string; action: 'start' | 'stop' | 'restart' | 'recreate' | 'pull' }
  | { type: 'prune' } | { type: 'check-updates' } | { type: 'scan' }
  | { type: 'backup'; stacks: string[] | 'all'; repo: number; stop: boolean; keep: { daily: number; weekly: number; monthly: number } }
  | { type: 'verify'; repo: number; full: boolean }
  | { type: 'exec'; container: string; command: string };
interface Schedule { id: number; name: string; cron: string; action: Action; enabled: boolean; catchUp?: boolean; lastRun: number | null; lastStatus: string | null; next: number | null; createdBy: string | null }

const PRESETS = [
  { label: 'Every night at 4:00', cron: '0 4 * * *' },
  { label: 'Sundays at 4:00', cron: '0 4 * * 0' },
  { label: 'Every hour', cron: '0 * * * *' },
  { label: 'Every 6 hours', cron: '0 */6 * * *' },
  { label: '1st of the month, 3:00', cron: '0 3 1 * *' },
];

export function describeCron(c: string) {
  const p = PRESETS.find((x) => x.cron === c);
  if (p) return p.label;
  const m = /^(\d+) (\d+) \* \* \*$/.exec(c);
  if (m) return `Daily at ${m[2]}:${m[1].padStart(2, '0')}`;
  return c;
}

export function describeAction(a: Action) {
  switch (a.type) {
    case 'update': return `Update ${a.stacks === 'all' ? 'all stacks' : a.stacks === 'with-updates' ? 'stacks with updates' : a.stacks.join(', ')}${a.rollback ? ', roll back on failure' : ''}`;
    case 'stack': return `${a.action[0].toUpperCase() + a.action.slice(1)} ${a.stack}`;
    case 'prune': return 'Remove dangling images';
    case 'check-updates': return 'Check registries for image updates';
    case 'scan': return 'Scan images in use for vulnerabilities';
    case 'backup': return `Back up ${a.stacks === 'all' ? 'all stacks' : a.stacks.join(', ')}`;
    case 'verify': return a.full ? 'Read the newest backup of every stack back' : 'Check the backup repository';
    case 'exec': return `Run in ${a.container}: ${a.command}`;
  }
}

export default function Automation() {
  const { data, reload } = useApi<Schedule[]>('/api/schedules', { interval: 30000 });
  useLive(() => reload(), (e) => e.type === 'schedules', 300);
  const dialog = useDialog();
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<Schedule> | null>(null);
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow"><div className="label">Docker</div><h1>Automation</h1><p>Scheduled updates with automatic rollback, restarts, backups, clean-ups and commands. Every run is a task in the queue.</p></div>
        <button className="btn primary" onClick={() => setEdit({ cron: '0 4 * * *', enabled: true, action: { type: 'update', stacks: 'with-updates', rollback: true } })}><Plus />New schedule</button>
      </div>
      {!data ? <div className="card card-body"><Skeleton lines={5} /></div> : !data.length ? (
        <div className="card"><Empty icon={<CalendarClock />}>Nothing scheduled. A good start: update stacks with updates every night at 4:00 and roll back if they do not come up healthy.</Empty></div>
      ) : (
        <div className="card stagger">
          {data.map((s) => (
            <div key={s.id} className="row wrap channel-row">
              <Switch on={s.enabled} onChange={async (v) => { await api.put(`/api/schedules/${s.id}`, { ...s, enabled: v }); reload(); }} />
              <div className="grow" style={{ minWidth: 220 }}>
                <b style={{ fontWeight: 500 }}>{s.name}</b> <span className="pill mono" title={s.cron}>{describeCron(s.cron)}</span>
                <div className="dim" style={{ fontSize: 12, marginTop: 4 }}>{describeAction(s.action)}</div>
                <div className="row dim" style={{ fontSize: 11.5, marginTop: 4, gap: 12 }}>
                  {s.next && <span>next {dateTime(s.next)}</span>}
                  {s.lastRun && <span className="row" style={{ gap: 6 }}><Dot state={s.lastStatus === 'ok' ? 'running' : s.lastStatus === 'running' ? 'restarting' : 'error'} />last {ago(s.lastRun)}{s.lastStatus && s.lastStatus !== 'ok' && s.lastStatus !== 'running' ? `: ${s.lastStatus}` : ''}</span>}
                </div>
              </div>
              <AsyncButton className="btn sm" onClick={async () => { try { const r = await api.post<{ jobs: number }>(`/api/schedules/${s.id}/run`); toast.ok(r.jobs ? `${r.jobs} task(s) queued` : 'Done'); reload(); } catch (e) { toast.error(e); } }}><Play />Run now</AsyncButton>
              <button className="btn sm ghost icon" onClick={() => setEdit(s)}><Pencil /></button>
              <button className="btn sm ghost icon" onClick={async () => { if (await dialog.confirm(`Delete “${s.name}”?`, undefined, { confirm: 'Delete', danger: true })) { try { await api.del(`/api/schedules/${s.id}`); reload(); } catch (e) { toast.error(e); } } }}><Trash2 /></button>
            </div>
          ))}
        </div>
      )}
      {edit && <Editor schedule={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function Editor({ schedule, onClose, onSaved }: { schedule: Partial<Schedule>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { me } = useAuth();
  const { data: stacks } = useApi<{ stacks: Stack[] }>('/api/stacks');
  const { data: repos } = useApi<{ id: number; name: string }[]>('/api/backup/repos');
  const [s, setS] = useState<Partial<Schedule>>(schedule);
  const [preview, setPreview] = useState<number[] | string>([]);
  const a = s.action!;
  const setA = (p: Partial<Action>) => setS({ ...s, action: { ...a, ...p } as Action });
  const names = (stacks?.stacks ?? []).filter((x) => x.composeFile && (!x.self || a.type === 'backup')).map((x) => x.name);
  useEffect(() => {
    const t = setTimeout(() => { api.post<{ runs: number[] }>('/api/schedules/preview', { cron: s.cron }).then((r) => setPreview(r.runs)).catch((e) => setPreview((e as Error).message)); }, 300);
    return () => clearTimeout(t);
  }, [s.cron]);
  const pickStacks = (value: string[], onChange: (v: string[]) => void) => (
    <div className="row wrap" style={{ gap: 6 }}>
      {names.map((n) => <button key={n} className={`pill${value.includes(n) ? ' solid' : ''}`} style={{ cursor: 'pointer' }} onClick={() => onChange(value.includes(n) ? value.filter((x) => x !== n) : [...value, n])}>{n}</button>)}
    </div>
  );
  const types: { id: Action['type']; label: string; owner?: boolean }[] = [
    { id: 'update', label: 'Update stacks' }, { id: 'backup', label: 'Back up stacks' }, { id: 'verify', label: 'Test backups' }, { id: 'stack', label: 'Stack action' },
    { id: 'check-updates', label: 'Check for updates' }, { id: 'prune', label: 'Prune images' }, { id: 'scan', label: 'Security scan' }, { id: 'exec', label: 'Run command', owner: true },
  ];
  const defaults: Record<Action['type'], Action> = {
    update: { type: 'update', stacks: 'with-updates', rollback: true }, backup: { type: 'backup', stacks: [], repo: repos?.[0]?.id ?? 0, stop: true, keep: { daily: 7, weekly: 4, monthly: 6 } },
    stack: { type: 'stack', stack: names[0] ?? '', action: 'restart' }, 'check-updates': { type: 'check-updates' }, prune: { type: 'prune' }, verify: { type: 'verify', repo: repos?.[0]?.id ?? 0, full: true }, scan: { type: 'scan' }, exec: { type: 'exec', container: '', command: '' },
  };
  return (
    <Modal wide title={s.id ? 'Edit schedule' : 'New schedule'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <AsyncButton className="btn primary" disabled={!s.name || typeof preview === 'string'} onClick={async () => {
          try { if (s.id) await api.put(`/api/schedules/${s.id}`, s); else await api.post('/api/schedules', s); onSaved(); } catch (e) { toast.error(e); }
        }}>Save</AsyncButton></>}>
      <label className="field"><span>Name</span><input className="input" placeholder="e.g. Nightly updates" value={s.name ?? ''} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
      <div className="field"><span>What</span>
        <div className="type-grid">{types.filter((t) => !t.owner || me?.user.owner).map((t) => <button key={t.id} className={a.type === t.id ? 'active' : ''} onClick={() => setS({ ...s, action: defaults[t.id] })}><b style={{ fontWeight: 500 }}>{t.label}</b></button>)}</div>
      </div>
      {a.type === 'update' && <>
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button className={a.stacks === 'with-updates' ? 'active' : ''} onClick={() => setA({ stacks: 'with-updates' })}>Stacks with updates</button>
          <button className={a.stacks === 'all' ? 'active' : ''} onClick={() => setA({ stacks: 'all' })}>All stacks</button>
          <button className={Array.isArray(a.stacks) ? 'active' : ''} onClick={() => setA({ stacks: [] })}>Chosen stacks</button>
        </div>
        {Array.isArray(a.stacks) && pickStacks(a.stacks, (v) => setA({ stacks: v }))}
        <Switch on={a.rollback} onChange={(v) => setA({ rollback: v })} label="Roll back automatically when the stack does not come up healthy within 2 minutes" />
        <small className="dim">Trinity's own stack is never updated automatically.</small>
      </>}
      {a.type === 'backup' && <>
        {!repos?.length ? <div className="note-box">Add a backup repository in Backups first.</div> : (
          <label className="field"><span>Repository</span><select className="input" value={a.repo} onChange={(e) => setA({ repo: Number(e.target.value) })}>{repos.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        )}
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button className={a.stacks === 'all' ? 'active' : ''} onClick={() => setA({ stacks: 'all' })}>All stacks</button>
          <button className={Array.isArray(a.stacks) ? 'active' : ''} onClick={() => setA({ stacks: [] })}>Chosen stacks</button>
        </div>
        {Array.isArray(a.stacks) && pickStacks(a.stacks, (v) => setA({ stacks: v }))}
        <Switch on={a.stop} onChange={(v) => setA({ stop: v })} label="Stop the stack during the backup (consistent databases)" />
        <div className="grid cols-3">{(['daily', 'weekly', 'monthly'] as const).map((k) => (
          <label key={k} className="field"><span>Keep {k}</span><input className="input" type="number" min={0} value={a.keep[k]} onChange={(e) => setA({ keep: { ...a.keep, [k]: Number(e.target.value) } })} /></label>
        ))}</div>
      </>}
      {a.type === 'verify' && <>
        {!repos?.length ? <div className="note-box">Add a backup repository in Backups first.</div> : (
          <label className="field"><span>Repository</span><select className="input" value={a.repo} onChange={(e) => setA({ repo: Number(e.target.value) })}>{repos.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        )}
        <Switch on={a.full} onChange={(v) => setA({ full: v })} label="Read the newest backup of every stack completely, like a restore that writes nowhere" />
        <small className="dim">Without it only the repository and a random 5 % of its data are checked, which is quicker and cheaper with online storage.</small>
      </>}
      {a.type === 'stack' && (
        <div className="grid cols-2">
          <label className="field"><span>Stack</span><select className="input" value={a.stack} onChange={(e) => setA({ stack: e.target.value })}>{names.map((n) => <option key={n}>{n}</option>)}</select></label>
          <label className="field"><span>Action</span><select className="input" value={a.action} onChange={(e) => setA({ action: e.target.value as 'restart' })}>{['restart', 'recreate', 'start', 'stop', 'pull'].map((x) => <option key={x}>{x}</option>)}</select></label>
        </div>
      )}
      {a.type === 'scan' && <small className="dim">Scans every image your containers use with Trivy and sends one security notification for what reaches the level set in Docker → Images. A weekly scan (e.g. 0 4 * * 0) catches new vulnerabilities in images you did not update.</small>}
      {a.type === 'exec' && (
        <div className="grid cols-2">
          <label className="field"><span>Container</span><input className="input mono" placeholder="e.g. nextcloud" value={a.container} onChange={(e) => setA({ container: e.target.value })} /></label>
          <label className="field"><span>Command (sh -c)</span><input className="input mono" placeholder="php occ files:scan --all" value={a.command} onChange={(e) => setA({ command: e.target.value })} /></label>
        </div>
      )}
      <div className="field"><span>When</span>
        <div className="row wrap" style={{ gap: 6 }}>{PRESETS.map((p) => <button key={p.cron} className={`pill${s.cron === p.cron ? ' solid' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setS({ ...s, cron: p.cron })}>{p.label}</button>)}</div>
        <input className="input mono" style={{ maxWidth: 260, marginTop: 6 }} value={s.cron ?? ''} onChange={(e) => setS({ ...s, cron: e.target.value })} />
        <small style={typeof preview === 'string' ? { color: 'var(--danger)' } : undefined}>{typeof preview === 'string' ? preview : `Next: ${preview.slice(0, 3).map((t) => dateTime(t)).join(' · ')}`}</small>
        <small>minute hour day month weekday, e.g. <span className="mono">30 3 * * 1-5</span> = weekdays at 3:30. Server time zone (TZ in compose).</small>
        <Switch on={s.catchUp ?? a.type === 'backup'} onChange={(v) => setS({ ...s, catchUp: v })} label="If Trinity was off at that time, run it when it starts" />
      </div>
    </Modal>
  );
}

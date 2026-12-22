import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { tr } from '../../i18n.ts';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { MoreHorizontal, Activity, ScrollText, FileCode2, KeyRound, History, Lock, Save, Rocket, CheckCircle2, Trash2, Camera, RotateCcw, Eye, FileText, ExternalLink, ShieldCheck, ArrowUpCircle, Copy, Plug, Gauge, GitBranch, GitCompare, ArrowRightLeft, Wrench } from 'lucide-react';
import { api, revalidate, ApiError } from '../../api.ts';
import { currentHost } from '../../host.ts';
import { useApi, useLive } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { AsyncButton, Dot, Menu, Skeleton, containerState, Empty, Spinner, BackButton } from '../../ui/Bits.tsx';
import Logs from '../../ui/Logs.tsx';
import { ago, bytes, dateTime } from '../../format.ts';
import type { Snapshot, Stack } from '../../types.ts';
import { useStacksMount, mountWarning, MountBanner } from './mount.tsx';
import LimitsCard from './LimitsCard.tsx';
import { STACK_ACTIONS, useStackAction, statusLabel, PortLinks, allowed, type StackAction } from './actions.tsx';
import { MaintenanceDialog } from '../../ui/Maintenance.tsx';
import { Diff } from '../../ui/Diff.tsx';
import { diffLines } from '../../diff.ts';
const GitTab = lazy(() => import('./GitTab.tsx'));
const MoveStack = lazy(() => import('./MoveStack.tsx'));
const ChangelogModal = lazy(() => import('../../ui/Changelog.tsx'));

const Editor = lazy(() => import('../../ui/Editor.tsx'));
const EditorFallback = () => <div className="editor"><div style={{ padding: 18 }}><Skeleton lines={12} /></div></div>;

export default function StackPage() {
  const params = useParams();
  const name = params.name!;
  const tab = (params['*'] ?? '').split('/')[0] || 'overview';
  const path = `/api/stacks/${encodeURIComponent(name)}`;
  const { data: s, error, reload } = useApi<Stack>(path, { interval: 20000 });
  useLive(() => reload(), (e) => e.type === 'stacks' || e.project === name || !e.project);
  const { can, me } = useAuth();
  const runAction = useStackAction();
  const dialog = useDialog();
  const task = useTask();
  const nav = useNavigate();
  const { data: hosts } = useApi<{ hosts: unknown[] }>('/api/hosts');
  const [move, setMove] = useState(false);
  const [work, setWork] = useState(false);

  if (error?.status === 404) return <div className="page"><Empty icon={<Activity />}>Stack “{name}” not found. <Link className="port" to="/docker">Back to stacks</Link></Empty></div>;

  const del = async () => {
    const v = await dialog.prompt(`Delete ${name}?`, { label: `Type “${name}” to confirm`, match: name }, {
      body: 'Runs `docker compose down`, keeps a final snapshot of the files, then deletes the stack folder. Named volumes are kept.', confirm: 'Delete stack', danger: true,
    });
    if (v === null) return;
    if (await task('DELETE', path, { confirm: v })) { revalidate('/api/stacks'); nav('/docker'); }
  };

  const tabs = [
    { id: 'overview', label: 'Overview', icon: Activity, show: true },
    { id: 'logs', label: 'Logs', icon: ScrollText, show: true },
    { id: 'compose', label: 'Compose', icon: FileCode2, show: can('operator') },
    { id: 'env', label: '.env', icon: KeyRound, show: can('operator') },
    { id: 'limits', label: 'Limits', icon: Gauge, show: true },
    { id: 'snapshots', label: 'Snapshots', icon: History, show: can('operator') },
    { id: 'git', label: 'Git', icon: GitBranch, show: can('operator') && (!!s?.managed || !!s?.git) },
  ].filter((t) => t.show);

  return (
    <div className="page">
      <BackButton to="/docker" label="Stacks" />
      <div className="page-head">
        <div className="grow">
          <div className="label row" style={{ gap: 8 }}>Stack {s?.folder ? <span className="dim">in {s.folder}</span> : null}{s && !s.managed && <span className="pill"><ExternalLink width={11} />external</span>}
            {s?.self && <span className="pill" title="Trinity runs in this stack: it can be updated and restarted, not stopped."><ShieldCheck width={11} />Trinity</span>}
            {!!s?.updates && <span className="pill update"><ArrowUpCircle width={11} />{s.updates} update{s.updates > 1 ? 's' : ''} available</span>}
            {!!s?.git?.behind && <Link className="pill update" to={`/docker/stacks/${name}/git`}><GitBranch width={11} />{s.git.behind} new commit{s.git.behind > 1 ? 's' : ''}</Link>}
          </div>
          <h1 className="row" style={{ gap: 14 }}>{s ? <Dot state={s.status} /> : <span className="sk" style={{ width: 9, height: 9, borderRadius: 9 }} />}{name}</h1>
          <p className="mono dim" style={{ fontSize: 12 }}>{s ? `${statusLabel[s.status]} · ${s.dir ?? 'files not reachable'}` : ' '}</p>
        </div>
        {can('operator') && s && (
          <div className="row wrap">
            <div className="btn-group">
              {s.status !== 'running' && <button className="btn" onClick={() => runAction(name, 'start')}><STACK_ACTIONS.start.icon />Start</button>}
              {s.status !== 'stopped' && s.status !== 'inactive' && allowed(s, 'stop') && <button className="btn" onClick={() => runAction(name, 'stop')}><STACK_ACTIONS.stop.icon />Stop</button>}
              <button className="btn" onClick={() => runAction(name, 'restart')} disabled={s.status === 'inactive'}><STACK_ACTIONS.restart.icon />Restart</button>
            </div>
            <button className="btn primary" onClick={() => runAction(name, 'update')} disabled={!s.composeFile}><STACK_ACTIONS.update.icon />Update & start</button>
            <Menu trigger={(t) => <button className="btn icon" onClick={t} aria-label="More"><MoreHorizontal /></button>}>
              {(['pull', 'recreate', 'down'] as StackAction[]).filter((a) => allowed(s, a)).map((a) => { const A = STACK_ACTIONS[a]; return <button key={a} onClick={() => runAction(name, a)} disabled={!s.composeFile}><A.icon />{A.label}</button>; })}
              {can('operator') && currentHost() === 'local' && <><div className="sep" /><button onClick={() => setWork(true)}><Wrench />Maintenance…</button></>}
              {me!.user.role === 'admin' && s.managed && !s.self && <><div className="sep" />{!!hosts?.hosts.length && <button onClick={() => setMove(true)}><ArrowRightLeft />Move to another server…</button>}<button onClick={del}><Trash2 />Delete stack…</button></>}
            </Menu>
          </div>
        )}
      </div>

      <MountBanner />
      {work && <MaintenanceDialog stacks={[name]} onClose={() => setWork(false)} />}
      {move && <Suspense fallback={null}><MoveStack name={name} onClose={() => setMove(false)} /></Suspense>}
      <div className="tabs">
        {tabs.map((t) => (
          <NavLink key={t.id} to={`/docker/stacks/${name}${t.id === 'overview' ? '' : `/${t.id}`}`} end className={tab === t.id ? 'active' : ''}><t.icon />{t.label}</NavLink>
        ))}
      </div>

      <div key={tab} className="fade-in">
        {tab === 'overview' && <Overview s={s} onAction={(a, svc) => runAction(name, a, svc)} />}
        {tab === 'logs' && <Logs src={`${path}/logs`} name={name} services={s?.services} />}
        {tab === 'compose' && <ComposeTab name={name} onSaved={reload} />}
        {tab === 'env' && <EnvTab name={name} />}
        {tab === 'snapshots' && <SnapshotsTab name={name} />}
        {tab === 'git' && <Suspense fallback={<Skeleton lines={5} />}><GitTab name={name} /></Suspense>}
        {tab === 'limits' && (s?.containers.length
          ? s.containers.map((c, i) => <LimitsCard key={c.id} id={c.id} title={c.service ?? c.name} help={i === 0} />)
          : <div className="card"><Empty icon={<Gauge />}>Limits are set per service once the stack has run. Start it, or set them for every service when deploying from Apps.</Empty></div>)}
      </div>
    </div>
  );
}

function Overview({ s, onAction }: { s?: Stack; onAction: (a: StackAction, svc?: string) => void }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const [news, setNews] = useState<string | null>(null);
  // services Trinity could show on the dashboard (integrations live on this server only)
  const { data: found } = useApi<{ container: string; type: string; added: boolean }[]>(can('admin') && currentHost() === 'local' ? '/api/integrations/detect' : null);
  if (!s) return <div className="card card-body"><Skeleton lines={5} /></div>;
  const services = s.services.length ? s.services : [...new Set(s.containers.map((c) => c.service ?? c.name))];
  const stuck = s.containers.filter((c) => c.state === 'restarting' || c.state === 'dead' || c.health === 'unhealthy');
  return (
    <>
    {stuck.length > 0 && (
      <div className="note-box row wrap" style={{ marginBottom: 14, gap: 12 }}>
        <span className="dot error" />
        <span className="grow"><b>{stuck.map((c) => c.service ?? c.name).join(', ')}</b>: {stuck.some((c) => c.state === 'restarting') ? 'restarting in a loop.' : 'the health check fails.'} <span>Check the logs; recreating the stack (down + up) often clears a stuck state.</span></span>
        {can('operator') && <button className="btn sm" onClick={() => onAction('recreate')}><STACK_ACTIONS.recreate.icon />Recreate stack</button>}
      </div>
    )}
    <div className="card">
      <div style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Service</th><th>State</th><th className="hide-sm">Image</th><th>Ports</th><th /></tr></thead>
          <tbody>
            {services.map((svc) => {
              const cs = s.containers.filter((c) => (c.service ?? c.name) === svc);
              const c = cs[0];
              return (
                <tr key={svc} style={c ? { cursor: 'pointer' } : undefined} onClick={() => c && nav(`/docker/containers/${c.id}`)}>
                  <td><span className="row"><Dot state={c ? containerState(c) : 'inactive'} /><span><b style={{ fontWeight: 500 }}>{svc}</b>{c?.self && <span className="pill" style={{ marginLeft: 8 }}><ShieldCheck width={11} />Trinity</span>}{cs.some((x) => x.update) && <button className="pill update" style={{ marginLeft: 8, cursor: 'pointer' }} title="What's new" onClick={(e) => { e.stopPropagation(); setNews(c!.image); }}><ArrowUpCircle width={11} />update · what's new</button>}{c && <div className="dim mono" style={{ fontSize: 11 }}>{c.name}{cs.length > 1 ? ` +${cs.length - 1}` : ''}</div>}</span>
                    {c && found?.some((f) => f.container === c.name && !f.added) && <Link className="btn sm ghost" style={{ marginLeft: 'auto' }} title="Show it on the dashboard with live data" to={`/settings/integrations?add=${encodeURIComponent(c.name)}`} onClick={(e) => e.stopPropagation()}><Plug />Add integration</Link>}</span></td>
                  <td className="dim">{c ? c.status : 'not created'}</td>
                  <td className="mono dim hide-sm ellipsis" style={{ maxWidth: 280 }}>{c?.image ?? '-'}</td>
                  <td>{c ? <PortLinks ports={cs.flatMap((x) => x.ports)} /> : <span className="dim">-</span>}</td>
                  <td className="actions" onClick={(e) => e.stopPropagation()}>
                    {can('operator') && (
                      <Menu trigger={(t) => <button className="btn ghost sm icon" onClick={t}><MoreHorizontal /></button>}>
                        <div className="hint label">{svc}</div>
                        {(['start', 'stop', 'restart', 'recreate', 'update', 'pull'] as StackAction[]).filter((a) => allowed(s, a, svc)).map((a) => { const A = STACK_ACTIONS[a]; return <button key={a} onClick={() => onAction(a, svc)} disabled={!s.composeFile && !['start', 'stop', 'restart'].includes(a)}><A.icon />{A.label}</button>; })}
                        {c && <><div className="sep" /><Link to={`/docker/containers/${c.id}`}><ScrollText />Logs & details</Link></>}
                      </Menu>
                    )}
                  </td>
                </tr>
              );
            })}
            {!services.length && <tr><td colSpan={5}><Empty icon={<Activity />}>No services found in the compose file.</Empty></td></tr>}
          </tbody>
        </table>
      </div>
    </div>
    {news && <Suspense fallback={null}><ChangelogModal image={news} onClose={() => setNews(null)} /></Suspense>}
    </>
  );
}

function ComposeTab({ name, onSaved }: { name: string; onSaved: () => void }) {
  const path = `/api/stacks/${encodeURIComponent(name)}`;
  const [file, setFile] = useState<{ file: string; content: string } | null>(null);
  const [value, setValue] = useState('');
  const [err, setErr] = useState('');
  const [check, setCheck] = useState<{ ok: boolean; output: string } | null>(null);
  const toast = useToast();
  const dialog = useDialog();
  const runAction = useStackAction();
  useEffect(() => {
    api.get<{ file: string; content: string }>(`${path}/compose`).then((f) => { setFile(f); setValue(f.content); }).catch((e) => setErr(e.message));
  }, [path]);
  const dirty = !!file && value !== file.content;
  const save = useCallback(async () => {
    try {
      await api.put(`${path}/compose`, { content: value });
      setFile((f) => (f ? { ...f, content: value } : f));
      setCheck(null);
      toast.ok(`${file?.file} saved · snapshot taken`);
      onSaved();
      return true;
    } catch (e) { toast.error(e); return false; }
  }, [path, value, file, toast, onSaved]);

  if (err) return <div className="error-box">{err}</div>;
  if (!file) return <EditorFallback />;
  return (
    <div className="editor">
      <div className="editor-bar">
        <FileCode2 width={15} className="dim" /><span className="mono">{file.file}</span>
        {dirty && <span className="pill">unsaved</span>}
        <span className="grow" />
        <AsyncButton className="btn sm" onClick={async () => {
          if (dirty && !(await save())) return;
          setCheck(await api.post<{ ok: boolean; output: string }>(`${path}/validate`));
        }}><CheckCircle2 />Validate</AsyncButton>
        <AsyncButton className="btn sm ghost" title="Save as a template in Apps" onClick={async () => {
          const t = await dialog.prompt('Save as template', { label: 'Template name', initial: name }, { confirm: 'Save' });
          if (!t) return;
          try { await api.post('/api/templates', { name: t, compose: value, description: `From stack ${name}` }); toast.ok('Saved to Apps'); } catch (e) { toast.error(e); }
        }}><Copy />Save as template</AsyncButton>
        <AsyncButton className="btn sm" disabled={!dirty} onClick={save}><Save />Save</AsyncButton>
        <AsyncButton className="btn sm primary" onClick={async () => { if (dirty && !(await save())) return; await runAction(name, 'start'); }}><Rocket />Save & deploy</AsyncButton>
      </div>
      {check && <div className={check.ok ? 'note-box' : 'error-box'} style={{ borderRadius: 0, borderLeft: 0, borderRight: 0, whiteSpace: 'pre-wrap', fontFamily: 'var(--mono)', fontSize: 12 }}>{check.ok ? '✓ docker compose config: valid' : check.output}</div>}
      <Suspense fallback={<div style={{ padding: 18 }}><Skeleton lines={12} /></div>}><Editor value={value} onChange={setValue} onSave={save} /></Suspense>
    </div>
  );
}

function EnvTab({ name }: { name: string }) {
  const path = `/api/stacks/${encodeURIComponent(name)}/env`;
  const { me, elevate } = useAuth();
  const toast = useToast();
  const [env, setEnv] = useState<{ exists: boolean; content: string } | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  const unlock = async () => {
    setBusy(true);
    try {
      if (!(await elevate())) return;
      const e = await api.get<{ exists: boolean; content: string }>(path);
      setEnv(e); setValue(e.content);
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const save = useCallback(async () => {
    try { await api.put(path, { content: value }); setEnv((e) => (e ? { exists: true, content: value } : e)); toast.ok('.env saved · snapshot taken'); }
    catch (e) {
      if ((e as ApiError).code === 'ELEVATION_REQUIRED' && (await elevate())) return save();
      toast.error(e);
    }
  }, [path, value, toast, elevate]);

  if (!me!.user.envAccess) {
    return <div className="card lock"><div className="ring"><Lock /></div><h3 style={{ margin: 0, fontWeight: 500 }}>No access to .env files</h3><p className="dim" style={{ margin: 0, maxWidth: 380 }}>Environment files often hold secrets. An administrator can grant you access in Settings → Users.</p></div>;
  }
  if (!env) {
    return (
      <div className="card lock ticks">
        <div className="ring"><Lock /></div>
        <h3 style={{ margin: 0, fontWeight: 500 }}>.env is locked</h3>
        <p className="dim" style={{ margin: 0, maxWidth: 380 }}>Confirm your password to view and edit secrets. Access stays open for 5 minutes and every read is logged.</p>
        <button className="btn primary" disabled={busy} onClick={unlock}>{busy ? <Spinner /> : <KeyRound />}Unlock</button>
      </div>
    );
  }
  const dirty = value !== env.content;
  return (
    <div className="editor">
      <div className="editor-bar">
        <KeyRound width={15} className="dim" /><span className="mono">.env</span>
        {!env.exists && <span className="pill">new file</span>}
        {dirty && <span className="pill">unsaved</span>}
        <span className="grow" />
        <button className="btn sm ghost" onClick={() => { setEnv(null); setValue(''); }}><Lock />Lock</button>
        <AsyncButton className="btn sm primary" disabled={!dirty} onClick={save}><Save />Save</AsyncButton>
      </div>
      <Suspense fallback={<div style={{ padding: 18 }}><Skeleton lines={8} /></div>}><Editor lang="env" value={value} onChange={setValue} onSave={save} /></Suspense>
    </div>
  );
}

interface Comparison { files: { name: string; before: string | null; after: string | null; secret?: boolean }[]; images: { service: string; before: { ref: string; id: string }; after: { ref: string; id: string } | null }[] }

/** What changed since a snapshot, or between two of them. */
function Compare({ path, snap, all, onClose }: { path: string; snap: Snapshot; all: Snapshot[]; onClose: () => void }) {
  const [to, setTo] = useState('');
  const [env, setEnv] = useState(false);
  const { me, elevate } = useAuth();
  const { data, error } = useApi<Comparison>(`${path}/${snap.id}/compare?to=${to}${env ? '&env=1' : ''}`);
  const label = (x: Snapshot) => `${dateTime(x.createdAt)}${x.note ? ` · ${x.note}` : ''}`;
  const short = (i: { ref: string; id: string }) => `${i.ref} @ ${i.id.replace('sha256:', '').slice(0, 12)}`;
  return (
    <Modal wide title={`Since ${dateTime(snap.createdAt)}`} onClose={onClose}>
      <label className="field"><span>Compare with</span><select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">The stack as it is now</option>
        {all.filter((x) => x.id !== snap.id).map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}
      </select></label>
      {error ? <div className="error-box">{error.message}</div> : !data ? <Skeleton lines={6} /> : <>
        {!data.files.length && !data.images.length && <div className="note-box">Nothing changed.</div>}
        {data.images.length > 0 && <div className="col" style={{ gap: 6 }}><b style={{ fontWeight: 500 }}>Images</b>
          <div className="diff mono">{data.images.map((i) => <div key={i.service}><div className="del"><i>-</i>{i.service}: {short(i.before)}</div>{i.after && <div className="add"><i>+</i>{i.service}: {short(i.after)}</div>}</div>)}</div></div>}
        {data.files.map((f) => (
          <div key={f.name} className="col" style={{ gap: 6 }}>
            <b className="mono" style={{ fontWeight: 500, fontSize: 13 }}>{f.name}{f.secret ? null : f.before === null ? <span className="pill" style={{ marginLeft: 8 }}>new</span> : f.after === null ? <span className="pill" style={{ marginLeft: 8 }}>removed</span> : null}</b>
            {f.secret ? <div className="row dim" style={{ gap: 10, fontSize: 12.5 }}><Lock width={14} />Secrets changed.{me!.user.envAccess && <button className="btn sm" onClick={async () => { if (await elevate()) setEnv(true); }}><KeyRound />Show</button>}</div>
              : <Diff lines={diffLines(f.before ?? '', f.after ?? '')} />}
          </div>
        ))}
      </>}
    </Modal>
  );
}

function SnapshotsTab({ name }: { name: string }) {
  const mount = useStacksMount();
  const path = `/api/stacks/${encodeURIComponent(name)}/snapshots`;
  const { data, reload } = useApi<Snapshot[]>(path);
  const dialog = useDialog();
  const toast = useToast();
  const task = useTask();
  const { elevate } = useAuth();
  const [view, setView] = useState<{ snap: Snapshot; file: string; content: string } | null>(null);
  const [compare, setCompare] = useState<Snapshot | null>(null);

  const create = async () => {
    const note = await dialog.prompt('New snapshot', { label: 'Note (optional)', placeholder: 'e.g. before upgrading to v2' }, { body: 'Saves the compose file, .env and other top-level files, and pins the images running now so you can roll back to them.', confirm: 'Take snapshot' });
    if (note === null) return;
    try { await api.post(path, { note: note || undefined }); toast.ok('Snapshot saved'); reload(); } catch (e) { toast.error(e); }
  };
  const restore = async (s: Snapshot) => {
    if (mount && !mount.ok && !(await dialog.confirm('Roll back anyway?', mountWarning(mount), { confirm: 'Continue anyway', danger: true }))) return;
    if (!(await dialog.confirm('Roll back?', <>Files from <b>{dateTime(s.createdAt)}</b> are restored, the pinned images are re-tagged and the stack is redeployed. The current state is snapshotted first, so this can be undone.</>, { confirm: 'Roll back' }))) return;
    await task('POST', `${path}/${s.id}/restore`);
    reload(); revalidate('/api/stacks');
  };
  const remove = async (s: Snapshot) => {
    if (!(await dialog.confirm('Delete snapshot?', 'The saved files and image pins of this snapshot are removed.', { confirm: 'Delete', danger: true }))) return;
    try { await api.del(`${path}/${s.id}`); reload(); } catch (e) { toast.error(e); }
  };
  const open = async (snap: Snapshot, file: string) => {
    try {
      if (file.endsWith('.env') && !(await elevate())) return;
      const r = await api.get<{ content: string }>(`${path}/${snap.id}/files/${encodeURIComponent(file)}`);
      setView({ snap, file, content: r.content });
    } catch (e) { toast.error(e); }
  };

  return (
    <div>
      <div className="row" style={{ marginBottom: 16 }}>
        <p className="dim grow" style={{ margin: 0, fontSize: 13 }}>Snapshots are taken automatically before every update, edit and rollback. Manual ones are kept until you delete them.</p>
        <button className="btn primary" onClick={create}><Camera />Take snapshot</button>
      </div>
      {!data ? <div className="card card-body"><Skeleton lines={4} /></div> : data.length === 0 ? (
        <div className="card"><Empty icon={<History />}>No snapshots yet.</Empty></div>
      ) : (
        <div className="timeline stagger">
          {data.map((s) => (
            <div key={s.id} className={`card tl-item ${s.kind}`}>
              <div className="row wrap">
                <b style={{ fontWeight: 500 }}>{tr(s.note ?? '') || (s.kind === 'manual' ? 'Manual snapshot' : 'Automatic snapshot')}</b>
                <span className={`pill${s.kind === 'manual' ? ' solid' : ''}`}>{tr(s.kind)}</span>
                <span className="dim" style={{ fontSize: 12 }} title={dateTime(s.createdAt)}>{ago(s.createdAt)}{s.createdBy ? ` · ${s.createdBy}` : ''} · {bytes(s.size)}</span>
                <span className="grow" />
                <button className="btn sm" onClick={() => setCompare(s)}><GitCompare />Compare</button>
                <button className="btn sm" onClick={() => restore(s)}><RotateCcw />Roll back</button>
                <button className="btn sm ghost icon" title="Delete" onClick={() => remove(s)}><Trash2 /></button>
              </div>
              <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
                {s.files.map((f) => <button key={f} className="pill" style={{ cursor: 'pointer' }} onClick={() => open(s, f)}><FileText width={11} />{f}</button>)}
              </div>
              {s.images.length > 0 && (
                <div className="mono dim" style={{ fontSize: 11.5, marginTop: 10, display: 'grid', gap: 2 }}>
                  {s.images.map((i) => <div key={i.service} className="ellipsis">{i.service}: {i.ref} <span style={{ color: 'var(--fg-4)' }}>@ {i.imageId.replace('sha256:', '').slice(0, 12)}</span></div>)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {compare && <Compare path={path} snap={compare} all={data ?? []} onClose={() => setCompare(null)} />}
      {view && (
        <Modal wide title={<span className="row"><Eye width={16} />{view.file}<span className="dim" style={{ fontSize: 12 }}>· {dateTime(view.snap.createdAt)}</span></span>} onClose={() => setView(null)}>
          <div className="editor"><Suspense fallback={<Skeleton lines={10} />}><Editor readOnly value={view.content} lang={view.file.endsWith('.env') ? 'env' : 'yaml'} /></Suspense></div>
        </Modal>
      )}
    </div>
  );
}

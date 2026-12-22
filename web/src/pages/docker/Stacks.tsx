import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Plus, Search, MoreHorizontal, Boxes, Box, FolderOpen, ExternalLink, ArrowUpCircle, RefreshCw, Download, DownloadCloud, Folder, ShieldCheck, EyeOff, Eye, ChevronDown, ChevronRight, Rows3, LayoutGrid } from 'lucide-react';
import { useApi, useLive } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { Dot, Menu, containerState, Empty, Spinner } from '../../ui/Bits.tsx';
import { api, revalidate } from '../../api.ts';
import { useToast, useDialog } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { ago } from '../../format.ts';
import { usePrefs } from '../../prefs.ts';
import { Switch } from '../../ui/Bits.tsx';
import type { Container, Stack } from '../../types.ts';
import { MountBanner, useStacksMount, mountWarning } from './mount.tsx';
import { DockerTabs } from './Resources.tsx';
import { STACK_ACTIONS, useStackAction, statusLabel, PortLinks, allowed, type StackAction } from './actions.tsx';

/** Newer images, or commits an update would pull. */
const hasUpdate = (s: Stack) => s.updates > 0 || !!(s.git?.pullOnUpdate && s.git.behind);
type Filter = 'all' | 'running' | 'stopped' | 'updates';
interface UpdateStatus { running: boolean; lastRun: number; intervalHours: number; images: { ref: string; available: boolean; error: string | null }[] }

export default function Stacks() {
  const { data, error, reload } = useApi<{ stacks: Stack[]; standalone: Container[]; docker: string | null }>('/api/stacks', { interval: 15000 });
  const { data: upd, reload: reloadUpd } = useApi<UpdateStatus>('/api/updates');
  useLive(() => reload());
  useLive(() => reloadUpd(), (e) => e.type === 'updates');
  const { can } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const dialog = useDialog();
  const task = useTask();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const runAction = useStackAction();
  const mount = useStacksMount();

  const [prefs, setPrefs] = usePrefs();
  const hidden = prefs.hiddenStacks ?? [];
  const collapsed = prefs.collapsedStacks ?? [];
  const compact = !!prefs.stacksCompact;
  const toggle = (list: string[], name: string) => (list.includes(name) ? list.filter((x) => x !== name) : [...list, name]);
  const hiddenCount = (data?.stacks ?? []).filter((s) => hidden.includes(s.name)).length;

  const stacks = useMemo(() => (data?.stacks ?? []).filter((s) => {
    if (hidden.includes(s.name) && !prefs.showHidden) return false;
    if (q && !s.name.includes(q.toLowerCase()) && !s.services.some((x) => x.includes(q.toLowerCase())) && !s.folder.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === 'running') return s.status === 'running' || s.status === 'partial';
    if (filter === 'stopped') return s.status === 'stopped' || s.status === 'inactive';
    if (filter === 'updates') return hasUpdate(s);
    return true;
  }), [data, q, filter, hidden, prefs.showHidden]);
  const EXTERNAL = '\u0000external';
  const groups = useMemo(() => {
    const m = new Map<string, Stack[]>();
    for (const s of stacks) { const k = s.managed ? s.folder : EXTERNAL; m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m.entries()].sort(([a], [b]) => (a === EXTERNAL ? 1 : b === EXTERNAL ? -1 : a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  }, [stacks]);

  const all = data ? [...data.stacks.flatMap((s) => s.containers), ...data.standalone] : [];
  const running = all.filter((c) => c.state === 'running').length;
  const withUpdates = data?.stacks.filter(hasUpdate).length ?? 0;
  const failedChecks = upd?.images.filter((i) => i.error) ?? [];
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && upd && !upd.running) toast.ok(`Update check done: ${upd.images.filter((i) => i.available).length} image(s) with updates${failedChecks.length ? `, ${failedChecks.length} could not be checked` : ''}`);
    wasRunning.current = !!upd?.running;
  }, [upd?.running]); // eslint-disable-line react-hooks/exhaustive-deps

  const bulk = async (action: 'pull' | 'update', onlyUpdates: boolean) => {
    const n = onlyUpdates ? withUpdates : data?.stacks.filter((s) => s.composeFile && s.status !== 'inactive').length ?? 0;
    const warn = action === 'update' && mount && !mount.ok;
    const body = <>Each stack becomes its own task in the queue and runs one after another. A snapshot is taken before each one.{warn && <div className="error-box" style={{ marginTop: 12 }}>{mountWarning(mount!)}</div>}</>;
    if (!(await dialog.confirm(action === 'pull' ? `Pull new images for ${n} stack${n === 1 ? '' : 's'}?` : `Update and restart ${n} stack${n === 1 ? '' : 's'}?`, body, { confirm: warn ? 'Queue anyway' : 'Queue tasks', danger: !!warn }))) return;
    await task('POST', `/api/stacks-bulk/${action}`, { onlyUpdates });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <div className="label">Docker</div>
          <h1>Stacks</h1>
        </div>
        <div className="stats">
          <div className="stat"><b>{data ? data.stacks.length : '-'}</b><span>stacks</span></div>
          <div className="stat"><b>{data ? `${running}/${all.length}` : '-'}</b><span>containers up</span></div>
          <div className="stat" title={upd?.lastRun ? `Checked ${ago(upd.lastRun)}` : 'Not checked yet'}>
            <b style={withUpdates ? { color: 'var(--info)' } : undefined}>{data ? withUpdates : '-'}</b><span>with updates</span>
          </div>
        </div>
        {can('operator') && (
          <div className="row">
            <Menu trigger={(t) => <button className="btn" onClick={t}><DownloadCloud />Updates</button>}>
              <div className="hint label">{upd?.running ? 'Checking registries…' : upd?.lastRun ? `Last check ${ago(upd.lastRun)}` : 'Never checked'}</div>
              <button disabled={upd?.running} onClick={async () => { try { await api.post('/api/updates/check'); toast.info('Checking for image updates…'); reloadUpd(); } catch (e) { toast.error(e); } }}>
                {upd?.running ? <Spinner /> : <RefreshCw />}Check for updates now
              </button>
              {failedChecks.length > 0 && <div className="hint" style={{ fontSize: 11.5, color: 'var(--warn)', maxWidth: 320 }} title={failedChecks.map((i) => `${i.ref}: ${i.error}`).join('\n')}>{failedChecks.length} image(s) could not be checked (hover for details)</div>}
              <div className="sep" />
              <button disabled={!withUpdates} onClick={() => bulk('update', true)}><ArrowUpCircle />Update stacks with updates ({withUpdates})</button>
              <button onClick={() => bulk('pull', false)}><Download />Pull all (update only)</button>
              <button onClick={() => bulk('update', false)}><DownloadCloud />Update & restart all</button>
            </Menu>
            <button className="btn primary" onClick={() => nav('/docker/new')}><Plus />New stack</button>
          </div>
        )}
      </div>

      <DockerTabs />
      <div className="filters">
        <div className="search"><Search /><input className="input" placeholder="Search stacks, services or folders" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="seg">
          {(['all', 'running', 'stopped', 'updates'] as Filter[]).map((f) => <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>{f === 'updates' ? `Updates${withUpdates ? ` (${withUpdates})` : ''}` : f === 'all' ? 'All' : f === 'running' ? 'Running' : 'Stopped'}</button>)}
        </div>
        <div className="seg" title="Layout">
          <button className={!compact ? 'active' : ''} onClick={() => setPrefs({ stacksCompact: false })} aria-label="Cards"><LayoutGrid width={14} /></button>
          <button className={compact ? 'active' : ''} onClick={() => setPrefs({ stacksCompact: true })} aria-label="Compact"><Rows3 width={14} /></button>
        </div>
        {hiddenCount > 0 && <Switch on={!!prefs.showHidden} onChange={(v) => setPrefs({ showHidden: v })} label={<span className="dim" style={{ fontSize: 12.5 }}>Show hidden ({hiddenCount})</span>} />}
      </div>

      {error && !data && <div className="error-box" style={{ marginBottom: 16 }}>{error.message}</div>}
      <MountBanner />
      {data?.docker && <div className="error-box" style={{ marginBottom: 16 }}>Docker is not reachable ({data.docker}). Mount /var/run/docker.sock into the Trinity container.</div>}
      {!data && !error ? (
        <div className="stack-list">{Array.from({ length: 6 }, (_, i) => <div key={i} className="card stack-card"><div className="sk title" /><div className="sk line" style={{ width: '70%' }} /><div className="sk line" style={{ width: '50%' }} /></div>)}</div>
      ) : stacks.length === 0 ? (
        <div className="card"><Empty icon={<Boxes />}>{data?.stacks.length ? 'No stacks match.' : <>No stacks yet. Put compose projects into the stacks folder or <Link className="port" to="/docker/new">create one</Link>.</>}</Empty></div>
      ) : groups.map(([folder, list]) => (
        <section key={folder} className="section">
          {(groups.length > 1 || folder === EXTERNAL) && (
            <div className="section-head">
              {folder === EXTERNAL ? <ExternalLink width={13} className="dim" /> : <Folder width={13} className="dim" />}
              <span className="label">{folder === EXTERNAL ? 'External (started outside the stacks folder)' : folder || 'Stacks folder'}</span>
              <span className="line" /><span className="dim" style={{ fontSize: 11 }}>{list.length}</span>
            </div>
          )}
          <div className={`stack-list stagger${compact ? ' compact' : ''}`}>
            {list.map((s) => {
              const small = compact ? !collapsed.includes(s.name) : collapsed.includes(s.name);
              const up = `${s.containers.filter((c) => c.state === 'running').length}/${Math.max(s.services.length, s.containers.length)} up`;
              return (
              <div key={s.name} className={`card stack-card ticks${small ? ' small' : ''}${hidden.includes(s.name) ? ' is-hidden' : ''}`} onClick={() => nav(`/docker/stacks/${s.name}`)}>
                <div className="row">
                  <button className="btn ghost sm icon collapse" title={small ? 'Expand' : 'Collapse'} onClick={(e) => { e.stopPropagation(); setPrefs({ collapsedStacks: toggle(collapsed, s.name) }); }}>
                    {small ? <ChevronRight /> : <ChevronDown />}
                  </button>
                  <Dot state={s.status} />
                  <h3 className="grow ellipsis">{s.name}</h3>
                  {small && <span className="dim mono" style={{ fontSize: 11.5 }}>{up}</span>}
                  {hidden.includes(s.name) && <span className="pill" title="Hidden from the list"><EyeOff width={11} /></span>}
                  {s.self && <span className="pill" title="Trinity runs in this stack. It can be updated, not stopped."><ShieldCheck width={11} />Trinity</span>}
                  {hasUpdate(s) && <span className="pill update" title={s.updates ? 'Newer images are available' : 'New commits in Git'}><ArrowUpCircle width={11} />update</span>}
                  {!s.managed && !small && <span className="pill" title={s.dir ?? 'compose files not reachable'}><ExternalLink width={11} />external</span>}
                  {(
                    <div onClick={(e) => e.stopPropagation()}>
                      <Menu trigger={(t) => <button className="btn ghost sm icon" onClick={t} aria-label="Actions"><MoreHorizontal /></button>}>
                        {(['start', 'stop', 'restart', 'recreate', 'update', 'pull'] as StackAction[]).filter((a) => can('operator') && allowed(s, a)).map((a) => {
                          const A = STACK_ACTIONS[a];
                          return <button key={a} onClick={() => runAction(s.name, a)}><A.icon />{A.label}</button>;
                        })}
                        <div className="sep" />
                        <button onClick={() => setPrefs({ hiddenStacks: toggle(hidden, s.name) })}>{hidden.includes(s.name) ? <><Eye />Show in list</> : <><EyeOff />Hide from list</>}</button>
                      </Menu>
                    </div>
                  )}
                </div>
                {!small && <>
                <div className="row dim" style={{ fontSize: 12, gap: 14 }}>
                  <span>{statusLabel[s.status]}</span>
                  <span>{up}</span>
                  {s.updatedAt && <span className="hide-sm">edited {ago(s.updatedAt)}</span>}
                </div>
                <div className="svc-chips">
                  {(s.services.length ? s.services : s.containers.map((c) => c.service ?? c.name)).map((svc) => {
                    const c = s.containers.find((x) => x.service === svc);
                    return <span key={svc} className="svc-chip"><Dot state={c ? containerState(c) : 'inactive'} />{svc}{c?.update && <ArrowUpCircle width={11} style={{ color: 'var(--info)' }} />}</span>;
                  })}
                </div>
                <PortLinks ports={s.containers.flatMap((c) => c.ports)} />
                </>}
              </div>
              );
            })}
          </div>
        </section>
      ))}

      {data && data.standalone.length > 0 && <Standalone list={data.standalone} />}
      {data && <div className="dim row" style={{ marginTop: 26, fontSize: 12 }}><FolderOpen width={14} />Stacks folder is set by TRINITY_STACKS_DIR. Sub-folders (e.g. media/jellyfin) are grouped automatically.</div>}
    </div>
  );
}

function Standalone({ list }: { list: Container[] }) {
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const act = async (c: Container, a: string) => {
    try { await api.post(`/api/containers/${c.id}/actions/${a}`); toast.ok(`${c.name}: ${a}`); revalidate('/api/stacks'); } catch (e) { toast.error(e); }
  };
  return (
    <div className="card" style={{ marginTop: 28 }}>
      <div className="card-head"><Box width={16} /><h3 className="grow">Standalone containers</h3><span className="dim" style={{ fontSize: 12 }}>not part of a compose stack</span></div>
      <div style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Name</th><th>State</th><th className="hide-sm">Image</th><th>Ports</th><th /></tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => nav(`/docker/containers/${c.id}`)}>
                <td><span className="row"><Dot state={containerState(c)} /><b style={{ fontWeight: 500 }}>{c.name}</b>{c.self && <span className="pill"><ShieldCheck width={11} />Trinity</span>}{c.update && <span className="pill update"><ArrowUpCircle width={11} />update</span>}</span></td>
                <td className="dim">{c.status}</td>
                <td className="mono dim hide-sm ellipsis" style={{ maxWidth: 260 }}>{c.image}</td>
                <td><PortLinks ports={c.ports} /></td>
                <td className="actions" onClick={(e) => e.stopPropagation()}>
                  {can('operator') && (c.state === 'running'
                    ? <><button className="btn sm" onClick={() => act(c, 'restart')}>Restart</button> {!c.self && <button className="btn sm" onClick={() => act(c, 'stop')}>Stop</button>}</>
                    : <button className="btn sm" onClick={() => act(c, 'start')}>Start</button>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

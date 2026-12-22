import { locale } from '../../i18n.ts';
import { lazy, Suspense, useMemo, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router';
import { Boxes, Layers, HardDrive, Network, Share2, Gauge, Plus, Trash2, Download, Search, Link2, Unlink, Eraser, ScrollText, Lock, Server, ShieldCheck, ShieldAlert } from 'lucide-react';
import { api, revalidate } from '../../api.ts';
import { useApi, useLive } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { AsyncButton, Empty, Skeleton, Switch, Dot } from '../../ui/Bits.tsx';
import { bytes, ago, dateTime } from '../../format.ts';

const NetworkMap = lazy(() => import('./NetworkMap.tsx'));
const Overview = lazy(() => import('./Overview.tsx'));
const LogSearch = lazy(() => import('./LogSearch.tsx'));
const PullDialog = lazy(() => import('./PullDialog.tsx'));

export function DockerTabs() {
  const { data: hosts } = useApi<{ hosts: unknown[] }>('/api/hosts');
  const tabs = [
    ...(hosts?.hosts.length ? [{ to: '/docker/servers', label: 'Servers', icon: Server, end: false }] : []),
    { to: '/docker', label: 'Stacks', icon: Boxes, end: true },
    { to: '/docker/logs', label: 'Logs', icon: ScrollText },
    { to: '/docker/images', label: 'Images', icon: Layers },
    { to: '/docker/volumes', label: 'Volumes', icon: HardDrive },
    { to: '/docker/networks', label: 'Networks', icon: Network },
    { to: '/docker/map', label: 'Map', icon: Share2 },
    { to: '/docker/system', label: 'System', icon: Gauge },
  ];
  return (
    <div className="tabs">
      {tabs.map((t) => <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => (isActive ? 'active' : '')}><t.icon />{t.label}</NavLink>)}
    </div>
  );
}

const TITLES: Record<string, string> = { logs: 'Logs', domains: 'Domains', servers: 'All servers', apps: 'Apps', images: 'Images', volumes: 'Volumes', networks: 'Networks', map: 'Network map', system: 'System' };

export default function Resources() {
  const tab = useParams().tab ?? 'images';
  useLive(() => {
    for (const k of ['/api/resources/images', '/api/resources/volumes', '/api/resources/networks', '/api/resources/df', '/api/resources/scans']) revalidate(k).catch(() => {});
  }, (e) => ['resources', 'image', 'volume', 'network', 'container'].includes(e.type), 800);
  return (
    <div className="page">
      <div className="page-head"><div className="grow"><div className="label">Docker</div><h1>{TITLES[tab] ?? 'Docker'}</h1></div></div>
      <DockerTabs />
      <div key={tab} className="fade-in">
        {tab === 'servers' && <Suspense fallback={<div className="sk block" style={{ height: 400 }} />}><Overview /></Suspense>}
        {tab === 'logs' && <Suspense fallback={<div className="sk block" style={{ height: 300 }} />}><LogSearch /></Suspense>}
        {tab === 'images' && <Images />}
        {tab === 'volumes' && <Volumes />}
        {tab === 'networks' && <Networks />}
        {tab === 'map' && <Suspense fallback={<div className="sk block" style={{ height: 500 }} />}><NetworkMap /></Suspense>}
        {tab === 'system' && <System />}
      </div>
    </div>
  );
}

function Filter({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <div className="search"><Search /><input className="input" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></div>;
}

// ---------- images ----------
interface Image { id: string; tags: string[]; digests: string[]; size: number; created: number; dangling: boolean; containers: { name: string; state: string }[]; stacks: string[]; snapshotOf?: string; self: boolean; refCount: number; source?: string }

interface Scan { imageId: string; ref: string; scannedAt: number; counts: Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN', number>; fixable: number; error: string | null }
interface ScanSettings { afterUpdate: boolean; notifyAt: 'CRITICAL' | 'HIGH' | 'off' }

function ScanBadge({ s, onClick }: { s?: Scan; onClick: () => void }) {
  if (!s) return <span className="dim" style={{ fontSize: 11.5 }}>not scanned</span>;
  if (s.error) return <button className="pill" style={{ cursor: 'pointer', color: 'var(--danger)' }} onClick={onClick} title={s.error}>scan failed</button>;
  const { CRITICAL: c, HIGH: h, MEDIUM: m } = s.counts;
  const clean = !c && !h;
  return (
    <button className={`pill sev${c ? ' crit' : h ? ' high' : ''}`} style={{ cursor: 'pointer' }} onClick={onClick} title={`Scanned ${ago(s.scannedAt)}\n${Object.entries(s.counts).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')}`}>
      {clean ? <><ShieldCheck width={12} />{m ? `${m} medium` : 'clean'}</> : <><ShieldAlert width={12} />{c ? `${c} critical` : ''}{c && h ? ' · ' : ''}{h ? `${h} high` : ''}</>}
    </button>
  );
}

function ScanDetail({ image, onClose }: { image: Image; onClose: () => void }) {
  const { data } = useApi<{ ref: string; scannedAt: number; counts: Scan['counts']; vulns: { id: string; pkg: string; installed: string; fixed?: string; severity: string; title?: string }[]; error: string | null } | null>(`/api/resources/scans/${encodeURIComponent(image.id)}`);
  const [sev, setSev] = useState<string>('HIGH+');
  const list = (data?.vulns ?? []).filter((v) => sev === 'all' || (sev === 'HIGH+' ? ['CRITICAL', 'HIGH'].includes(v.severity) : v.severity === sev));
  return (
    <Modal wide title={`Vulnerabilities in ${image.tags[0] ?? image.id.slice(7, 19)}`} onClose={onClose}>
      {!data ? <Skeleton lines={6} /> : data.error ? <div className="error-box">{data.error}</div> : <>
        <div className="row wrap" style={{ gap: 10 }}>
          <span className="dim" style={{ fontSize: 12 }}>Scanned {ago(data.scannedAt)} with Trivy</span><span className="grow" />
          <div className="seg">{['HIGH+', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'all'].map((k) => <button key={k} className={sev === k ? 'active' : ''} onClick={() => setSev(k)}>{k === 'HIGH+' ? 'High & critical' : k === 'all' ? 'All' : `${k[0]}${k.slice(1).toLowerCase()} ${data.counts[k as keyof Scan['counts']]}`}</button>)}</div>
        </div>
        <p className="dim" style={{ fontSize: 12, margin: 0 }}>Most findings are in packages of the base image. When a fix exists, a newer image of the app usually brings it: update the stack, or ask the image maintainer.</p>
        {!list.length ? <Empty icon={<ShieldCheck />}>Nothing at this level.</Empty> : (
          <div style={{ maxHeight: 440, overflow: 'auto' }}><table className="table">
            <thead><tr><th>Severity</th><th>CVE</th><th>Package</th><th>Installed</th><th>Fixed in</th></tr></thead>
            <tbody>{list.map((v) => (
              <tr key={v.id + v.pkg}>
                <td><span className={`pill sev${v.severity === 'CRITICAL' ? ' crit' : v.severity === 'HIGH' ? ' high' : ''}`}>{v.severity.toLowerCase()}</span></td>
                <td><a className="mono" style={{ fontSize: 12 }} href={`https://avd.aquasec.com/nvd/${v.id.toLowerCase()}`} target="_blank" rel="noreferrer" title={v.title}>{v.id}</a></td>
                <td className="mono" style={{ fontSize: 12 }}>{v.pkg}</td>
                <td className="mono dim" style={{ fontSize: 11.5 }}>{v.installed}</td>
                <td className="mono" style={{ fontSize: 11.5 }}>{v.fixed ?? <span className="dim">no fix yet</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </>}
    </Modal>
  );
}

function ScanSettingsRow() {
  const { data, reload } = useApi<ScanSettings>('/api/resources/scan-settings');
  const { can } = useAuth();
  const toast = useToast();
  if (!data) return null;
  const save = async (v: ScanSettings) => { try { await api.put('/api/resources/scan-settings', v); reload(); } catch (e) { toast.error(e); } };
  return (
    <div className="row wrap dim" style={{ gap: 14, fontSize: 12.5 }}>
      <Switch on={data.afterUpdate} disabled={!can('admin')} onChange={(v) => save({ ...data, afterUpdate: v })} label="Scan images after every update" />
      {data.afterUpdate && <label className="row" style={{ gap: 6 }}>notify when
        <select className="input" style={{ height: 28, width: 'auto' }} disabled={!can('admin')} value={data.notifyAt} onChange={(e) => save({ ...data, notifyAt: e.target.value as ScanSettings['notifyAt'] })}>
          <option value="CRITICAL">critical found</option><option value="HIGH">high or critical found</option><option value="off">never</option>
        </select></label>}
    </div>
  );
}

function Images() {
  const { data, reload } = useApi<Image[]>('/api/resources/images');
  const { data: scans } = useApi<Scan[]>('/api/resources/scans');
  const scanOf = useMemo(() => new Map((scans ?? []).map((s) => [s.imageId, s])), [scans]);
  const [detail, setDetail] = useState<Image | null>(null);
  const { can } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const task = useTask();
  const [q, setQ] = useState('');
  const [unused, setUnused] = useState(false);
  const free = (i: Image) => !needed(i);
  const list = (data ?? []).filter((i) => (!q || i.tags.join(' ').includes(q) || i.id.includes(q) || i.stacks.some((s) => s.includes(q))) && (!unused || free(i)));
  const total = (data ?? []).reduce((n, i) => n + i.size, 0);
  const reclaim = (data ?? []).filter(free).reduce((n, i) => n + i.size, 0);
  const [pulling, setPulling] = useState(false);
  const pull = () => setPulling(true);
  return (
    <>
      <div className="note-box" style={{ marginBottom: 14, fontSize: 12.5 }}>
        Removing an image never removes data: that lives in volumes and stack folders, and an image can always be pulled or built again.
        Trinity only lets you remove images that no container (running or stopped), no stack's compose file and no snapshot needs.
      </div>
      <div className="filters">
        <Filter value={q} onChange={setQ} placeholder="Filter images or stacks" />
        <Switch on={unused} onChange={setUnused} label={<span className="dim" style={{ fontSize: 12.5 }}>Safe to remove only</span>} />
        <span className="grow" />
        <span className="dim" style={{ fontSize: 12 }}>{data ? `${data.length} images · ${bytes(total)} · ${bytes(reclaim)} removable` : ''}</span>
        {can('operator') && <>
          <button className="btn" onClick={async () => {
            const n = (data ?? []).filter(free).length;
            if (!n) { toast.ok('Nothing to remove: every image is needed'); return; }
            if (await dialog.confirm(`Remove ${n} unneeded image${n === 1 ? '' : 's'}?`, `Frees about ${bytes(reclaim)}. Images used by containers, named in a stack's compose file (also stopped stacks) or kept for a snapshot rollback stay.`, { confirm: 'Remove', danger: true })) {
              await task('POST', '/api/resources/images/prune', { all: true }); reload();
            }
          }}><Eraser />Clean up</button>
          <button className="btn" title="Check images of your containers for known vulnerabilities (Trivy)" onClick={() => task('POST', '/api/resources/scan', {})}><ShieldCheck />Scan in use</button>
          <button className="btn primary" onClick={pull}><Download />Pull</button>
        </>}
      </div>
      <div style={{ margin: '-4px 0 12px' }}><ScanSettingsRow /></div>
      <div className="card">
        {!data ? <div className="card-body"><Skeleton lines={6} /></div> : !list.length ? <Empty icon={<Layers />}>{unused ? 'Every image is needed by something.' : 'No images.'}</Empty> : (
          <div style={{ overflowX: 'auto' }}><table className="table">
            <thead><tr><th>Image</th><th>Size</th><th className="hide-sm">Created</th><th>Needed by</th><th>Security</th><th /></tr></thead>
            <tbody>{list.map((i) => {
              const why = reasons(i);
              return (
                <tr key={i.id}>
                  <td><span className="mono" style={{ fontSize: 12.5 }}>{i.tags[0] ?? <span className="dim">&lt;none&gt;</span>}</span>
                    {i.tags.length > 1 && <span className="dim" style={{ fontSize: 11 }} title={i.tags.join('\n')}> +{i.tags.length - 1}</span>}
                    <div className="dim mono" style={{ fontSize: 10.5 }}>{i.id.replace('sha256:', '').slice(0, 12)}{i.source && <span title={i.source}> · {i.source.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}</span>}</div></td>
                  <td className="mono">{bytes(i.size)}</td>
                  <td className="dim hide-sm">{ago(i.created)}</td>
                  <td style={{ fontSize: 12 }}>{why.length ? <div className="row wrap" style={{ gap: 6 }}>{why.map((w, k) => <span key={k} className={`pill${w.strong ? ' on' : ''}`} title={w.title}>{w.text}</span>)}</div>
                    : <span className="dim">{i.dangling ? 'nothing (old layer from a rebuild or update)' : 'nothing'}</span>}</td>
                  <td><ScanBadge s={scanOf.get(i.id)} onClick={() => setDetail(i)} /></td>
                  <td className="actions">{can('operator') && <AsyncButton className="btn sm ghost icon" title="Scan for vulnerabilities" onClick={() => task('POST', '/api/resources/scan', { ids: [i.id] })}><ShieldCheck /></AsyncButton>}{can('operator') && (why.length
                    ? <span className="btn sm ghost icon" style={{ opacity: 0.3, cursor: 'not-allowed' }} title="Needed, can't be removed"><Lock /></span>
                    : <AsyncButton className="btn sm ghost icon" title="Remove image" onClick={async () => {
                      if (!(await dialog.confirm(`Remove ${i.tags[0] ?? i.id.slice(7, 19)}?`, 'Nothing uses it. It can be pulled or built again later.', { confirm: 'Remove', danger: true }))) return;
                      try { await api.del(`/api/resources/images/${encodeURIComponent(i.id)}`); reload(); } catch (e) { toast.error(e); }
                    }}><Trash2 /></AsyncButton>)}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </div>
      {detail && <ScanDetail image={detail} onClose={() => setDetail(null)} />}
      {pulling && <Suspense fallback={null}><PullDialog onClose={() => setPulling(false)} onPull={async (image) => { setPulling(false); await task('POST', '/api/resources/images/pull', { image }); reload(); }} /></Suspense>}
    </>
  );
}

const needed = (i: Image) => i.self || i.refCount > 0 || i.containers.length > 0 || i.stacks.length > 0 || !!i.snapshotOf;
function reasons(i: Image) {
  const r: { text: string; title?: string; strong?: boolean }[] = [];
  if (i.self) r.push({ text: 'Trinity itself', strong: true });
  const running = i.containers.filter((c) => c.state === 'running');
  const other = i.containers.filter((c) => c.state !== 'running');
  if (running.length) r.push({ text: running.length > 2 ? `${running.length} running containers` : running.map((c) => c.name).join(', '), title: running.map((c) => c.name).join('\n'), strong: true });
  if (other.length) r.push({ text: other.length > 2 ? `${other.length} stopped containers` : `${other.map((c) => c.name).join(', ')} (stopped)`, title: other.map((c) => c.name).join('\n') });
  if (!i.containers.length && i.refCount) r.push({ text: `${i.refCount} container${i.refCount === 1 ? '' : 's'}` });
  const stacks = i.stacks.filter((s) => !i.containers.length || !i.containers.every((c) => c.name.startsWith(s)));
  if (stacks.length) r.push({ text: `stack ${stacks.join(', ')}`, title: 'Named in the compose file, so the stack needs it to start' });
  if (i.snapshotOf) r.push({ text: `rollback for ${i.snapshotOf}`, title: 'Kept so a snapshot of this stack can be restored' });
  return r;
}

// ---------- volumes ----------
interface Volume { name: string; driver: string; mountpoint: string; created?: string; project?: string; size: number; containers: string[]; anonymous: boolean }

function Volumes() {
  const { data, reload } = useApi<Volume[]>('/api/resources/volumes');
  const { can } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const task = useTask();
  const [q, setQ] = useState('');
  const list = (data ?? []).filter((v) => !q || v.name.includes(q) || v.project?.includes(q));
  return (
    <>
      <div className="filters">
        <Filter value={q} onChange={setQ} placeholder="Filter volumes" />
        <span className="grow" />
        {can('admin') && <button className="btn" onClick={async () => {
          if (await dialog.confirm('Remove unused anonymous volumes?', 'Named volumes stay. Data in the removed volumes is gone for good.', { confirm: 'Remove', danger: true })) await task('POST', '/api/resources/volumes/prune', { all: false });
        }}><Eraser />Prune</button>}
        {can('operator') && <button className="btn primary" onClick={async () => {
          const name = await dialog.prompt('New volume', { label: 'Name' }, { confirm: 'Create' });
          if (name) { try { await api.post('/api/resources/volumes', { name }); reload(); } catch (e) { toast.error(e); } }
        }}><Plus />Volume</button>}
      </div>
      <div className="card">
        {!data ? <div className="card-body"><Skeleton lines={6} /></div> : !list.length ? <Empty icon={<HardDrive />}>No volumes.</Empty> : (
          <div style={{ overflowX: 'auto' }}><table className="table">
            <thead><tr><th>Volume</th><th>Size</th><th>Used by</th><th className="hide-sm">Stack</th><th /></tr></thead>
            <tbody>{list.map((v) => (
              <tr key={v.name}>
                <td><span className="mono ellipsis" style={{ fontSize: 12.5, display: 'block', maxWidth: 360 }}>{v.anonymous ? v.name.slice(0, 12) + '…' : v.name}</span><div className="dim" style={{ fontSize: 11 }}>{v.driver}{v.anonymous ? ' · anonymous' : ''}</div></td>
                <td className="mono">{v.size >= 0 ? bytes(v.size) : '-'}</td>
                <td className="dim" style={{ fontSize: 12 }}>{v.containers.length ? v.containers.join(', ') : <span className="pill">unused</span>}</td>
                <td className="dim hide-sm">{v.project ?? ''}</td>
                <td className="actions">{can('admin') && <AsyncButton className="btn sm ghost icon" title="Remove volume" onClick={async () => {
                  const ok = await dialog.prompt(`Delete volume ${v.name}?`, { label: 'Type the name to confirm', match: v.name }, { body: 'Its data is deleted for good.', confirm: 'Delete', danger: true });
                  if (ok === null) return;
                  try { await api.del(`/api/resources/volumes/${encodeURIComponent(v.name)}`); reload(); } catch (e) { toast.error(e); }
                }}><Trash2 /></AsyncButton>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}

// ---------- networks ----------
interface Net { id: string; name: string; driver: string; scope: string; internal: boolean; subnet?: string; gateway?: string; project?: string; builtin: boolean; containers: { id: string; name: string; ip?: string }[] }

function Networks() {
  const { data, reload } = useApi<Net[]>('/api/resources/networks');
  const { data: cts } = useApi<{ id: string; name: string; state: string }[]>('/api/containers');
  const { can } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const task = useTask();
  const [create, setCreate] = useState(false);
  const [connect, setConnect] = useState<Net | null>(null);
  return (
    <>
      <div className="filters">
        <span className="grow" />
        {can('operator') && <>
          <button className="btn" onClick={async () => { if (await dialog.confirm('Remove unused networks?', 'Networks without containers are removed (built-in ones stay).', { confirm: 'Remove' })) await task('POST', '/api/resources/networks/prune'); }}><Eraser />Prune</button>
          <button className="btn primary" onClick={() => setCreate(true)}><Plus />Network</button>
        </>}
      </div>
      {!data ? <Skeleton lines={6} /> : (
        <div className="grid auto stagger">
          {data.map((n) => (
            <div key={n.id} className="card card-body col" style={{ gap: 10 }}>
              <div className="row">
                <Network width={16} className="dim" />
                <b className="grow ellipsis" style={{ fontWeight: 500 }}>{n.name}</b>
                <span className="pill">{n.driver}</span>
                {n.internal && <span className="pill">internal</span>}
                {can('operator') && !n.builtin && <AsyncButton className="btn sm ghost icon" title="Remove network" onClick={async () => {
                  if (!(await dialog.confirm(`Remove network ${n.name}?`, n.containers.length ? 'Containers are still connected; disconnect them first.' : undefined, { confirm: 'Remove', danger: true }))) return;
                  try { await api.del(`/api/resources/networks/${n.id}`); reload(); } catch (e) { toast.error(e); }
                }}><Trash2 /></AsyncButton>}
              </div>
              <div className="dim mono" style={{ fontSize: 11.5 }}>{[n.subnet, n.gateway && `gw ${n.gateway}`, n.project && `stack ${n.project}`].filter(Boolean).join(' · ') || n.scope}</div>
              <div className="col" style={{ gap: 4 }}>
                {n.containers.map((c) => (
                  <div key={c.id} className="row" style={{ fontSize: 12.5, gap: 8 }}>
                    <Dot state={cts?.find((x) => x.id === c.id)?.state ?? 'unknown'} /><span className="grow ellipsis">{c.name}</span><span className="mono dim" style={{ fontSize: 11 }}>{c.ip}</span>
                    {can('operator') && !n.builtin && <button className="btn ghost sm icon" style={{ width: 22, height: 22 }} title="Disconnect" onClick={async () => {
                      try { await api.post(`/api/resources/networks/${n.id}/disconnect`, { container: c.id }); reload(); } catch (e) { toast.error(e); }
                    }}><Unlink width={12} /></button>}
                  </div>
                ))}
                {!n.containers.length && <span className="dim" style={{ fontSize: 12 }}>No containers</span>}
              </div>
              {can('operator') && !['host', 'none'].includes(n.name) && <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setConnect(n)}><Link2 />Connect container</button>}
            </div>
          ))}
        </div>
      )}
      {create && <CreateNetwork onClose={() => setCreate(false)} onDone={() => { setCreate(false); reload(); }} />}
      {connect && (
        <Modal title={`Connect to ${connect.name}`} onClose={() => setConnect(null)}>
          <div className="col" style={{ gap: 4, maxHeight: 360, overflow: 'auto' }}>
            {(cts ?? []).filter((c) => !connect.containers.some((x) => x.id === c.id)).map((c) => (
              <button key={c.id} className="btn ghost" style={{ justifyContent: 'flex-start' }} onClick={async () => {
                try { await api.post(`/api/resources/networks/${connect.id}/connect`, { container: c.id }); setConnect(null); reload(); } catch (e) { toast.error(e); }
              }}><Dot state={c.state} />{c.name}</button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

function CreateNetwork({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [n, setN] = useState({ name: '', driver: 'bridge', subnet: '', gateway: '', internal: false, parent: '' });
  return (
    <Modal title="New network" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!n.name} onClick={async () => {
        try { await api.post('/api/resources/networks', { ...n, subnet: n.subnet || undefined, gateway: n.gateway || undefined, parent: n.parent || undefined }); onDone(); } catch (e) { toast.error(e); }
      }}>Create</AsyncButton></>}>
      <div className="grid cols-2">
        <label className="field"><span>Name</span><input className="input" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} /></label>
        <label className="field"><span>Driver</span><select className="input" value={n.driver} onChange={(e) => setN({ ...n, driver: e.target.value })}>{['bridge', 'macvlan', 'ipvlan', 'overlay'].map((d) => <option key={d}>{d}</option>)}</select></label>
        <label className="field"><span>Subnet <span className="dim">(optional)</span></span><input className="input mono" placeholder="172.30.0.0/24" value={n.subnet} onChange={(e) => setN({ ...n, subnet: e.target.value })} /></label>
        <label className="field"><span>Gateway <span className="dim">(optional)</span></span><input className="input mono" placeholder="172.30.0.1" value={n.gateway} onChange={(e) => setN({ ...n, gateway: e.target.value })} /></label>
        {(n.driver === 'macvlan' || n.driver === 'ipvlan') && <label className="field"><span>Parent interface</span><input className="input mono" placeholder="eth0" value={n.parent} onChange={(e) => setN({ ...n, parent: e.target.value })} /></label>}
      </div>
      <Switch on={n.internal} onChange={(v) => setN({ ...n, internal: v })} label="Internal (no outside access)" />
    </Modal>
  );
}

// ---------- system ----------
interface Df { images: Usage; containers: Usage; volumes: Usage; buildCache: Usage }
interface Usage { count: number; size: number; reclaimable: number }

function System() {
  const { data: df } = useApi<Df>('/api/resources/df', { interval: 60000 });
  const { data: events, reload } = useApi<{ ts: number; type: string; action: string; name?: string; project?: string }[]>('/api/resources/events');
  useLive(() => reload(), (e) => ['container', 'image', 'network', 'volume'].includes(e.type), 500);
  const { can } = useAuth();
  const task = useTask();
  const [prune, setPrune] = useState({ containers: false, images: 'dangling' as 'none' | 'dangling' | 'all', volumes: false, networks: true, buildCache: true });
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const rows: [string, Usage | undefined][] = [['Images', df?.images], ['Containers', df?.containers], ['Volumes', df?.volumes], ['Build cache', df?.buildCache]];
  const reclaimable = useMemo(() => rows.reduce((n, [, u]) => n + (u?.reclaimable ?? 0), 0), [df]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="card">
        <div className="card-head"><Gauge width={16} /><h3 className="grow">Disk usage</h3>
          <span className="dim" style={{ fontSize: 12 }}>{df ? `${bytes(reclaimable)} can be freed` : ''}</span>
          {can('admin') && <button className="btn sm" onClick={() => setOpen(true)}><Eraser />Clean up…</button>}</div>
        {!df ? <div className="card-body"><Skeleton lines={4} /></div> : (
          <table className="table"><thead><tr><th>Type</th><th>Count</th><th>Size</th><th>Reclaimable</th></tr></thead><tbody>
            {rows.map(([k, u]) => <tr key={k}><td>{k}</td><td className="mono">{u?.count ?? 0}</td><td className="mono">{bytes(u?.size ?? 0)}</td><td className="mono dim">{bytes(u?.reclaimable ?? 0)}</td></tr>)}
          </tbody></table>
        )}
      </div>
      <div className="card">
        <div className="card-head"><ScrollText width={16} /><h3 className="grow">Events</h3><span className="dim" style={{ fontSize: 12 }}>since Trinity started</span></div>
        {!events ? <div className="card-body"><Skeleton lines={5} /></div> : !events.length ? <Empty icon={<ScrollText />}>No events yet.</Empty> : (
          <div style={{ maxHeight: 460, overflow: 'auto' }}><table className="table"><tbody>{events.slice(0, 300).map((e, i) => (
            <tr key={i} style={e.project ? { cursor: 'pointer' } : undefined} onClick={() => e.project && nav(`/docker/stacks/${e.project}`)}>
              <td className="dim" style={{ whiteSpace: 'nowrap', width: 150 }} title={dateTime(e.ts)}>{new Date(e.ts).toLocaleTimeString(locale)}</td>
              <td><span className="pill">{e.type}</span></td>
              <td className="mono" style={{ fontSize: 12, color: /die|kill|destroy|delete|unhealthy/.test(e.action) ? 'var(--danger)' : undefined }}>{e.action}</td>
              <td className="ellipsis" style={{ maxWidth: 320 }}>{e.name}</td>
              <td className="dim hide-sm">{e.project}</td>
            </tr>
          ))}</tbody></table></div>
        )}
      </div>
      {open && (
        <Modal title="Clean up Docker" onClose={() => setOpen(false)} footer={<><button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn danger-solid" onClick={() => { setOpen(false); task('POST', '/api/resources/prune', prune); }}><Eraser />Clean up</button></>}>
          <Switch on={prune.containers} onChange={(v) => setPrune({ ...prune, containers: v })} label={<span>Stopped containers <span className="dim">(stack containers come back on the next start; ones made with docker run are gone)</span></span>} />
          <div className="field"><span>Images</span><div className="seg" style={{ alignSelf: 'flex-start' }}>
            {(['none', 'dangling', 'all'] as const).map((k) => <button key={k} className={prune.images === k ? 'active' : ''} onClick={() => setPrune({ ...prune, images: k })}>{k === 'none' ? 'Keep' : k === 'dangling' ? 'Dangling' : 'All unneeded'}</button>)}
          </div><span className="dim" style={{ fontSize: 11.5 }}>{prune.images === 'all' ? 'Every image no container, stack compose file or snapshot needs. Same rules as the Images tab.' : prune.images === 'dangling' ? 'Only untagged leftovers from rebuilds and updates.' : ''}</span></div>
          <Switch on={prune.networks} onChange={(v) => setPrune({ ...prune, networks: v })} label="Unused networks" />
          <Switch on={prune.buildCache} onChange={(v) => setPrune({ ...prune, buildCache: v })} label="Build cache" />
          <Switch on={prune.volumes} onChange={(v) => setPrune({ ...prune, volumes: v })} label={<span>Unused anonymous volumes <span style={{ color: 'var(--danger)' }}>(data is deleted)</span></span>} />
        </Modal>
      )}
    </div>
  );
}

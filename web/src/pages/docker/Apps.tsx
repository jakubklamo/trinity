import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Search, Rocket, FileCode2, Trash2, Pencil, Store, AlertTriangle, RefreshCw, Info, Layers, Check, X } from 'lucide-react';
import { useApi } from '../../hooks.ts';
import { api, revalidate } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, useDialog, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Empty, Skeleton } from '../../ui/Bits.tsx';
import { AppIcon } from '../dashboard/Tiles.tsx';
import { useStackAction } from './actions.tsx';
import { CATALOG, type Template } from './catalog.ts';
import { combine, withLimits } from './combine.ts';
import { useReadOnly } from '../../readonly.ts';
import { CgroupHelp } from './LimitsCard.tsx';

interface Mine { id: number; name: string; description: string; icon: string; compose: string; env: string; created_by: string | null }
interface Stacks { stacks: { name: string; containers: { ports: { public?: number }[] }[] }[]; standalone: { ports: { public?: number }[] }[] }
type Kind = 'port' | 'secret' | 'path' | 'tz' | 'id' | 'text';
interface Var { key: string; def: string; kind: Kind }

const VAR_RE = /\$\{([A-Z][A-Z0-9_]*)(?::?-([^}]*))?\}/g;
const kindOf = (k: string): Kind => /PORT$/.test(k) ? 'port' : /(PASSWORD|SECRET|_KEY|TOKEN)$/.test(k) || k === 'SECRET_KEY' ? 'secret'
  : /(_DIR|_PATH|LOCATION)$/.test(k) ? 'path' : k === 'TZ' ? 'tz' : /^P[UG]ID$/.test(k) ? 'id' : 'text';
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'[b % 57]).join('');
const nice = (k: string) => k.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

/** Variables of a compose file, plus defaults from a saved .env. */
function varsOf(compose: string, env = ''): Var[] {
  const saved = new Map(env.split('\n').map((l) => /^\s*([A-Z][A-Z0-9_]*)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m![1], m![2]]));
  const seen = new Map<string, Var>();
  for (const m of compose.matchAll(VAR_RE)) if (!seen.has(m[1])) seen.set(m[1], { key: m[1], def: saved.get(m[1]) || (m[2] ?? ''), kind: kindOf(m[1]) });
  for (const [k, v] of saved) if (!seen.has(k)) seen.set(k, { key: k, def: v, kind: kindOf(k) });
  return [...seen.values()];
}
const inline = (compose: string, values: Record<string, string>) => compose.replace(VAR_RE, (_, k: string, d?: string) => values[k] ?? d ?? '');

export default function Apps() {
  const { data: mine, reload } = useApi<Mine[]>('/api/templates');
  const { can } = useAuth();
  const dialog = useDialog();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [pick, setPick] = useState<Template | null>(null);
  // several apps into one stack: cards toggle instead of opening
  const [multi, setMulti] = useState(false);
  const [chosen, setChosen] = useState<Template[]>([]);
  const toast = useToast();
  const open = (t: Template) => {
    if (!can('operator')) return;
    if (!multi) return setPick(t);
    if (t.guide) return toast.error(`${t.name} installs with its own script and cannot join a stack`);
    setChosen((c) => (c.includes(t) ? c.filter((x) => x !== t) : [...c, t]));
  };
  const deployChosen = () => { try { setPick(combine(chosen)); } catch (e) { toast.error(e); } };
  const cats = ['All', ...new Set(CATALOG.map((t) => t.category)), ...(mine?.length ? ['Mine'] : [])];
  const own: Template[] = (mine ?? []).map((m) => ({ id: `mine-${m.id}`, name: m.name, category: 'Mine', icon: m.icon, description: m.description || `Saved by ${m.created_by ?? 'someone'}`, compose: m.compose, env: m.env }));
  const list = [...own, ...CATALOG].filter((t) => (cat === 'All' || t.category === cat) && (!q || `${t.name} ${t.description} ${t.category}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <>
      <div className="filters">
        <div className="search"><Search /><input className="input" placeholder="Search apps" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="seg">{cats.map((c) => <button key={c} className={cat === c ? 'active' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
        {can('operator') && <button className={`btn sm${multi ? ' primary' : ''}`} onClick={() => { setMulti(!multi); setChosen([]); }} title="Pick several apps and deploy them as one stack"><Layers />{multi ? 'Picking apps' : 'Several in one stack'}</button>}
      </div>
      {!list.length ? <div className="card"><Empty icon={<Store />}>No apps match.</Empty></div> : (
        <div className="app-grid stagger">
          {list.map((t) => {
            const m = t.id.startsWith('mine-') ? mine?.find((x) => `mine-${x.id}` === t.id) : undefined;
            return (
              <div key={t.id} className={`card app-card${chosen.includes(t) ? ' chosen' : ''}`} role="button" tabIndex={0} aria-pressed={multi ? chosen.includes(t) : undefined} onClick={() => open(t)} onKeyDown={(e) => e.key === 'Enter' && open(t)}>
                {multi && <span className="pick-box">{chosen.includes(t) && <Check width={12} />}</span>}
                <AppIcon icon={t.icon || undefined} title={t.name} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}><b style={{ fontWeight: 500 }}>{t.name}</b><span className="dim" style={{ fontSize: 11 }}>{t.category}</span></div>
                  <div className="dim" style={{ fontSize: 12.5, marginTop: 3 }}>{t.description}</div>
                </div>
                {m && can('operator') && (
                  <button className="btn sm ghost icon" title="Delete template" onClick={async (e) => {
                    e.stopPropagation();
                    if (await dialog.confirm(`Delete template ${m.name}?`, 'Stacks made from it stay.', { confirm: 'Delete', danger: true })) { await api.del(`/api/templates/${m.id}`); reload(); }
                  }}><Trash2 /></button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {multi && (
        <div className="pick-bar">
          <span className="grow ellipsis">{chosen.length ? chosen.map((t) => t.name).join(' + ') : 'Pick the apps for one stack, e.g. Jellyfin, Sonarr, Radarr and Prowlarr'}</span>
          {chosen.length > 0 && <button className="btn sm ghost" onClick={() => setChosen([])}><X />Clear</button>}
          <button className="btn sm primary" disabled={chosen.length < 2} onClick={deployChosen}><Rocket />Deploy {chosen.length || ''} as one stack</button>
        </div>
      )}
      <p className="dim" style={{ fontSize: 12, marginTop: 14 }}>Save any of your stacks as a template from its page (Compose → Save as template). Templates are kept on this Trinity and can be deployed to any server.</p>
      {pick && (pick.guide ? <Guide t={pick} onClose={() => setPick(null)} /> : <Deploy t={pick} onClose={() => setPick(null)} />)}
    </>
  );
}

/** Apps that install with their own script (mailcow): the steps, nothing to deploy from here. */
function Guide({ t, onClose }: { t: Template; onClose: () => void }) {
  return (
    <Modal wide title={<span className="row" style={{ gap: 10 }}><AppIcon icon={t.icon || undefined} title={t.name} />Install {t.name}</span>} onClose={onClose}
      footer={<button className="btn primary" onClick={onClose}>Done</button>}>
      <p className="dim" style={{ margin: 0 }}>{t.guide![0]}</p>
      <ol className="col" style={{ margin: 0, paddingLeft: 20 }}>
        {t.guide!.slice(1).map((s) => <li key={s} style={{ userSelect: 'text' }}>{s}</li>)}
      </ol>
    </Modal>
  );
}

function Deploy({ t, onClose }: { t: Template; onClose: () => void }) {
  const { me, elevate } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const runAction = useStackAction();
  const readOnly = useReadOnly();
  const { data: stacks } = useApi<Stacks>('/api/stacks');
  const { data: loc } = useApi<{ root: string; folders: string[] }>('/api/stacks/folders');
  const vars = useMemo(() => varsOf(t.compose, t.env), [t]);
  const [name, setName] = useState(t.id.replace(/^mine-\d+$/, t.name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-')));
  const [folder, setFolder] = useState('');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(vars.map((v) => [v.key,
    v.kind === 'secret' && !v.def ? secret() : v.kind === 'tz' && (!v.def || v.def === 'Etc/UTC') ? Intl.DateTimeFormat().resolvedOptions().timeZone : v.def])));
  const [showCompose, setShowCompose] = useState(false);
  // optional limits for every service, offered only where Docker can enforce them
  const { data: dinfo } = useApi<{ limits?: { memory: boolean; cpu: boolean; swap: boolean; cgroup: string; os: string } }>('/api/docker/info');
  const [mem, setMem] = useState('');
  const [cpus, setCpus] = useState('');
  const memOk = !mem || /^\d+(\.\d+)?\s*[kmg]i?b?$/i.test(mem.trim());
  const cpuOk = !cpus || (Number(cpus) >= 0.05 && Number(cpus) <= 512);
  const used = useMemo(() => {
    const m = new Map<number, string>();
    for (const s of stacks?.stacks ?? []) for (const c of s.containers) for (const p of c.ports) if (p.public) m.set(p.public, s.name);
    for (const c of stacks?.standalone ?? []) for (const p of c.ports) if (p.public) m.set(p.public, 'a container');
    return m;
  }, [stacks]);
  // fixed host ports in the compose file (e.g. "53:53") clash too
  const fixed = [...t.compose.matchAll(/^\s*-\s*"?(\d{2,5}):\d+/gm)].map((m) => Number(m[1])).filter((p) => used.has(p));
  const taken = stacks?.stacks.some((s) => s.name === name);
  const valid = /^[a-z0-9][a-z0-9_.-]{0,62}$/.test(name) && !taken && memOk && cpuOk;
  const envOk = !!me?.user.envAccess;
  const freePort = (from: number) => { let p = from; while (used.has(p) || Object.values(values).includes(String(p))) p++; return p; };

  const files = () => {
    const base = withLimits(t.compose, dinfo?.limits?.memory === false ? '' : mem.trim().replace(/\s+/g, '').toLowerCase(), dinfo?.limits?.cpu === false ? '' : cpus);
    if (!envOk) return { compose: inline(base, values), env: undefined };
    const env = vars.map((v) => `${v.key}=${values[v.key] ?? ''}`).join('\n') + '\n';
    return { compose: base, env };
  };
  const deploy = async () => {
    try {
      const f = files();
      if (f.env && !(await elevate())) return;
      await api.post('/api/stacks', { name, compose: f.compose, env: f.env, folder: folder || undefined });
      await revalidate('/api/stacks');
      toast.ok(`${t.name} created as ${name}`);
      onClose();
      nav(`/docker/stacks/${name}`);
      runAction(name, 'start');
    } catch (e) { toast.error(e); }
  };
  const edit = () => { const f = files(); onClose(); nav('/docker/new', { state: { name, compose: f.compose, env: f.env } }); };

  return (
    <Modal wide title={<span className="row" style={{ gap: 10 }}><AppIcon icon={t.icon || undefined} title={t.name} />Deploy {t.name}</span>} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={edit} disabled={readOnly}><FileCode2 />Open in editor</button>
        <span className="grow" />
        <button className="btn ghost" onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</button>
        <AsyncButton className="btn primary" disabled={!valid || readOnly} onClick={deploy}><Rocket />Deploy</AsyncButton>
      </>}>
      {readOnly && <div className="note-box row" style={{ gap: 8, fontSize: 12.5 }}><Info width={14} style={{ flex: 'none' }} />This is the demo: look at everything Trinity fills in for you, but deploying is turned off here. Install Trinity to deploy apps on your own server.</div>}
      {t.note && <div className="note-box row" style={{ gap: 8, fontSize: 12.5 }}><Info width={14} style={{ flex: 'none' }} />{t.note}</div>}
      {fixed.length > 0 && <div className="note-box row" style={{ gap: 8, fontSize: 12.5, borderColor: 'var(--warn)' }}><AlertTriangle width={14} style={{ flex: 'none', color: 'var(--warn)' }} />
        Port{fixed.length > 1 ? 's' : ''} {fixed.join(', ')} already used by {[...new Set(fixed.map((p) => used.get(p)))].join(', ')}. Change {fixed.length > 1 ? 'them' : 'it'} in the editor.</div>}
      <div className="grid cols-2">
        <label className="field"><span>Stack name</span><input className="input mono" value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} />
          {taken && <small style={{ color: 'var(--danger)' }}>A stack with this name exists</small>}</label>
        <label className="field"><span>Location</span>
          <select className="input" value={folder} onChange={(e) => setFolder(e.target.value)}>
            <option value="">Stacks folder (top level)</option>
            {loc?.folders.map((f) => <option key={f} value={f}>{f}/</option>)}
          </select>
          <small className="mono">{loc?.root}/{folder ? `${folder}/` : ''}{name}</small></label>
      </div>
      {vars.length > 0 && <div className="grid cols-2">
        {vars.map((v) => {
          const val = values[v.key] ?? '';
          const clash = v.kind === 'port' && used.get(Number(val));
          return (
            <label key={v.key} className="field"><span>{nice(v.key)} <span className="dim mono" style={{ fontSize: 10.5 }}>{v.key}</span></span>
              <div className="row" style={{ gap: 6 }}>
                <input className="input mono" type={v.kind === 'port' || v.kind === 'id' ? 'number' : 'text'} value={val} onChange={(e) => setValues({ ...values, [v.key]: e.target.value })} />
                {v.kind === 'secret' && <button type="button" className="btn ghost sm icon" title="New random value" onClick={() => setValues({ ...values, [v.key]: secret() })}><RefreshCw /></button>}
                {clash && <button type="button" className="btn sm" onClick={() => setValues({ ...values, [v.key]: String(freePort(Number(val))) })}>Use {freePort(Number(val))}</button>}
              </div>
              {clash ? <small style={{ color: 'var(--warn)' }}>Port used by {clash}</small>
                : v.kind === 'path' && val.startsWith('./') ? <small>Inside the stack folder</small>
                : v.kind === 'secret' ? <small>Generated; saved in the stack's {envOk ? '.env' : 'compose file'}</small> : null}
            </label>
          );
        })}
      </div>}
      <div className="col" style={{ gap: 8 }}>
        <span className="label" style={{ fontSize: 10.5 }}>Limits for each service (optional)</span>
        <div className="grid cols-2">
          <label className="field"><span>Memory</span><input className="input mono" placeholder="e.g. 512m or 2g" value={mem} disabled={dinfo?.limits?.memory === false} onChange={(e) => setMem(e.target.value)} />
            {!memOk ? <small style={{ color: 'var(--danger)' }}>Like 512m or 2g</small> : <small>Keeps one app from taking the whole server. Change it later on the stack's Limits tab.</small>}</label>
          <label className="field"><span>CPU cores</span><input className="input mono" inputMode="decimal" placeholder="e.g. 1.5" value={cpus} disabled={dinfo?.limits?.cpu === false} onChange={(e) => setCpus(e.target.value.replace(',', '.'))} />
            {!cpuOk && <small style={{ color: 'var(--danger)' }}>Between 0.05 and 512</small>}</label>
        </div>
        {dinfo?.limits && (!dinfo.limits.memory || !dinfo.limits.cpu) && <CgroupHelp s={dinfo.limits} />}
      </div>
      {!envOk && vars.length > 0 && <small className="dim">You have no .env access, so the values are written straight into compose.yaml.</small>}
      <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowCompose(!showCompose)}><Pencil />{showCompose ? 'Hide' : 'Show'} compose.yaml</button>
      {showCompose && <pre className="mono code-preview">{files().compose}</pre>}
      {!stacks && <Skeleton lines={1} />}
    </Modal>
  );
}

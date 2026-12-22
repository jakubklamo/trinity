import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Search, Rocket, FileCode2, Trash2, Store, AlertTriangle, RefreshCw, Info, Layers, Check, X, Plus, Server, ArrowRight, ArrowLeft, ExternalLink } from 'lucide-react';
import { useApi } from '../../hooks.ts';
import { api, revalidate } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, useDialog, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Empty, Skeleton, Switch } from '../../ui/Bits.tsx';
import { AppIcon } from '../dashboard/Tiles.tsx';
import { useStackAction } from './actions.tsx';
import { CATALOG, type Template } from './catalog.ts';
import { combine, withLimits, withEnv, serviceNames } from './combine.ts';
import { limitError } from './limits.ts';
import { envHelp } from './envHints.ts';
import { currentHost, setHost } from '../../host.ts';
import { useReadOnly } from '../../readonly.ts';
import { CgroupHelp } from './LimitsCard.tsx';
import { bytes } from '../../format.ts';
import { tr } from '../../i18n.ts';

interface Mine { id: number; name: string; description: string; icon: string; compose: string; env: string; created_by: string | null }
interface Stacks { stacks: { name: string; containers: { ports: { public?: number }[] }[] }[]; standalone: { ports: { public?: number }[] }[] }
type Kind = 'port' | 'secret' | 'path' | 'tz' | 'id' | 'text';
interface Var { key: string; def: string; kind: Kind }

const VAR_RE = /(?<!\$)\$\{([A-Z][A-Z0-9_]*)(?::?-([^}]*))?\}/g;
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

interface Overview { id: string; name: string; ok: boolean; list?: { name: string; images?: string[] }[] }
/** An image without registry, tag or digest: lscr.io/linuxserver/sonarr:4 → linuxserver/sonarr. */
const repo = (img: string) => img.replace(/@.*$/, '').replace(/:[^/]*$/, '').replace(/^[^/]+[.:][^/]*\//, '').replace(/^library\//, '');
/** Stacks on any server that run the app's main image (the first one in its compose file). */
function installed(t: Template, servers?: Overview[]) {
  const img = /^\s*image:\s*"?([^"\s#]+)/m.exec(t.compose)?.[1];
  if (!img || !servers) return [];
  return servers.flatMap((h) => (h.list ?? []).filter((st) => st.images?.some((i) => repo(i) === repo(img))).map((st) => ({ server: h.name, stack: st.name })));
}
const whereText = (w: { server: string; stack: string }[], many: boolean) => w.map((x) => many ? `${x.server} (${x.stack})` : x.stack).join(', ');

export default function Apps() {
  const { data: mine, reload } = useApi<Mine[]>('/api/templates');
  const { data: servers } = useApi<Overview[]>('/api/hosts/overview');
  const many = (servers?.length ?? 0) > 1;
  const { can } = useAuth();
  const dialog = useDialog();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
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
  const cats = ['all', ...new Set(CATALOG.map((t) => t.category)), ...(mine?.length ? ['mine'] : [])];
  const own: Template[] = (mine ?? []).map((m) => ({ id: `mine-${m.id}`, name: m.name, category: 'mine', icon: m.icon, description: m.description || `Saved by ${m.created_by ?? 'someone'}`, compose: m.compose, env: m.env }));
  const list = [...own, ...CATALOG].filter((t) => (cat === 'all' || t.category === cat) && (!q || `${t.name} ${t.description} ${tr(t.description)} ${t.category} ${tr(t.category)}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <>
      <div className="filters">
        <div className="search"><Search /><input className="input" placeholder="Search apps" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="seg">{cats.map((c) => <button key={c} className={cat === c ? 'active' : ''} onClick={() => setCat(c)}>{c === 'all' ? 'All' : c === 'mine' ? 'Mine' : tr(c)}</button>)}</div>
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
                  <div className="row" style={{ gap: 8 }}><b style={{ fontWeight: 500 }}>{t.name}</b><span className="dim" style={{ fontSize: 11 }}>{t.category === 'mine' ? 'Mine' : tr(t.category)}</span></div>
                  <div className="dim" style={{ fontSize: 12.5, marginTop: 3 }}>{tr(t.description)}</div>
                  {(() => { const w = installed(t, servers); return w.length > 0 && <div className="installed" title={`Already running: ${whereText(w, true)}`}><Check width={11} />{many ? `On ${[...new Set(w.map((x) => x.server))].join(', ')}` : 'Installed'}</div>; })()}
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
      {pick && (pick.guide ? <Guide t={pick} onClose={() => setPick(null)} /> : <Deploy t={pick} servers={servers} onClose={() => setPick(null)} />)}
    </>
  );
}

/** Apps that install with their own script (mailcow): the steps, nothing to deploy from here. */
function Guide({ t, onClose }: { t: Template; onClose: () => void }) {
  return (
    <Modal wide title={<span className="row" style={{ gap: 10 }}><AppIcon icon={t.icon || undefined} title={t.name} />Install {t.name}</span>} onClose={onClose}
      footer={<button className="btn primary" onClick={onClose}>Done</button>}>
      <p className="dim" style={{ margin: 0 }}>{tr(t.guide![0])}</p>
      <ol className="col" style={{ margin: 0, paddingLeft: 20 }}>
        {t.guide!.slice(1).map((s) => <li key={s} style={{ userSelect: 'text' }}>{tr(s)}</li>)}
      </ol>
    </Modal>
  );
}

interface NpmCert { id: number; name: string; domains: string[]; provider: string }
type Tab = 'setup' | 'env' | 'limits' | 'domain' | 'review';

function Deploy({ t, servers, onClose }: { t: Template; servers?: Overview[]; onClose: () => void }) {
  const { me, elevate, can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const runAction = useStackAction();
  const readOnly = useReadOnly();
  const { data: hosts } = useApi<{ hosts: { id: number; name: string; url?: string }[] }>('/api/hosts');
  // which server gets the stack; every Docker call below asks that one
  const [target, setTarget] = useState(currentHost);
  const q = `?host=${target}`;
  const { data: stacks } = useApi<Stacks>(`/api/stacks${q}`);
  const { data: loc } = useApi<{ root: string; folders: string[] }>(`/api/stacks/folders${q}`);
  const { data: dinfo } = useApi<{ cpus?: number; memory?: number; limits?: { memory: boolean; cpu: boolean; swap: boolean; cgroup: string; os: string } }>(`/api/docker/info${q}`);
  // a domain can be added when Nginx Proxy Manager is connected (the certificates answer only then)
  const { data: certs } = useApi<NpmCert[]>(can('operator') ? '/api/domains/certificates' : null);
  const { data: npmConf } = useApi<{ url: string; email: string } | null>(can('admin') ? '/api/domains/npm' : null);
  const { data: dnsServers } = useApi<unknown[]>('/api/dns/servers');
  const { data: dnsDef } = useApi<{ answer: string }>(dnsServers?.length && can('operator') ? '/api/dns/default-answer' : null);
  const vars = useMemo(() => varsOf(t.compose, t.env), [t]);
  const svcs = useMemo(() => serviceNames(t.compose), [t]);
  const [tab, setTab] = useState<Tab>('setup');
  const [name, setName] = useState(t.id.replace(/^mine-\d+$/, t.name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-')));
  const [folder, setFolder] = useState('');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(vars.map((v) => [v.key,
    v.kind === 'secret' && !v.def ? secret() : v.kind === 'tz' && (!v.def || v.def === 'Etc/UTC') ? Intl.DateTimeFormat().resolvedOptions().timeZone : v.def])));
  const help = useMemo(() => envHelp(t), [t]);
  // the usual settings of this app are offered as empty rows; only filled ones are written
  const [extra, setExtra] = useState<{ svc: string; key: string; value: string; hint?: string }[]>(() => help.hints.map((h) => ({ svc: h.svc ?? svcs[0] ?? '', key: h.key, value: '', hint: h.hint })));
  const filled = extra.filter((e) => e.key && e.value !== '');
  const [start, setStart] = useState(true);
  const [mem, setMem] = useState('');
  const [cpus, setCpus] = useState('');
  const limErr = limitError(mem, cpus, { cpus: dinfo?.cpus ?? null, memory: dinfo?.memory ?? null });
  const used = useMemo(() => {
    const m = new Map<number, string>();
    for (const s of stacks?.stacks ?? []) for (const c of s.containers) for (const p of c.ports) if (p.public) m.set(p.public, s.name);
    for (const c of stacks?.standalone ?? []) for (const p of c.ports) if (p.public) m.set(p.public, 'a container');
    return m;
  }, [stacks]);
  // fixed host ports in the compose file (e.g. "53:53") clash too
  const hostPorts = [...t.compose.matchAll(/^\s*-\s*"?(\d{2,5}):\d+/gm)].map((m) => Number(m[1]));
  const fixed = hostPorts.filter((p) => used.has(p));
  const taken = stacks?.stacks.some((s) => s.name === name);
  const envOk = !!me?.user.envAccess;
  const freePort = (from: number) => { let p = from; while (used.has(p) || Object.values(values).includes(String(p))) p++; return p; };
  const badKeys = filled.filter((e) => !/^[A-Za-z_][\w.]*$/.test(e.key));
  const where = installed(t, servers);

  // domain through Nginx Proxy Manager: forwards to the chosen server's address and one of the app's ports
  const hostUrl = target === 'local' ? npmConf?.url : hosts?.hosts.find((h) => String(h.id) === target)?.url;
  const ports = [...new Set([...vars.filter((v) => v.kind === 'port').map((v) => Number(values[v.key])), ...hostPorts].filter((p) => p > 0))];
  const [dom, setDom] = useState({ on: false, name: '', port: '', host: '', cert: 'new', email: '', dns: true, dnsIp: '' });
  const d = { ...dom, port: dom.port || String(ports[0] ?? ''), host: dom.host || (() => { try { return hostUrl ? new URL(hostUrl).hostname : ''; } catch { return ''; } })(), email: dom.email || npmConf?.email || '', dnsIp: dom.dnsIp || dnsDef?.answer || '' };
  const domErr = !d.on ? null : !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(d.name) ? 'A domain like app.example.com' : !(Number(d.port) > 0) ? 'Pick the port' : !d.host ? 'Where Nginx Proxy Manager reaches this server' : d.cert === 'new' && !d.email.includes('@') ? "Let's Encrypt needs an email" : null;
  const matching = (certs ?? []).filter((c) => d.name && c.domains.some((x) => x === d.name || (x.startsWith('*.') && d.name.endsWith(x.slice(1)) && d.name.split('.').length === x.split('.').length)));
  const valid = /^[a-z0-9][a-z0-9_.-]{0,62}$/.test(name) && !taken && !limErr && !badKeys.length && !domErr;

  const files = () => {
    let base = withLimits(t.compose, dinfo?.limits?.memory === false ? '' : mem.trim().replace(/\s+/g, '').toLowerCase(), dinfo?.limits?.cpu === false ? '' : cpus);
    const bySvc: Record<string, [string, string][]> = {};
    for (const e of filled) (bySvc[e.svc || svcs[0]] ??= []).push([e.key, e.value]);
    base = withEnv(base, bySvc);
    if (!envOk) return { compose: inline(base, values), env: undefined };
    const env = vars.map((v) => `${v.key}=${values[v.key] ?? ''}`).join('\n') + '\n';
    return { compose: base, env };
  };
  const deploy = async () => {
    try {
      const f = files();
      if (f.env && !(await elevate())) return;
      await api.post(`/api/stacks${q}`, { name, compose: f.compose, env: f.env, folder: folder || undefined });
      if (d.on) {
        try {
          const r = await api.post<{ dns: { ok: boolean; error?: string }[] }>('/api/domains', { domains: [d.name.toLowerCase()], scheme: 'http', host: d.host, port: Number(d.port), certificate: d.cert === 'new' || d.cert === 'none' ? d.cert : Number(d.cert), email: d.email || undefined, force: d.cert !== 'none', websockets: true, localDns: dnsServers?.length && d.dns && d.dnsIp ? d.dnsIp.trim() : undefined });
          const bad = (r.dns ?? []).filter((x) => !x.ok);
          if (bad.length) toast.error(bad.map((x) => x.error).join('\n'));
        } catch (e) { toast.error(`${name} was created, but the domain was not added: ${(e as Error).message}`); }
      }
      if (target !== currentHost()) setHost(target);
      await revalidate('/api/stacks');
      toast.ok(start ? `${t.name} created as ${name}` : `${t.name} created as ${name}; start it when you are ready`);
      onClose();
      nav(`/docker/stacks/${name}`);
      if (start) runAction(name, 'start');
    } catch (e) { toast.error(e); }
  };
  const edit = () => { const f = files(); if (target !== currentHost()) setHost(target); onClose(); nav('/docker/new', { state: { name, compose: f.compose, env: f.env } }); };
  // a wizard: each step in turn, Deploy only on the last one, after a look at everything
  const steps = ([['setup', 'Setup', true], ['env', 'Environment', true], ['limits', 'Limits', true], ['domain', 'Domain', !!certs], ['review', 'Review', true]] as [Tab, string, boolean][]).filter(([, , show]) => show);
  const at = Math.max(0, steps.findIndex(([id]) => id === tab));
  const stepError: Record<Tab, string | null> = {
    setup: !/^[a-z0-9][a-z0-9_.-]{0,62}$/.test(name) ? 'Stack names use a-z, 0-9, _ . -' : taken ? 'A stack with this name exists' : null,
    env: badKeys.length ? 'Fix the variable names' : null, limits: limErr ? 'Fix the limits' : null, domain: domErr, review: null,
  };
  const go = (i: number) => setTab(steps[Math.min(Math.max(i, 0), steps.length - 1)][0]);
  const memText = mem.trim() && dinfo?.limits?.memory !== false ? mem.trim() : null;
  const cpuText = cpus && dinfo?.limits?.cpu !== false ? `${cpus} cores` : null;

  return (
    <Modal wide title={<span className="row" style={{ gap: 10 }}><AppIcon icon={t.icon || undefined} title={t.name} />Deploy {t.name}</span>} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={edit} disabled={readOnly}><FileCode2 />Open in editor</button>
        <span className="grow" />
        {at === 0 ? <button className="btn ghost" onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</button> : <button className="btn ghost" onClick={() => go(at - 1)}><ArrowLeft />Back</button>}
        {tab !== 'review'
          ? <button className="btn primary" disabled={!!stepError[tab]} title={stepError[tab] ?? undefined} onClick={() => go(at + 1)}>Next<ArrowRight /></button>
          : <AsyncButton className="btn primary" disabled={!valid || readOnly} onClick={deploy}><Rocket />{start ? 'Deploy' : 'Create'}</AsyncButton>}
      </>}>
      {readOnly && <div className="note-box row" style={{ gap: 8, fontSize: 12.5 }}><Info width={14} style={{ flex: 'none' }} />This is the demo: look at everything Trinity fills in for you, but deploying is turned off here. Install Trinity to deploy apps on your own server.</div>}
      {where.length > 0 && <div className="note-box row" style={{ gap: 8, fontSize: 12.5 }}><Check width={14} style={{ flex: 'none' }} />Already running: {whereText(where, (servers?.length ?? 0) > 1)}. Deploying again makes a second copy.</div>}
      {t.note && <div className="note-box row" style={{ gap: 8, fontSize: 12.5 }}><Info width={14} style={{ flex: 'none' }} />{tr(t.note)}</div>}
      {fixed.length > 0 && <div className="note-box row" style={{ gap: 8, fontSize: 12.5, borderColor: 'var(--warn)' }}><AlertTriangle width={14} style={{ flex: 'none', color: 'var(--warn)' }} />
        Port{fixed.length > 1 ? 's' : ''} {fixed.join(', ')} already used by {[...new Set(fixed.map((p) => used.get(p)))].join(', ')}. Change {fixed.length > 1 ? 'them' : 'it'} in the editor.</div>}
      <ol className="wizard-steps">
        {steps.map(([id, label], i) => (
          <li key={id} className={i === at ? 'active' : i < at ? 'done' : ''}>
            <button onClick={() => go(i)} aria-current={i === at ? 'step' : undefined}>
              <span className="n">{i < at && !stepError[id] ? <Check width={11} /> : i + 1}</span>{label}
              {id === 'env' && filled.length > 0 && <span className="dim"> · {filled.length}</span>}
              {id === 'domain' && d.on && <span className="dim"> · on</span>}
            </button>
          </li>
        ))}
      </ol>

      {tab === 'setup' && <>
        <div className={`grid ${hosts?.hosts.length ? 'cols-3' : 'cols-2'}`}>
          {!!hosts?.hosts.length && <label className="field"><span>Server</span>
            <select className="input" value={target} onChange={(e) => { setTarget(e.target.value); setFolder(''); }}>
              <option value="local">This server</option>
              {hosts.hosts.map((h) => <option key={h.id} value={String(h.id)}>{h.name}</option>)}
            </select>
            <small><Server width={11} style={{ verticalAlign: -1 }} /> {dinfo ? `${dinfo.cpus ?? '?'} cores, ${dinfo.memory ? bytes(dinfo.memory) : '?'} memory` : 'checking…'}</small></label>}
          <label className="field"><span>Stack name</span><input className="input mono" value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} />
            {taken && <small style={{ color: 'var(--danger)' }}>A stack with this name exists</small>}</label>
          <label className="field"><span>Location</span>
            <select className="input" value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="">Stacks folder (top level)</option>
              {loc?.folders.map((f) => <option key={f} value={f}>{f}/</option>)}
            </select>
            <small className="mono ellipsis">{loc?.root}/{folder ? `${folder}/` : ''}{name}</small></label>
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
        {!envOk && vars.length > 0 && <small className="dim">You have no .env access, so the values are written straight into compose.yaml.</small>}
      </>}

      {tab === 'env' && <div className="col" style={{ gap: 8 }}>
        <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Optional. {help.hints.length ? `Settings people often change for ${t.name} are listed below; fill in the ones you want, empty ones are left out.` : 'Add settings from the app\'s documentation.'} They go into the service's <code className="mono">environment:</code>; one with the same name as the template's replaces it.
          {help.docs && <> <a href={help.docs} target="_blank" rel="noreferrer" className="row" style={{ display: 'inline-flex', gap: 4 }}>All options in the {t.name} docs<ExternalLink width={11} /></a></>}</p>
        {extra.map((e, i) => {
          const set = (p: Partial<typeof e>) => setExtra(extra.map((x, j) => (j === i ? { ...x, ...p } : x)));
          return (
            <div key={i} className="env-row">
              <div className="row wrap" style={{ gap: 6 }}>
                {svcs.length > 1 && <select className="input" style={{ width: 150, flex: 'none' }} value={e.svc} onChange={(ev) => set({ svc: ev.target.value })} aria-label="Service">{svcs.map((x) => <option key={x}>{x}</option>)}</select>}
                <input className="input mono" style={{ width: 230, flex: 'none', borderColor: badKeys.includes(e) ? 'var(--danger)' : undefined }} placeholder="NAME" value={e.key} onChange={(ev) => set({ key: ev.target.value.trim() })} aria-label="Variable name" />
                <input className="input mono" style={{ flex: "1 1 160px", minWidth: 0 }} placeholder={tr(e.hint ? 'optional' : 'value')} value={e.value} onChange={(ev) => set({ value: ev.target.value })} aria-label={`Value of ${e.key || 'the variable'}`} />
                <button className="btn ghost sm icon" title="Remove" onClick={() => setExtra(extra.filter((_, j) => j !== i))}><Trash2 /></button>
              </div>
              {e.hint && <small className="dim">{e.hint}</small>}
            </div>
          );
        })}
        {badKeys.length > 0 && <small style={{ color: 'var(--danger)' }}>Names use letters, digits and _ and do not start with a digit.</small>}
        <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setExtra([...extra, { svc: svcs[0] ?? '', key: '', value: '' }])}><Plus />Add variable</button>
      </div>}

      {tab === 'limits' && <div className="col" style={{ gap: 8 }}>
        <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Optional, for each service. Keeps one app from taking the whole server; change it later on the stack's Limits tab.{dinfo?.cpus ? ` This server has ${dinfo.cpus} cores and ${dinfo.memory ? bytes(dinfo.memory) : '?'} of memory.` : ''}</p>
        <div className="grid cols-2">
          <label className="field"><span>Memory</span><input className="input mono" placeholder="e.g. 512m or 2g" value={mem} disabled={dinfo?.limits?.memory === false} onChange={(e) => setMem(e.target.value)} />
            {limErr?.mem && <small style={{ color: 'var(--danger)' }}>{limErr.mem}</small>}</label>
          <label className="field"><span>CPU cores</span><input className="input mono" type="number" min={0.05} max={dinfo?.cpus} step={0.25} placeholder="e.g. 1.5" value={cpus} disabled={dinfo?.limits?.cpu === false} onChange={(e) => setCpus(e.target.value.replace(',', '.'))} />
            {limErr?.cpu && <small style={{ color: 'var(--danger)' }}>{limErr.cpu}</small>}</label>
        </div>
        {dinfo?.limits && (!dinfo.limits.memory || !dinfo.limits.cpu) && <CgroupHelp s={dinfo.limits} />}
      </div>}

      {tab === 'domain' && <div className="col" style={{ gap: 10 }}>
        <Switch on={d.on} onChange={(on) => setDom({ ...dom, on })} label="Add a domain in Nginx Proxy Manager" />
        {d.on && <>
          <div className="grid cols-3">
            <label className="field"><span>Domain</span><input className="input mono" placeholder="app.example.com" value={d.name} onChange={(e) => setDom({ ...dom, name: e.target.value.trim().toLowerCase() })} /></label>
            <label className="field"><span>Forward to</span><input className="input mono" placeholder="192.168.1.10" value={d.host} onChange={(e) => setDom({ ...dom, host: e.target.value.trim() })} /><small>This server's address, as NPM reaches it</small></label>
            <label className="field"><span>Port</span>
              {ports.length > 1 ? <select className="input" value={d.port} onChange={(e) => setDom({ ...dom, port: e.target.value })}>{ports.map((p) => <option key={p}>{p}</option>)}</select>
                : <input className="input mono" type="number" value={d.port} onChange={(e) => setDom({ ...dom, port: e.target.value })} />}</label>
          </div>
          <div className="grid cols-2">
            <label className="field"><span>Certificate</span>
              <select className="input" value={d.cert} onChange={(e) => setDom({ ...dom, cert: e.target.value })}>
                <option value="new">New from Let's Encrypt</option>
                {matching.length > 0 && <optgroup label="Covers this domain">{matching.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
                {(certs ?? []).length > matching.length && <optgroup label="Other certificates in NPM">{certs!.filter((c) => !matching.includes(c)).map((c) => <option key={c.id} value={c.id}>{c.name}{c.provider === 'other' ? ' (custom)' : ''}</option>)}</optgroup>}
                <option value="none">None (HTTP only)</option>
              </select></label>
            {d.cert === 'new' && <label className="field"><span>Email for Let's Encrypt</span><input className="input" type="email" value={d.email} onChange={(e) => setDom({ ...dom, email: e.target.value })} /></label>}
          </div>
          {!!dnsServers?.length && <div className="row wrap" style={{ gap: 12 }}>
            <Switch on={d.dns} onChange={(dns) => setDom({ ...dom, dns })} label="Add a local DNS record" />
            {d.dns && <input className="input mono" style={{ width: 180 }} placeholder="192.168.1.10" value={d.dnsIp} onChange={(e) => setDom({ ...dom, dnsIp: e.target.value })} title="IP where your proxy listens in the LAN" />}
          </div>}
          {domErr ? <small style={{ color: 'var(--danger)' }}>{domErr}</small> : <small className="dim">Added after the stack is created. The domain's public DNS must point to your network, with ports 80 and 443 reaching NPM.</small>}
        </>}
      </div>}

      {tab === 'review' && <div className="col" style={{ gap: 12 }}>
        <dl className="review">
          {!!hosts?.hosts.length && <><dt>Server</dt><dd>{target === 'local' ? 'This server' : hosts.hosts.find((h) => String(h.id) === target)?.name}</dd></>}
          <dt>Stack</dt><dd className="mono">{name}</dd>
          <dt>Folder</dt><dd className="mono ellipsis">{loc?.root}/{folder ? `${folder}/` : ''}{name}</dd>
          {ports.length > 0 && <><dt>Ports</dt><dd className="mono">{ports.join(', ')}</dd></>}
          <dt>Environment</dt><dd>{filled.length ? <span className="mono">{filled.map((e) => e.key).join(', ')}</span> : <span className="dim">from the template only</span>}</dd>
          <dt>Limits</dt><dd>{memText || cpuText ? [memText && `memory ${memText}`, cpuText].filter(Boolean).join(', ') + ' per service' : <span className="dim">none</span>}</dd>
          {!!certs && <><dt>Domain</dt><dd>{d.on ? <><span className="mono">{d.name}</span> → {d.host}:{d.port}</> : <span className="dim">none</span>}</dd></>}
        </dl>
        {Object.entries(stepError).filter(([, v]) => v).map(([k, v]) => <div key={k} className="error-box" style={{ fontSize: 12.5 }}>{v}</div>)}
        <Switch on={start} onChange={setStart} label="Start it right after it is created" />
        <details className="compose-details">
          <summary>compose.yaml</summary>
          <pre className="mono code-preview">{files().compose}</pre>
        </details>
      </div>}
      {!stacks && <Skeleton lines={1} />}
    </Modal>
  );
}

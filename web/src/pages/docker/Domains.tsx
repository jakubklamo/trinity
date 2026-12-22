import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Globe, Plus, Trash2, ExternalLink, Activity, Search, Plug, Lock, LockOpen, Network, Pencil, ShieldCheck } from 'lucide-react';
import DnsServers, { type DnsRecords } from './DnsServers.tsx';
import { useApi } from '../../hooks.ts';
import { api } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, useDialog, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Empty, Skeleton, Switch } from '../../ui/Bits.tsx';
import { locale } from '../../i18n.ts';

interface Domain {
  key: string; domains: string[]; source: 'npm' | 'traefik' | 'caddy'; npmId?: number; enabled: boolean; target: string;
  npm?: { scheme: 'http' | 'https'; host: string; port: number; certificateId: number; websockets: boolean };
  container?: { id: string; name: string; stack?: string; state: string };
  ssl: { on: boolean; forced?: boolean; issuer?: string; expires?: number; error?: string };
}
interface Data { domains: Domain[]; npm: { connected: boolean; error?: string; url?: string } }
interface NpmCert { id: number; name: string; domains: string[]; provider: string; expires: number }
/** Whether a certificate covers a name, directly or by a wildcard one level up. */
const covers = (c: NpmCert, n: string) => c.domains.some((d) => d === n || (d.startsWith('*.') && n.endsWith(d.slice(1)) && n.split('.').length === d.split('.').length));
interface Targets { npmContainer: string | null; gateway: string | null; containers: { id: string; name: string; stack?: string; ports: { private: number; public: number | null }[]; sharedNetwork: string | null }[] }

function Cert({ s }: { s: Domain['ssl'] }) {
  if (!s.on) return <span className="pill"><LockOpen width={11} />no HTTPS</span>;
  if (!s.expires) return <span className="pill" title={s.error}><Lock width={11} />{s.error ? 'unknown' : 'HTTPS'}</span>;
  const days = Math.floor((s.expires - Date.now()) / 86_400_000);
  const cls = days < 3 ? ' crit' : days <= 14 ? ' high' : '';
  return <span className={`pill sev${cls}`} title={`${s.issuer ?? ''} · until ${new Date(s.expires).toLocaleDateString(locale)}`}><Lock width={11} />{days < 0 ? 'expired' : `${days} days`}</span>;
}

/** A record for the name itself or a matching wildcard (*.example.com). */
const dnsFor = (recs: DnsRecords['records'] | undefined, name: string) => (recs ?? []).find((r) => r.domain === name)
  ?? (recs ?? []).find((r) => r.domain.startsWith('*.') && name.endsWith(r.domain.slice(1)) && name.split('.').length === r.domain.split('.').length);

export default function Domains() {
  const { data, reload } = useApi<Data>('/api/domains');
  const { data: dns, reload: reloadDns } = useApi<DnsRecords>('/api/dns/records');
  const [dnsOpen, setDnsOpen] = useState(false);
  const hasDns = !!dns?.servers.length;
  const addDns = async (names: string[]) => {
    const def = await api.get<{ answer: string }>('/api/dns/default-answer').catch(() => ({ answer: '' }));
    const ip = await dialog.prompt(`Local DNS for ${names.join(', ')}`, { label: 'IP address (where your proxy listens in the LAN)', initial: def.answer, placeholder: '192.168.1.10' }, { confirm: 'Add record' });
    if (!ip) return;
    try { report(await api.post('/api/dns/records', { records: names.map((domain) => ({ domain, answer: ip.trim() })) })); reloadDns(); } catch (e) { toast.error(e); }
  };
  const report = (r: { server: string; ok: boolean; error?: string }[]) => {
    const bad = r.filter((x) => !x.ok);
    if (bad.length) toast.error(bad.map((x) => x.error).join('\n')); else if (r.length) toast.ok(`DNS record added on ${r.map((x) => x.server).join(', ')}`);
  };
  const { can } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const [q, setQ] = useState('');
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<Domain | null>(null);
  const [certsOpen, setCertsOpen] = useState(false);
  const editDns = async (r: { domain: string; answer: string }) => {
    const ip = await dialog.prompt(`Local DNS for ${r.domain}`, { label: 'IP address', initial: r.answer }, { confirm: 'Save' });
    if (!ip || ip.trim() === r.answer) return;
    try {
      const out = await api.post<{ server: string; ok: boolean; error?: string }[]>('/api/dns/records/update', { from: r, to: { domain: r.domain, answer: ip.trim() } });
      const bad = out.filter((x) => !x.ok);
      if (bad.length) toast.error(bad.map((x) => x.error).join('\n')); else toast.ok('DNS record changed');
      reloadDns();
    } catch (e) { toast.error(e); }
  };
  const setEnabled = async (d: Domain, on: boolean) => {
    try { await api.post(`/api/domains/npm/${d.npmId}/enabled`, { enabled: on }); reload(); } catch (e) { toast.error(e); }
  };
  const [connect, setConnect] = useState(false);
  const list = (data?.domains ?? []).filter((d) => !q || `${d.domains.join(' ')} ${d.container?.name ?? ''} ${d.target}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.domains[0].localeCompare(b.domains[0]));
  const watch = async (d: Domain) => {
    try {
      const host = d.domains[0].replace(/^\*\./, '');
      await api.post('/api/monitors', { name: host, type: 'http', target: `https://${host}`, interval: 60, group: 'Domains' });
      if (d.ssl.on) await api.post('/api/monitors', { name: `${host} certificate`, type: 'cert', target: host, interval: 21_600, config: { certDays: 14 }, group: 'Domains' });
      toast.ok(`Monitoring ${host}`);
    } catch (e) { toast.error(e); }
  };
  if (!data) return <div className="card card-body"><Skeleton lines={6} /></div>;
  return (
    <>
      <div className="filters">
        <div className="search"><Search /><input className="input" placeholder="Filter domains or containers" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <span className="grow" />
        {data.npm.connected
          ? <span className="dim" style={{ fontSize: 12 }}>Nginx Proxy Manager · {data.npm.url}{can('admin') && <> · <button className="link-btn" onClick={() => setConnect(true)}>change</button></>}</span>
          : can('admin') && <button className="btn" onClick={() => setConnect(true)}><Plug />Connect Nginx Proxy Manager</button>}
        {data.npm.connected && can('operator') && <button className="btn" onClick={() => setCertsOpen(true)}><ShieldCheck />Certificates</button>}
        {can('admin') && <button className="btn" onClick={() => setDnsOpen(true)} title="AdGuard Home / Pi-hole"><Network />Local DNS{hasDns ? ` · ${dns!.servers.length}` : ''}</button>}
        {data.npm.connected && can('operator') && <button className="btn primary" onClick={() => setAdd(true)}><Plus />Add domain</button>}
      </div>
      {data.npm.error && <div className="error-box" style={{ marginBottom: 12 }}>{data.npm.error}</div>}
      <div className="card">
        {!list.length ? (
          <Empty icon={<Globe />}>{data.domains.length ? 'No domains match.' : 'No domains found. Connect Nginx Proxy Manager, or use Traefik / Caddy labels on your containers.'}</Empty>
        ) : (
          <div style={{ overflowX: 'auto' }}><table className="table">
            <thead><tr><th>Domain</th><th>Points to</th><th>Certificate</th>{hasDns && <th>Local DNS</th>}<th className="hide-sm">Via</th><th /></tr></thead>
            <tbody>{list.map((d) => (
              <tr key={d.key} style={d.enabled ? undefined : { opacity: 0.5 }}>
                <td>{d.domains.map((x) => <div key={x}><a className="mono" style={{ fontSize: 12.5 }} href={`${d.ssl.on ? 'https' : 'http'}://${x.replace(/^\*\./, '')}`} target="_blank" rel="noreferrer">{x}</a></div>)}</td>
                <td>{d.container
                  ? <Link to={d.container.stack ? `/docker/stacks/${d.container.stack}` : `/docker/containers/${d.container.id}`} className="row" style={{ gap: 6 }}><span className={`dot ${d.container.state}`} />{d.container.name}</Link>
                  : <span className="dim" style={{ fontSize: 12 }}>not a container here</span>}
                  <div className="dim mono" style={{ fontSize: 10.5 }}>{d.target}</div></td>
                <td><Cert s={d.ssl} /></td>
                {hasDns && <td>{(() => {
                  const missing = d.domains.filter((n) => !dnsFor(dns!.records, n));
                  const found = d.domains.map((n) => dnsFor(dns!.records, n)).find(Boolean);
                  return <span className="row" style={{ gap: 6 }}>
                    {found && (can('admin')
                      ? <button className="pill mono" style={{ cursor: 'pointer' }} title={`${found.domain} → ${found.answer} (${found.server}). Click to change.`} onClick={() => editDns(found)}>{found.answer}</button>
                      : <span className="pill mono" title={`${found.domain} → ${found.answer} (${found.server})`}>{found.answer}</span>)}
                    {missing.length > 0 && (can('operator') ? <button className="btn sm ghost" title={`No local record for ${missing.join(', ')}`} onClick={() => addDns(missing)}><Plus />{found ? 'more' : 'add'}</button> : !found && <span className="dim" style={{ fontSize: 11.5 }}>none</span>)}
                  </span>;
                })()}</td>}
                <td className="hide-sm"><span className="pill">{d.source === 'npm' ? 'NPM' : d.source === 'traefik' ? 'Traefik' : 'Caddy'}</span></td>
                <td className="actions">
                  {d.npmId && can('admin') && <Switch on={d.enabled} onChange={(v) => setEnabled(d, v)} title={d.enabled ? 'Enabled in Nginx Proxy Manager' : 'Disabled in Nginx Proxy Manager'} />}
                  {d.npm && can('admin') && <button className="btn sm ghost icon" title="Edit" onClick={() => setEdit(d)}><Pencil /></button>}
                  <a className="btn sm ghost icon" title="Open" href={`${d.ssl.on ? 'https' : 'http'}://${d.domains[0].replace(/^\*\./, '')}`} target="_blank" rel="noreferrer"><ExternalLink /></a>
                  {can('operator') && <AsyncButton className="btn sm ghost icon" title="Add uptime and certificate monitors" onClick={() => watch(d)}><Activity /></AsyncButton>}
                  {d.npmId && can('admin') && <AsyncButton className="btn sm ghost icon" title="Remove from Nginx Proxy Manager" onClick={async () => {
                    if (!(await dialog.confirm(`Remove ${d.domains[0]}?`, 'The proxy host is deleted in Nginx Proxy Manager. The container keeps running.', { confirm: 'Remove', danger: true }))) return;
                    try { await api.del(`/api/domains/npm/${d.npmId}`); reload(); } catch (e) { toast.error(e); }
                  }}><Trash2 /></AsyncButton>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      <p className="dim" style={{ fontSize: 12, marginTop: 12 }}>Trinity warns you (System notifications) when a certificate has 10 days or less left.</p>
      {connect && <Connect onClose={() => setConnect(false)} onSaved={() => { setConnect(false); reload(); }} connected={data.npm.connected} />}
      {(add || edit) && <AddDomain hasDns={hasDns} edit={edit} onClose={() => { setAdd(false); setEdit(null); }} onSaved={(r) => { setAdd(false); setEdit(null); reload(); if (r.length) { report(r); reloadDns(); } }} />}
      {certsOpen && <Certificates domains={data.domains} onClose={() => setCertsOpen(false)} />}
      {dnsOpen && <DnsServers onClose={() => setDnsOpen(false)} onChanged={reloadDns} />}
    </>
  );
}

function Connect({ onClose, onSaved, connected }: { onClose: () => void; onSaved: () => void; connected: boolean }) {
  const { data } = useApi<{ url: string; email: string; hasTotpSecret: boolean } | null>('/api/domains/npm');
  const toast = useToast();
  const [v, setV] = useState<{ url: string; email: string; password: string } | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  const [secret, setSecret] = useState('');
  const [secretOn, setUseSecret] = useState<boolean | null>(null);
  const useSecret = secretOn ?? !!data?.hasTotpSecret;
  const cur = v ?? { url: data?.url ?? 'http://', email: data?.email ?? '', password: '' };
  const submit = async () => {
    try {
      const r = await api.put<{ ok?: boolean; needs2fa?: boolean }>('/api/domains/npm', { ...cur, code: code || undefined, totpSecret: useSecret ? (secret || undefined) : data?.hasTotpSecret ? '' : undefined });
      if (r.needs2fa) { setNeedsCode(true); return; }
      toast.ok('Connected'); onSaved();
    } catch (e) { toast.error(e); }
  };
  return (
    <Modal title="Nginx Proxy Manager" onClose={onClose} footer={<>
      {connected && <AsyncButton className="btn ghost" onClick={async () => { await api.del('/api/domains/npm'); onSaved(); }}>Disconnect</AsyncButton>}
      <span className="grow" />
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={needsCode && !code && !(useSecret && (secret || data?.hasTotpSecret))} onClick={submit}>{needsCode ? 'Verify' : 'Connect'}</AsyncButton>
    </>}>
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Use the admin address (port 81) and an NPM user. A separate NPM user just for Trinity is a good idea.</p>
      <label className="field"><span>Admin address</span><input className="input mono" placeholder="http://192.168.1.10:81" value={cur.url} onChange={(e) => setV({ ...cur, url: e.target.value })} /></label>
      <label className="field"><span>Email</span><input className="input" value={cur.email} onChange={(e) => setV({ ...cur, email: e.target.value })} /></label>
      <label className="field"><span>Password</span><input className="input" type="password" placeholder={data ? 'unchanged' : ''} value={cur.password} onChange={(e) => setV({ ...cur, password: e.target.value })} autoComplete="off" /></label>
      {needsCode && <label className="field"><span>2FA code</span>
        <input className="input mono" autoFocus inputMode="numeric" placeholder="123456" value={code} onChange={(e) => setCode(e.target.value.trim())} onKeyDown={(e) => { if (e.key === 'Enter' && code) submit(); }} />
        <small>From your authenticator app, or one of NPM's backup codes. Trinity then renews its session by itself; if it was off for more than a day you will be asked again, unless you save the secret below.</small></label>}
      <Switch on={useSecret} onChange={setUseSecret} label={<span>Sign in by itself with the 2FA secret {data?.hasTotpSecret && <span className="dim">(saved)</span>}</span>} />
      {useSecret && <label className="field"><span>2FA secret</span>
        <input className="input mono" placeholder="JBSWY3DPEHPK3PXP…" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
        <small>The text code shown next to the QR code when 2FA was set up in NPM. It is stored on this server like the password; leave empty to keep the saved one.</small></label>}
    </Modal>
  );
}

function AddDomain({ hasDns, edit, onClose, onSaved }: { hasDns: boolean; edit?: Domain | null; onClose: () => void; onSaved: (dns: { server: string; ok: boolean; error?: string }[]) => void }) {
  const { data: t } = useApi<Targets>('/api/domains/targets');
  const { data: certs } = useApi<NpmCert[]>('/api/domains/certificates');
  const toast = useToast();
  const e0 = edit?.npm;
  const [domain, setDomain] = useState(edit ? edit.domains.join(', ') : '');
  const [ct, setCt] = useState('');
  const [via, setVia] = useState<'network' | 'host'>('network');
  const [host, setHost] = useState(e0?.host ?? '');
  const [port, setPort] = useState(e0 ? String(e0.port) : '');
  const [scheme, setScheme] = useState<'http' | 'https'>(e0?.scheme ?? 'http');
  const [cert, setCert] = useState<string>(e0 ? (e0.certificateId ? String(e0.certificateId) : 'none') : 'new');
  const [email, setEmail] = useState('');
  const [force, setForce] = useState(edit ? edit.ssl.forced !== false : true);
  const [websockets, setWebsockets] = useState(e0?.websockets ?? true);
  const { data: def } = useApi<{ answer: string }>(hasDns ? '/api/dns/default-answer' : null);
  const [dnsOn, setDnsOn] = useState(true);
  const [dnsIp, setDnsIp] = useState<string | null>(null);
  const ip = dnsIp ?? def?.answer ?? '';
  const c = t?.containers.find((x) => x.id === ct);
  const pick = (id: string, how = via) => {
    const x = t?.containers.find((y) => y.id === id);
    setCt(id);
    if (!x) return;
    const mode = how === 'network' && x.sharedNetwork ? 'network' : x.ports.some((p) => p.public) ? 'host' : 'network';
    setVia(mode);
    const p = x.ports[0];
    if (mode === 'network') { setHost(x.name); setPort(String(p?.private ?? 80)); } else { setHost(t?.gateway ?? ''); setPort(String(x.ports.find((y) => y.public)?.public ?? '')); }
  };
  const names = domain.split(/[\s,]+/).filter(Boolean);
  const matching = useMemo(() => (certs ?? []).filter((x) => names.length && names.every((n) => covers(x, n))), [certs, domain]); // eslint-disable-line react-hooks/exhaustive-deps
  // custom certificates (uploaded to NPM) may not list the name the way Trinity expects, so the rest can be picked too
  const others = (certs ?? []).filter((x) => !matching.includes(x));
  const picked = certs?.find((x) => String(x.id) === cert);
  const valid = names.length > 0 && host && Number(port) > 0 && (cert !== 'new' || email.includes('@'));
  return (
    <Modal wide title={edit ? `Edit ${edit.domains[0]}` : 'Add a domain'} onClose={onClose} footer={<>
      <span className="grow" />
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!valid} onClick={async () => {
        try {
          const body = { domains: names, scheme, host, port: Number(port), certificate: cert === 'new' || cert === 'none' ? cert : Number(cert), email: email || undefined, force, websockets };
          if (edit) { await api.put(`/api/domains/npm/${edit.npmId}`, body); toast.ok(cert === 'new' ? 'Saved; the certificate takes up to a minute' : 'Saved'); onSaved([]); return; }
          const r = await api.post<{ dns: { server: string; ok: boolean; error?: string }[] }>('/api/domains', { ...body, localDns: hasDns && dnsOn && ip ? ip.trim() : undefined });
          toast.ok(cert === 'new' ? 'Added; the certificate takes up to a minute' : 'Added'); onSaved(r.dns ?? []);
        } catch (e) { toast.error(e); }
      }}>{edit ? 'Save' : 'Add'}</AsyncButton>
    </>}>
      {!edit && <div className="note-box" style={{ fontSize: 12.5 }}>The domain's DNS must point to this network's public IP, and ports 80 and 443 must reach Nginx Proxy Manager{t?.npmContainer ? ` (${t.npmContainer})` : ''}.</div>}
      <label className="field"><span>Domain</span><input className="input mono" placeholder="app.example.com" autoFocus value={domain} onChange={(e) => setDomain(e.target.value.trim().toLowerCase())} /><small>Several names: separate with commas.</small></label>
      {!edit && <div className="grid cols-2">
        <label className="field"><span>Container</span>
          <select className="input" value={ct} onChange={(e) => pick(e.target.value)}>
            <option value="">Choose…</option>
            {t?.containers.map((x) => <option key={x.id} value={x.id}>{x.name}{x.stack && x.stack !== x.name ? ` (${x.stack})` : ''}</option>)}
          </select></label>
        {c && <label className="field"><span>Reach it</span>
          <select className="input" value={via} onChange={(e) => pick(ct, e.target.value as 'network' | 'host')}>
            {c.sharedNetwork && <option value="network">Over Docker network {c.sharedNetwork}</option>}
            {c.ports.some((p) => p.public) && <option value="host">Over the published port</option>}
            {!c.sharedNetwork && <option value="network">By name (connect it to NPM's network first)</option>}
          </select></label>}
      </div>}
      <div className="grid cols-3">
        <label className="field"><span>Scheme</span><select className="input" value={scheme} onChange={(e) => setScheme(e.target.value as 'http' | 'https')}><option>http</option><option>https</option></select></label>
        <label className="field"><span>Forward host</span><input className="input mono" value={host} onChange={(e) => setHost(e.target.value)} /></label>
        <label className="field"><span>Port</span>
          {c && via === 'network' && c.ports.length > 1
            ? <select className="input" value={port} onChange={(e) => setPort(e.target.value)}>{[...new Set(c.ports.map((p) => p.private))].map((p) => <option key={p}>{p}</option>)}</select>
            : <input className="input mono" type="number" value={port} onChange={(e) => setPort(e.target.value)} />}</label>
      </div>
      <div className="grid cols-2">
        <label className="field"><span>Certificate</span>
          <select className="input" value={cert} onChange={(e) => setCert(e.target.value)}>
            <option value="new">New from Let's Encrypt</option>
            {matching.length > 0 && <optgroup label="Covers this domain">{matching.map((x) => <option key={x.id} value={x.id}>{x.name}{x.provider === 'other' ? ' (custom)' : ''}</option>)}</optgroup>}
            {others.length > 0 && <optgroup label="Other certificates in NPM">{others.map((x) => <option key={x.id} value={x.id}>{x.name}{x.provider === 'other' ? ' (custom)' : ''}</option>)}</optgroup>}
            <option value="none">None (HTTP only)</option>
          </select>
          {picked && names.length > 0 && !matching.includes(picked) && <small style={{ color: 'var(--warn)' }}>This certificate is not issued for {names.join(', ')}; browsers will warn.</small>}</label>
        {cert === 'new' && <label className="field"><span>Email for Let's Encrypt</span><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
      </div>
      <div className="row wrap" style={{ gap: 18 }}>
        {cert !== 'none' && <Switch on={force} onChange={setForce} label="Redirect HTTP to HTTPS" />}
        <Switch on={websockets} onChange={setWebsockets} label="WebSockets" />
      </div>
      {hasDns && !edit && <div className="row wrap" style={{ gap: 12 }}>
        <Switch on={dnsOn} onChange={setDnsOn} label="Add a local DNS record" />
        {dnsOn && <input className="input mono" style={{ width: 180 }} placeholder="192.168.1.10" value={ip} onChange={(e) => setDnsIp(e.target.value)} title="IP where your proxy listens in the LAN" />}
      </div>}
    </Modal>
  );
}

/** Every certificate in Nginx Proxy Manager: issuer, names, expiry and which domains use it. */
function Certificates({ domains, onClose }: { domains: Domain[]; onClose: () => void }) {
  const { data } = useApi<NpmCert[]>('/api/domains/certificates');
  return (
    <Modal wide title="Certificates" onClose={onClose} footer={<><span className="grow" /><button className="btn primary" onClick={onClose}>Done</button></>}>
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Certificates kept in Nginx Proxy Manager, including custom ones uploaded there. Pick one for a domain with its edit button.</p>
      {!data ? <Skeleton lines={4} /> : !data.length ? <div className="note-box">No certificates yet.</div> : (
        <div style={{ overflowX: 'auto' }}><table className="table">
          <thead><tr><th>Certificate</th><th>Issuer</th><th>Expires</th><th>Used by</th></tr></thead>
          <tbody>{[...data].sort((a, b) => a.expires - b.expires).map((c) => {
            const used = domains.filter((d) => d.npm?.certificateId === c.id);
            return (
              <tr key={c.id}>
                <td><b style={{ fontWeight: 500 }}>{c.name}</b>{c.domains.map((d) => <div key={d} className="dim mono" style={{ fontSize: 11 }}>{d}</div>)}</td>
                <td><span className="pill">{c.provider === 'letsencrypt' ? "Let's Encrypt" : 'Custom'}</span></td>
                <td><Cert s={{ on: true, expires: c.expires }} /></td>
                <td style={{ fontSize: 12 }}>{used.length ? used.map((d) => <div key={d.key} className="mono">{d.domains[0]}</div>) : <span className="dim">not used</span>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
    </Modal>
  );
}

import { useState } from 'react';
import { Plus, Pencil, Trash2, Server, Wand2 } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useToast, useDialog, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Dot } from '../../ui/Bits.tsx';

export interface DnsServer { id: string; kind: 'adguard' | 'pihole'; name: string; url?: string; username?: string; password?: string; totpSecret?: string }
export interface DnsRecords { servers: { id: string; name: string; kind: string; ok: boolean; error?: string; count: number }[]; records: { domain: string; answer: string; server: string }[] }
const KIND = { adguard: 'AdGuard Home', pihole: 'Pi-hole' } as const;

/** AdGuard Home / Pi-hole servers that get local DNS records for new domains. */
export default function DnsServers({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { data, reload } = useApi<DnsServer[]>('/api/dns/servers');
  const { data: status, reload: reloadRecords } = useApi<DnsRecords>('/api/dns/records');
  const toast = useToast();
  const [q, setQ] = useState('');
  const report = (out: { server: string; ok: boolean; error?: string }[], ok: string) => {
    const bad = out.filter((x) => !x.ok);
    if (bad.length) toast.error(bad.map((x) => x.error).join('\n')); else toast.ok(ok);
    reloadRecords(); onChanged();
  };
  const editRecord = async (r: { domain: string; answer: string }) => {
    const v = await dialog.prompt(`Change ${r.domain}`, { label: 'Name and IP, like: app.example.com 192.168.1.10', initial: `${r.domain} ${r.answer}` }, { confirm: 'Save' });
    const [domain, answer] = (v ?? '').trim().split(/\s+/);
    if (!domain || !answer || (domain === r.domain && answer === r.answer)) return;
    try { report(await api.post('/api/dns/records/update', { from: { domain: r.domain, answer: r.answer }, to: { domain, answer } }), 'Record changed'); } catch (e) { toast.error(e); }
  };
  const records = [...new Map((status?.records ?? []).filter((r) => !q || `${r.domain} ${r.answer}`.includes(q.toLowerCase())).map((r) => [`${r.domain} ${r.answer}`, r])).values()]
    .sort((a, b) => a.domain.localeCompare(b.domain));
  const dialog = useDialog();
  const [edit, setEdit] = useState<Partial<DnsServer> | null>(null);
  if (edit) return <Editor s={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); onChanged(); }} />;
  return (
    <Modal wide title="Local DNS" onClose={onClose} footer={<><span className="grow" /><button className="btn primary" onClick={() => setEdit({ kind: 'adguard' })}><Plus />Add DNS server</button></>}>
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>With AdGuard Home or Pi-hole connected, Trinity adds a local DNS record (name → IP of your proxy) for each new domain, so devices at home reach it directly. Several servers get the same records.</p>
      {!data?.length ? <div className="note-box">No DNS server yet.</div> : (
        <table className="table"><tbody>{data.map((s) => {
          const st = status?.servers.find((x) => x.id === s.id);
          return (
            <tr key={s.id}>
              <td><span className="row"><Dot state={!st ? 'unknown' : st.ok ? 'running' : 'error'} /><span><b style={{ fontWeight: 500 }}>{s.name}</b><div className="dim mono" style={{ fontSize: 11 }}>{KIND[s.kind]} · {s.url}</div></span></span></td>
              <td className="dim" style={{ fontSize: 12 }}>{st ? (st.ok ? `${st.count} records` : <span style={{ color: 'var(--danger)' }}>{st.error}</span>) : 'checking…'}</td>
              <td className="actions">
                <button className="btn sm ghost icon" onClick={() => setEdit(s)}><Pencil /></button>
                <button className="btn sm ghost icon" onClick={async () => { if (await dialog.confirm(`Remove ${s.name}?`, 'Its records stay; Trinity just stops adding new ones there.', { confirm: 'Remove', danger: true })) { await api.del(`/api/dns/servers/${s.id}`); reload(); onChanged(); } }}><Trash2 /></button>
              </td>
            </tr>
          );
        })}</tbody></table>
      )}
      {!!status?.records.length && <>
        <div className="row" style={{ gap: 10, marginTop: 6 }}><span className="label grow" style={{ fontSize: 10.5 }}>Records</span>
          <input className="input" style={{ width: 200 }} placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div style={{ maxHeight: 320, overflow: 'auto' }}><table className="table"><tbody>{records.map((r) => (
          <tr key={`${r.domain} ${r.answer}`}>
            <td className="mono" style={{ fontSize: 12.5 }}>{r.domain}</td>
            <td className="mono dim" style={{ fontSize: 12.5 }}>{r.answer}</td>
            <td className="dim hide-sm" style={{ fontSize: 11.5 }}>{status.records.filter((x) => x.domain === r.domain && x.answer === r.answer).map((x) => x.server).join(', ')}</td>
            <td className="actions">
              <button className="btn sm ghost icon" title="Change" onClick={() => editRecord(r)}><Pencil /></button>
              <AsyncButton className="btn sm ghost icon" title="Delete" onClick={async () => {
                if (!(await dialog.confirm(`Delete ${r.domain}?`, `The record ${r.domain} → ${r.answer} is removed from every DNS server.`, { confirm: 'Delete', danger: true }))) return;
                try { report(await api.post('/api/dns/records/delete', { domain: r.domain, answer: r.answer }), 'Record deleted'); } catch (e) { toast.error(e); }
              }}><Trash2 /></AsyncButton>
            </td>
          </tr>
        ))}</tbody></table></div>
      </>}
    </Modal>
  );
}

function Editor({ s, onClose, onSaved }: { s: Partial<DnsServer>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: found } = useApi<{ kind: 'adguard' | 'pihole'; name: string; port: number | null; hostNetwork: boolean }[]>('/api/dns/detect');
  const [f, setF] = useState<DnsServer>({ id: s.id ?? '', kind: s.kind ?? 'adguard', name: s.name ?? '', url: s.url ?? 'http://', username: s.username ?? '', password: s.password ?? '', totpSecret: s.totpSecret ?? '' });
  const payload = () => ({ ...f, id: f.id || undefined, username: f.kind === 'adguard' ? f.username : undefined, totpSecret: f.kind === 'pihole' ? f.totpSecret || undefined : undefined });
  const host = location.hostname;
  return (
    <Modal title={s.id ? `Edit ${s.name}` : 'Add a DNS server'} onClose={onClose} footer={<>
      <AsyncButton className="btn" onClick={async () => { try { const r = await api.post<{ records: number }>('/api/dns/servers/test', payload()); toast.ok(`Connected, ${r.records} local records`); } catch (e) { toast.error(e); } }}>Test</AsyncButton>
      <span className="grow" />
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!f.name || (f.url ?? '').length < 10} onClick={async () => { try { await api.put('/api/dns/servers', payload()); onSaved(); } catch (e) { toast.error(e); } }}>Save</AsyncButton>
    </>}>
      {!s.id && !!found?.length && (
        <div className="row wrap" style={{ gap: 6 }}>
          <span className="dim" style={{ fontSize: 12 }}><Wand2 width={12} style={{ verticalAlign: -2 }} /> Found here:</span>
          {found.map((x) => <button key={x.name} className="pill" style={{ cursor: 'pointer' }} onClick={() => setF({ ...f, kind: x.kind, name: f.name || (x.kind === 'adguard' ? 'AdGuard Home' : 'Pi-hole'), url: x.port ? `http://${host}:${x.port}` : x.hostNetwork ? `http://${host}${x.kind === 'adguard' ? ':3000' : ''}` : f.url })}><Server width={11} />{x.name}{x.port ? ` :${x.port}` : x.hostNetwork ? ' (host network)' : ''}</button>)}
        </div>
      )}
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        {(['adguard', 'pihole'] as const).map((k) => <button key={k} className={f.kind === k ? 'active' : ''} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}
      </div>
      <div className="grid cols-2">
        <label className="field"><span>Name</span><input className="input" placeholder={KIND[f.kind]} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Web address</span><input className="input mono" placeholder={f.kind === 'adguard' ? 'http://192.168.1.2:3000' : 'http://192.168.1.2:8053'} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></label>
        {f.kind === 'adguard' && <label className="field"><span>Username</span><input className="input" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" /></label>}
        <label className="field"><span>{f.kind === 'pihole' ? 'Password or app password' : 'Password'}</span><input className="input" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" /></label>
      </div>
      {f.kind === 'pihole' && <>
        <small className="dim">Pi-hole 6 or newer. With 2FA on, create an app password (Settings → Web interface / API → Configure app password): it needs no 2FA code. Or enter the 2FA secret below.</small>
        <label className="field"><span>2FA secret (optional)</span><input className="input mono" value={f.totpSecret} onChange={(e) => setF({ ...f, totpSecret: e.target.value })} autoComplete="off" /></label>
      </>}
      {f.kind === 'adguard' && <small className="dim">The address of the AdGuard Home web interface and its admin login.</small>}
    </Modal>
  );
}

import { useState } from 'react';
import { Copy, Play } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { Modal, useToast } from '../../ui/Feedback.tsx';
import { AsyncButton, Switch } from '../../ui/Bits.tsx';

export type MonitorType = 'http' | 'tcp' | 'ping' | 'dns' | 'cert' | 'docker' | 'server' | 'push';
export interface Monitor {
  id: number; name: string; type: MonitorType; target: string; config: Record<string, unknown>; interval: number; retries: number;
  enabled: boolean; group: string | null; pushToken: string | null; status: number | null; lastCheck: number | null; ping: number | null;
  message: string | null; uptime24: number | null; recent: { status: number; ping: number | null }[]; maintenance?: boolean;
}

export const TYPES: { id: MonitorType; label: string; hint: string }[] = [
  { id: 'http', label: 'HTTP(S)', hint: 'Status code, optional keyword' },
  { id: 'tcp', label: 'TCP port', hint: 'Is the port open' },
  { id: 'ping', label: 'Ping', hint: 'ICMP echo' },
  { id: 'dns', label: 'DNS', hint: 'Record resolves (to a value)' },
  { id: 'cert', label: 'Certificate', hint: 'TLS expiry' },
  { id: 'docker', label: 'Container', hint: 'Running and healthy' },
  { id: 'server', label: 'Server', hint: 'A Trinity server: up, Docker, disk' },
  { id: 'push', label: 'Push / heartbeat', hint: 'A script calls a URL' },
];

/** status: 1 up, 0 down, 2 retrying, 3 warning, -1 paused, null never checked */
export const statusDot = (s: number | null) => (s === 1 ? 'running' : s === 0 ? 'error' : s === 2 ? 'starting' : s === 3 ? 'partial' : s === -1 ? 'stopped' : 'inactive');
export const statusText = (s: number | null) => (s === 1 ? 'Up' : s === 0 ? 'Down' : s === 2 ? 'Retrying' : s === 3 ? 'Warning' : s === -1 ? 'Paused' : 'Pending');
export const pctText = (v: number | null | undefined) => (v == null ? '-' : `${(v * 100).toFixed(v >= 0.9995 ? 0 : 2)}%`);

const PLACEHOLDER: Record<MonitorType, string> = {
  http: 'https://jellyfin.home', tcp: '192.168.1.10:22', ping: '192.168.1.1', dns: 'example.com', cert: 'example.com:443', docker: 'container name', server: 'local', push: '',
};

export function MonitorEditor({ monitor, onClose, onSaved }: { monitor?: Partial<Monitor>; onClose: () => void; onSaved: (m: Monitor) => void }) {
  const toast = useToast();
  const [m, setM] = useState<Partial<Monitor>>(() => ({ type: 'http', interval: 60, retries: 1, enabled: true, config: {}, ...monitor }));
  const [test, setTest] = useState<{ status: number; ping?: number; message?: string } | null>(null);
  const { data: all } = useApi<Monitor[]>('/api/monitors');
  const { data: hosts } = useApi<{ hosts: { id: number; name: string }[] }>(m.type === 'server' ? '/api/hosts' : null);
  const groups = [...new Set((all ?? []).map((x) => x.group).filter(Boolean))] as string[];
  const cfg = (m.config ?? {}) as Record<string, string | number | boolean | undefined>;
  const set = (p: Partial<Monitor>) => { setM((x) => ({ ...x, ...p })); setTest(null); };
  const setCfg = (p: Record<string, unknown>) => set({ config: { ...cfg, ...p } });
  const payload = { name: m.name || m.target || 'Monitor', type: m.type, target: m.target ?? '', config: cfg, interval: Number(m.interval) || 60, retries: Number(m.retries) || 0, group: m.group || null, enabled: m.enabled !== false };
  const pushUrl = m.pushToken ? `${location.origin}/api/push/${m.pushToken}?status=up&msg=OK&ping=` : null;

  return (
    <Modal wide title={m.id ? `Edit ${m.name}` : 'New monitor'} onClose={onClose}
      footer={<>
        {m.type !== 'push' && <AsyncButton className="btn" disabled={!m.target} onClick={async () => { try { setTest(await api.post('/api/monitors/test', payload)); } catch (e) { toast.error(e); } }}><Play />Test</AsyncButton>}
        {test && <span className="row" style={{ gap: 8, fontSize: 12.5 }}><span className={`dot ${statusDot(test.status)}`} />{statusText(test.status)}{test.ping != null && ` · ${test.ping} ms`}{test.message && <span className="dim ellipsis" style={{ maxWidth: 260 }}> · {test.message}</span>}</span>}
        <span className="grow" />
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <AsyncButton className="btn primary" disabled={m.type !== 'push' && !m.target} onClick={async () => {
          try { onSaved(m.id ? await api.put<Monitor>(`/api/monitors/${m.id}`, payload) : await api.post<Monitor>('/api/monitors', payload)); } catch (e) { toast.error(e); }
        }}>Save</AsyncButton>
      </>}>
      <div className="type-grid">
        {TYPES.map((t) => <button key={t.id} className={m.type === t.id ? 'active' : ''} onClick={() => set({ type: t.id })}><b style={{ fontWeight: 500 }}>{t.label}</b><small>{t.hint}</small></button>)}
      </div>
      <div className="grid cols-2">
        <label className="field"><span>Name</span><input className="input" placeholder="e.g. Jellyfin" value={m.name ?? ''} onChange={(e) => set({ name: e.target.value })} /></label>
        {m.type === 'server' && <label className="field"><span>Server</span>
          <select className="input" value={m.target ?? ''} onChange={(e) => set({ target: e.target.value })}>
            <option value="">Choose…</option><option value="local">This server</option>
            {hosts?.hosts.map((h) => <option key={h.id} value={String(h.id)}>{h.name}</option>)}
          </select></label>}
        {m.type !== 'push' && m.type !== 'server' && <label className="field"><span>{m.type === 'docker' ? 'Container' : m.type === 'http' ? 'URL' : 'Host'}</span><input className="input mono" placeholder={PLACEHOLDER[m.type!]} value={m.target ?? ''} onChange={(e) => set({ target: e.target.value })} /></label>}
      </div>
      {m.type === 'http' && (
        <div className="grid cols-2">
          <label className="field"><span>Accepted status codes</span><input className="input mono" placeholder="200-399" value={String(cfg.expect ?? '')} onChange={(e) => setCfg({ expect: e.target.value })} /></label>
          <label className="field"><span>Keyword <span className="dim">(optional)</span></span><input className="input" value={String(cfg.keyword ?? '')} onChange={(e) => setCfg({ keyword: e.target.value })} /></label>
          <Switch on={!!cfg.invert} onChange={(v) => setCfg({ invert: v })} label="Down when the keyword IS found" />
          <Switch on={!!cfg.verifyTls} onChange={(v) => setCfg({ verifyTls: v })} label="Require a valid certificate" />
          <label className="field" style={{ gridColumn: '1 / -1' }}><span>Headers <span className="dim">(optional, one per line)</span></span><textarea className="input mono" rows={2} placeholder="Authorization: Bearer …" value={String(cfg.headers ?? '')} onChange={(e) => setCfg({ headers: e.target.value })} /></label>
        </div>
      )}
      {m.type === 'dns' && (
        <div className="grid cols-3">
          <label className="field"><span>Record</span><select className="input" value={String(cfg.dnsType ?? 'A')} onChange={(e) => setCfg({ dnsType: e.target.value })}>{['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="field"><span>DNS server <span className="dim">(optional)</span></span><input className="input mono" placeholder="1.1.1.1" value={String(cfg.dnsServer ?? '')} onChange={(e) => setCfg({ dnsServer: e.target.value })} /></label>
          <label className="field"><span>Expected value <span className="dim">(optional)</span></span><input className="input mono" value={String(cfg.dnsExpect ?? '')} onChange={(e) => setCfg({ dnsExpect: e.target.value })} /></label>
        </div>
      )}
      {m.type === 'cert' && <label className="field" style={{ maxWidth: 240 }}><span>Warn when fewer days left than</span><input className="input" type="number" min={1} value={Number(cfg.certDays ?? 14)} onChange={(e) => setCfg({ certDays: Number(e.target.value) })} /></label>}
      {m.type === 'push' && (
        <div className="note-box">
          {pushUrl ? <>Call this URL from your script or cron job at least every {m.interval} s:
            <div className="row" style={{ marginTop: 8 }}><code className="mono grow" style={{ wordBreak: 'break-all', fontSize: 12 }}>{pushUrl}</code><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(pushUrl); toast.ok('Copied'); }}><Copy />Copy</button></div>
            <div className="dim" style={{ marginTop: 6, fontSize: 12 }}>e.g. <span className="mono">curl -fsS "{pushUrl}"</span>. Add <span className="mono">status=down</span> to report a failure.</div></>
            : 'Save the monitor to get its push URL. It goes down when no heartbeat arrives within the interval.'}
        </div>
      )}
      <div className="grid cols-3">
        <label className="field"><span>Check every (seconds)</span><input className="input" type="number" min={20} value={m.interval ?? 60} onChange={(e) => set({ interval: Number(e.target.value) })} /></label>
        <label className="field"><span>Retries before “down”</span><input className="input" type="number" min={0} max={10} value={m.retries ?? 1} onChange={(e) => set({ retries: Number(e.target.value) })} /></label>
        <label className="field"><span>Group <span className="dim">(optional)</span></span>
          <input className="input" list="monitor-groups" value={m.group ?? ''} onChange={(e) => set({ group: e.target.value })} />
          <datalist id="monitor-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        </label>
      </div>
    </Modal>
  );
}

import { useState } from 'react';
import { api } from '../../api.ts';
import { useToast } from '../../ui/Feedback.tsx';
import { useAuth } from '../../auth.tsx';
import ConfigIO from './ConfigIO.tsx';
import { useApi } from '../../hooks.ts';
import { AsyncButton, Skeleton, Switch } from '../../ui/Bits.tsx';
import { bytes, dateTime } from '../../format.ts';

interface DockerInfo { version: string; apiVersion: string; os: string; kernel: string; arch: string; cpus: number; memory: number; name: string; containers: { total: number; running: number; stopped: number }; images: number; storageDriver: string }
interface AuditRow { id: number; ts: number; username: string | null; action: string; target: string | null; detail: string | null; ip: string | null }

export default function System() {
  const { can } = useAuth();
  const { data: info, error } = useApi<DockerInfo>('/api/docker/info');
  const { data: version } = useApi<{ version: string; latest: { version: string; url: string } | null }>('/api/release');
  const { data: conf, reload } = useApi<{ versionCheck: boolean; auditDays: number }>(can('admin') ? '/api/settings' : null);
  const { data: newest } = useApi<AuditRow[]>(can('admin') ? '/api/audit?limit=150' : null);
  const [older, setOlder] = useState<AuditRow[]>([]);
  const [end, setEnd] = useState(false);
  const toast = useToast();
  const audit = newest && [...newest, ...older.filter((o) => o.id < newest[newest.length - 1].id)];
  const save = async (b: object) => { try { await api.patch('/api/settings', b); reload(); } catch (e) { toast.error(e); } };
  return (
    <div className="col" style={{ gap: 18 }}>
      {can('admin') && <ConfigIO />}
      <div className="grid cols-2">
        <div className="card card-body">
          <div className="label" style={{ marginBottom: 14 }}>Trinity</div>
          <dl className="kv"><dt>Version</dt><dd className="mono">{version?.version ?? '…'}{version?.latest && <> · <a href={version.latest.url} target="_blank" rel="noreferrer">{version.latest.version} is out</a></>}</dd><dt>Modules</dt><dd>Docker manager · Dashboard · Monitor</dd></dl>
          {conf && <div style={{ marginTop: 14 }}><Switch on={conf.versionCheck} onChange={(v) => save({ versionCheck: v })} label="Look for new versions on GitHub once a day" /></div>}
        </div>
        <div className="card card-body">
          <div className="label" style={{ marginBottom: 14 }}>Docker engine</div>
          {error ? <div className="error-box">Docker is not reachable: {error.message}</div> : !info ? <Skeleton lines={5} /> : (
            <dl className="kv">
              <dt>Host</dt><dd>{info.name}</dd>
              <dt>Engine</dt><dd className="mono">{info.version} (API {info.apiVersion})</dd>
              <dt>OS</dt><dd>{info.os} · {info.arch}</dd>
              <dt>Resources</dt><dd>{info.cpus} CPUs · {bytes(info.memory)}</dd>
              <dt>Containers</dt><dd>{info.containers.running} running / {info.containers.total}</dd>
              <dt>Images</dt><dd>{info.images} · {info.storageDriver}</dd>
            </dl>
          )}
        </div>
      </div>
      {can('admin') && (
        <div className="card">
          <div className="card-head"><h3 className="grow">Audit log</h3>
            {conf && <label className="row dim" style={{ gap: 8, fontSize: 12.5 }}>Keep for<select className="input" style={{ width: 130, height: 30 }} value={conf.auditDays} onChange={(e) => save({ auditDays: Number(e.target.value) })}>
              {[[90, '3 months'], [180, '6 months'], [365, '1 year'], [1095, '3 years'], [0, 'for ever']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>}</div>
          {!audit ? <div className="card-body"><Skeleton lines={6} /></div> : (
            <div style={{ overflowX: 'auto', maxHeight: 520 }}>
              <table className="table">
                <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Target</th><th className="hide-sm">IP</th></tr></thead>
                <tbody>{audit.map((a) => (
                  <tr key={a.id}>
                    <td className="dim" style={{ whiteSpace: 'nowrap' }}>{dateTime(a.ts)}</td>
                    <td>{a.username ?? '-'}</td>
                    <td className="mono" style={{ color: a.action.includes('failed') ? 'var(--danger)' : undefined }}>{a.action}</td>
                    <td className="dim" title={a.detail ?? undefined}>{a.target ?? ''}</td>
                    <td className="dim mono hide-sm">{a.ip}</td>
                  </tr>
                ))}</tbody>
              </table>
              {!end && audit.length >= 150 && <div className="card-body"><AsyncButton className="btn sm" onClick={async () => {
                const more = await api.get<AuditRow[]>(`/api/audit?limit=150&before=${audit[audit.length - 1].id}`);
                setOlder([...older, ...more]);
                setEnd(more.length < 150);
              }}>Show older</AsyncButton></div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

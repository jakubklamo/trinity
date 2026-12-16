import { useState } from 'react';
import { Gauge, Pencil } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { AsyncButton, Switch } from '../../ui/Bits.tsx';
import { bytes } from '../../format.ts';
import { limitError } from './limits.ts';

interface Limits { host?: { cpus: number | null; memory: number | null }; support: { memory: boolean; cpu: boolean; swap: boolean; cgroup: string; os: string }; project?: string; service?: string; editable: boolean; self: boolean; running: { memory: number | null; cpus: number | null }; inCompose: { memory: string | null; cpus: number | null } | null }

/** Memory and CPU limits of a container, kept in its compose file. */
export default function LimitsCard({ id, title, help = true }: { id: string; title?: string; help?: boolean }) {
  const { data, reload } = useApi<Limits>(`/api/containers/${id}/limits`);
  const { can } = useAuth();
  const [edit, setEdit] = useState(false);
  if (!data) return null;
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="card-head"><Gauge width={16} /><h3 className="grow">{title ? <>Limits <span className="mono dim" style={{ fontWeight: 400 }}>{title}</span></> : 'Limits'}</h3>
        {can('operator') && data.editable && <button className="btn sm" onClick={() => setEdit(true)}><Pencil />Change</button>}</div>
      <div className="card-body row wrap" style={{ gap: 28, fontSize: 13 }}>
        <span><span className="dim">Memory </span><b className="mono">{data.running.memory ? bytes(data.running.memory) : 'no limit'}</b></span>
        <span><span className="dim">CPU </span><b className="mono">{data.running.cpus ? `${data.running.cpus} cores` : 'no limit'}</b></span>
        {!data.editable && <span className="dim">{data.project ? 'The compose file is not reachable, so limits cannot be changed here.' : 'Not part of a compose stack.'}</span>}
        {data.editable && !data.running.memory && <span className="dim">A memory limit keeps one runaway container from taking the whole server down. Trinity warns at 90% of a limit.</span>}
      </div>
      {help && (!data.support.memory || !data.support.cpu) && <CgroupHelp s={data.support} />}
      {edit && <Editor id={id} l={data} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    </div>
  );
}

function Editor({ id, l, onClose, onSaved }: { id: string; l: Limits; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const task = useTask();
  const [mem, setMem] = useState(l.inCompose?.memory ?? '');
  const [cpus, setCpus] = useState(l.inCompose?.cpus ? String(l.inCompose.cpus) : '');
  const [apply, setApply] = useState(true);
  const err = limitError(mem, cpus, l.host);
  return (
    <Modal title={`Limits for ${l.service}`} onClose={onClose} footer={<>
      <span className="grow" /><button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!!err} onClick={async () => {
        try {
          const body = { memory: mem.trim() || null, cpus: cpus ? Number(cpus) : null, apply };
          if (apply && !l.self) await task('POST', `/api/containers/${id}/limits`, body);
          else { await api.post(`/api/containers/${id}/limits`, body); toast.ok(l.self ? 'Saved. Trinity applies it on its next restart or update.' : 'Saved to the compose file'); }
          onSaved();
        } catch (e) { toast.error(e); }
      }}>Save</AsyncButton>
    </>}>
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Written into the stack's compose file ({l.project}), so they stay after updates. A snapshot is taken first. Leave a field empty for no limit.</p>
      <div className="grid cols-2">
        <label className="field"><span>Memory</span><input className="input mono" placeholder="e.g. 512m or 2g" value={mem} onChange={(e) => setMem(e.target.value)} /><small>{err?.mem ? <span style={{ color: 'var(--danger)' }}>{err.mem}</span> : <>Now using about {l.running.memory ? bytes(l.running.memory) : 'no limit'}; leave headroom.</>}</small></label>
        <label className="field"><span>CPU cores</span><input className="input mono" type="number" min={0.05} max={l.host?.cpus ?? undefined} step={0.25} placeholder="e.g. 1.5" value={cpus} onChange={(e) => setCpus(e.target.value.replace(',', '.'))} />
          {err?.cpu ? <small style={{ color: 'var(--danger)' }}>{err.cpu}</small> : l.host?.cpus ? <small>This server has {l.host.cpus} cores{l.host.memory ? ` and ${bytes(l.host.memory)} of memory` : ''}.</small> : null}</label>
      </div>
      <Switch on={apply} onChange={setApply} label="Recreate the service now to apply them" />
    </Modal>
  );
}

/** Shown when the kernel does not offer memory / CPU limits to Docker, with the usual way to turn them on. */
export function CgroupHelp({ s }: { s: Limits['support'] }) {
  const pi = /raspbian|raspberry/i.test(s.os) || /debian/i.test(s.os);
  return (
    <div className="card-body" style={{ borderTop: '1px solid var(--line)' }}>
      <div className="note-box col" style={{ gap: 8, fontSize: 12.5, borderColor: 'var(--warn)' }}>
        <b style={{ fontWeight: 500 }}>Docker on this machine cannot enforce {!s.memory && !s.cpu ? 'memory or CPU' : !s.memory ? 'memory' : 'CPU'} limits.</b>
        <span>The kernel has the {!s.memory ? 'memory' : 'CPU'} cgroup controller turned off, so limits would be ignored. To turn it on:</span>
        <span><b style={{ fontWeight: 500 }}>Raspberry Pi{pi ? ' (likely yours)' : ''}:</b> add <code className="mono">cgroup_enable=memory cgroup_memory=1</code> to the end of the single line in <code className="mono">/boot/firmware/cmdline.txt</code> (older systems: <code className="mono">/boot/cmdline.txt</code>), then reboot.</span>
        <span><b style={{ fontWeight: 500 }}>Debian / Ubuntu with GRUB:</b> add <code className="mono">cgroup_enable=memory swapaccount=1</code> to <code className="mono">GRUB_CMDLINE_LINUX</code> in <code className="mono">/etc/default/grub</code>, run <code className="mono">sudo update-grub</code>, then reboot.</span>
        <span className="dim">After the reboot, <code className="mono">docker info</code> should no longer warn about missing limit support{s.cgroup ? ` (cgroup v${s.cgroup} now)` : ''}.</span>
      </div>
    </div>
  );
}


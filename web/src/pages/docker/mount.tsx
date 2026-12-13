import { AlertTriangle } from 'lucide-react';
import { useApi } from '../../hooks.ts';

export interface StacksMount { ok: boolean; source: string | null; destination: string; reason?: 'mismatch' | 'not-mounted' }

/** Stacks folder mounted under another path on the host (informational, nothing is blocked). */
export function useStacksMount() {
  return useApi<{ stacksMount?: StacksMount }>('/api/system').data?.stacksMount;
}

export function mountWarning(m: StacksMount) {
  return m.reason === 'mismatch'
    ? `The stacks folder is mounted under a different path on the host (host ${m.source} -> container ${m.destination}). Relative bind mounts such as ./config are resolved against the wrong host path, so containers may start with empty or old data.`
    : `The stacks folder ${m.destination} is not mounted from the host. Relative bind mounts such as ./config are resolved against the wrong host path, so containers may start with empty or old data.`;
}

export function MountBanner() {
  const m = useStacksMount();
  if (!m || m.ok) return null;
  const host = m.source ?? '/path/on/host';
  return (
    <div className="error-box row" style={{ marginBottom: 16, alignItems: 'flex-start', gap: 12 }}>
      <AlertTriangle width={18} style={{ flex: 'none', marginTop: 2 }} />
      <div>
        <b>{m.reason === 'mismatch' ? 'Stacks folder mount mismatch' : 'Stacks folder is not mounted'}</b>
        <div style={{ marginTop: 4 }}>{mountWarning(m)}</div>
        <div className="mono" style={{ marginTop: 8, fontSize: 12 }}>Fix: volumes: - {host}:{host} and TRINITY_STACKS_DIR={host}</div>
      </div>
    </div>
  );
}

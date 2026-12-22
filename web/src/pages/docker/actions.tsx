import { Play, Square, RotateCw, DownloadCloud, Download, PowerOff, RefreshCcwDot } from 'lucide-react';
import { revalidate } from '../../api.ts';
import { useTask } from '../../ui/Tasks.tsx';
import { useDialog } from '../../ui/Feedback.tsx';
import type { Port, Stack } from '../../types.ts';
import { useStacksMount, mountWarning } from './mount.tsx';

export const STACK_ACTIONS = {
  start: { label: 'Start', icon: Play, verb: 'Starting' },
  stop: { label: 'Stop', icon: Square, verb: 'Stopping' },
  restart: { label: 'Restart', icon: RotateCw, verb: 'Restarting' },
  update: { label: 'Update & start', icon: DownloadCloud, verb: 'Updating' },
  pull: { label: 'Update only (pull)', icon: Download, verb: 'Pulling' },
  down: { label: 'Down (remove containers)', icon: PowerOff, verb: 'Taking down' },
  recreate: { label: 'Recreate (down + up)', icon: RefreshCcwDot, verb: 'Recreating' },
} as const;
export type StackAction = keyof typeof STACK_ACTIONS;

/** Actions Trinity refuses on its own container. */
export const SELF_BLOCKED: StackAction[] = ['stop', 'down'];
export const allowed = (s: Pick<Stack, 'self' | 'containers'> | undefined, a: StackAction, service?: string) => {
  if (!s?.self || !SELF_BLOCKED.includes(a)) return true;
  const selfSvc = s.containers.find((c) => c.self)?.service;
  return !!service && service !== selfSvc;
};

export function useStackAction() {
  const task = useTask();
  const dialog = useDialog();
  const mount = useStacksMount();
  return async (stack: string, action: StackAction, service?: string) => {
    if (action === 'recreate' && !(await dialog.confirm(`Recreate ${service ? `${stack}/${service}` : stack}?`, service
      ? 'The container is removed and created again from the compose file. Volumes and files stay.'
      : 'Runs docker compose down and up -d: fresh containers and networks. Volumes and files stay. Useful when a stack is stuck or restart-looping.', { confirm: 'Recreate' }))) return false;
    if (mount && !mount.ok && (action === 'start' || action === 'update' || action === 'recreate')
      && !(await dialog.confirm(`${STACK_ACTIONS[action].label} ${stack} anyway?`, mountWarning(mount), { confirm: 'Continue anyway', danger: true }))) return false;
    if (action === 'down' && !(await dialog.confirm(`Take ${stack} down?`, 'Containers and networks of this stack are removed. Volumes and files stay. Start brings it back.', { confirm: 'Take down', danger: true }))) return false;
    const ok = await task('POST', `/api/stacks/${encodeURIComponent(stack)}/actions/${action}`, service ? { service } : {});
    revalidate(`/api/stacks/${encodeURIComponent(stack)}`).catch(() => {});
    return ok;
  };
}

export const statusLabel: Record<Stack['status'], string> = { running: 'Running', partial: 'Partially running', stopped: 'Stopped', inactive: 'Not deployed' };

export function PortLinks({ ports }: { ports: Port[] }) {
  const pub = ports.filter((p) => p.public && p.type === 'tcp');
  const uniq = [...new Map(pub.map((p) => [p.public, p])).values()];
  if (!uniq.length) return <span className="dim">-</span>;
  return (
    <span className="row wrap" style={{ gap: 8 }}>
      {uniq.map((p) => (
        <a key={p.public} className="port" href={`${[443, 8443, 9443].includes(p.private) ? 'https' : 'http'}://${location.hostname}:${p.public}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
          :{p.public}{p.public !== p.private ? `→${p.private}` : ''}
        </a>
      ))}
    </span>
  );
}

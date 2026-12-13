// Turns docker events into notifications: unexpected exits and failing health checks.
import { bus } from './client.ts';
import { notify } from '../notify/notify.ts';

interface DockerEvent { type: string; action?: string; id?: string; name?: string; project?: string; exitCode?: string; helper?: boolean }

const intent = new Map<string, number>(); // container id -> when someone asked it to stop
const lastAlert = new Map<string, number>();
const COOLDOWN = 15 * 60_000;

function alert(key: string, title: string, body: string, link: string) {
  const now = Date.now();
  if (now - (lastAlert.get(key) ?? 0) < COOLDOWN) return;
  lastAlert.set(key, now);
  notify('containers', { title, body, link });
}

export function watchContainers() {
  bus.on('event', (e: DockerEvent) => {
    if (e.type !== 'container' || !e.id || e.helper) return;
    const link = e.project ? `/docker/stacks/${e.project}` : `/docker/containers/${e.id}`;
    if (e.action === 'kill' || e.action === 'stop' || e.action === 'destroy') { intent.set(e.id, Date.now()); return; }
    if (e.action === 'die') {
      const wanted = Date.now() - (intent.get(e.id) ?? 0) < 60_000;
      const code = Number(e.exitCode ?? 0);
      if (!wanted && code !== 0) alert(`die:${e.name}`, `${e.name} crashed`, `Exited with code ${code}${e.project ? ` (stack ${e.project})` : ''}.`, link);
      return;
    }
    if (e.action === 'oom') { alert(`oom:${e.name}`, `${e.name} ran out of memory`, `The kernel killed a process in it (OOM)${e.project ? `, stack ${e.project}` : ''}. Give it more memory or set a limit that fits.`, link); return; }
    if (e.action === 'health_status: unhealthy') alert(`health:${e.name}`, `${e.name} is unhealthy`, `Its health check is failing${e.project ? ` (stack ${e.project})` : ''}.`, link);
  });
  setInterval(() => { const old = Date.now() - 3_600_000; for (const [k, t] of intent) if (t < old) intent.delete(k); }, 600_000).unref();
}

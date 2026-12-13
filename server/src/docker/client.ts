import Docker from 'dockerode';
import { EventEmitter } from 'node:events';
import { log } from '../log.ts';

export const docker = new Docker(); // honours DOCKER_HOST, defaults to /var/run/docker.sock

/** App-wide event bus: docker events + our own "something changed" notices, fanned out over SSE. */
export const bus = new EventEmitter();
bus.setMaxListeners(500);

/** The last few hundred docker events, for the events view. */
export interface DockerEventLog { ts: number; type: string; action: string; name?: string; project?: string }
const recent: DockerEventLog[] = [];
const remember = (e: DockerEventLog) => { recent.push(e); if (recent.length > 500) recent.splice(0, recent.length - 500); };
export const recentEvents = () => [...recent].reverse();

let watching = false;
export async function watchDockerEvents() {
  if (watching) return;
  watching = true;
  const connect = async () => {
    try {
      const stream = (await docker.getEvents({ filters: { type: ['container', 'image', 'network', 'volume'] } })) as NodeJS.ReadableStream;
      let buf = '';
      stream.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          try {
            const e = JSON.parse(line);
            const a = e.Actor?.Attributes ?? {};
            if (/^(exec_|top|attach|resize|copy|archive|export)/.test(e.Action ?? e.status ?? '')) continue;
            remember({ ts: Math.round((e.timeNano ?? e.time * 1e9) / 1e6), type: e.Type, action: e.Action ?? e.status, name: a.name ?? a.image ?? e.Actor?.ID?.slice(0, 12), project: a['com.docker.compose.project'] });
            bus.emit('event', { type: e.Type ?? 'container', action: e.Action ?? e.status, id: e.Actor?.ID ?? e.id, name: a.name, project: a['com.docker.compose.project'], exitCode: a.exitCode, helper: a['trinity.helper'] === 'true' });
          } catch { /* partial line */ }
        }
      });
      stream.on('end', () => setTimeout(connect, 3000));
      stream.on('error', () => setTimeout(connect, 3000));
    } catch (e) {
      log.warn('Docker events unavailable:', (e as Error).message);
      setTimeout(connect, 10_000);
    }
  };
  connect();
}

export async function dockerAvailable() {
  try { await docker.ping(); return true; } catch { return false; }
}

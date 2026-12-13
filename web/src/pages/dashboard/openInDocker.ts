import type { Tile } from '../../types.ts';
import { currentHost, setHost } from '../../host.ts';

interface Ct { id: string; name: string; service?: string; project?: string; ports: { public?: number }[] }
interface Stacks { stacks: { name: string; containers: Ct[] }[]; standalone: Ct[] }

/**
 * Where a dashboard tile lives in Docker: its stack, or its container. App tiles are matched by the saved
 * container name, the published port in their URL, or their title.
 */
export async function dockerPathFor(t: Tile): Promise<string | null> {
  if (t.type === 'stack' && t.stack) return `/docker/stacks/${encodeURIComponent(t.stack)}`;
  if (!['app', 'container'].includes(t.type)) return null;
  // tiles point at this server's Docker, whatever server the sidebar has picked
  const r = await fetch('/api/stacks').catch(() => null);
  if (!r?.ok) return null;
  const data = (await r.json()) as Stacks;
  const all = [...data.stacks.flatMap((s) => s.containers), ...data.standalone];
  const want = (t.container ?? '').toLowerCase();
  let port = 0, host = '';
  try { const u = new URL(t.url ?? ''); host = u.hostname.toLowerCase(); port = Number(u.port) || 0; } catch { /* no url */ }
  const title = (t.title ?? '').toLowerCase().replace(/\s+/g, '');
  const c = (want && all.find((x) => x.name.toLowerCase() === want))
    || (port && all.find((x) => x.ports.some((p) => p.public === port)))
    || (host && all.find((x) => x.name.toLowerCase() === host || x.service?.toLowerCase() === host))
    || (title && all.find((x) => x.name.toLowerCase().replace(/[-_]/g, '') === title.replace(/[-_]/g, '') || x.service?.toLowerCase() === title));
  if (!c) return null;
  if (currentHost() !== 'local') setHost('local');
  return c.project ? `/docker/stacks/${encodeURIComponent(c.project)}` : `/docker/containers/${c.id}`;
}

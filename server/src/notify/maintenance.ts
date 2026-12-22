// Maintenance: for a chosen time alerts stay in Trinity's own list, and a monitor that is down does not count as an outage.
import type { FastifyInstance } from 'fastify';
import { settings, audit } from '../db.ts';
import { bus } from '../docker/client.ts';
import { parse, z } from '../validate.ts';
import { requireAuth } from '../auth/sessions.ts';

export interface Maintenance { until: number; note: string; by: string; all: boolean; stacks: string[]; monitors: number[] }

export function maintenance() {
  const m = settings.get<Maintenance | null>('maintenance', null);
  return m && m.until > Date.now() ? m : null;
}

/** Whether an alert about this page (stack or monitor) should not be sent out now. */
export function quiet(event: string, link?: string) {
  const m = maintenance();
  if (!m || ['security', 'digest', 'test'].includes(event)) return false;
  return m.all || m.stacks.some((s) => link === `/docker/stacks/${s}` || link?.startsWith(`/docker/stacks/${s}/`)) || m.monitors.some((id) => link === `/monitor/${id}`);
}

export default async function maintenanceRoutes(app: FastifyInstance) {
  const operator = { preHandler: requireAuth({ role: 'operator' }) };
  app.get('/api/maintenance', { preHandler: requireAuth() }, async () => maintenance());
  app.put('/api/maintenance', operator, async (req) => {
    const b = parse(z.object({
      minutes: z.number().int().min(5).max(7 * 1440), note: z.string().max(200).default(''), all: z.boolean(),
      stacks: z.array(z.string().max(100)).max(500).default([]), monitors: z.array(z.number().int()).max(500).default([]),
    }).refine((x) => x.all || x.stacks.length + x.monitors.length > 0, 'Choose what is being worked on'), req.body);
    const m: Maintenance = { until: Date.now() + b.minutes * 60_000, note: b.note, by: req.user!.username, all: b.all, stacks: b.all ? [] : b.stacks, monitors: b.all ? [] : b.monitors };
    settings.set('maintenance', m);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'maintenance.start', target: b.all ? 'everything' : [...b.stacks, ...b.monitors.map((x) => `monitor ${x}`)].join(', ').slice(0, 300), detail: { minutes: b.minutes }, ip: req.ip });
    bus.emit('event', { type: 'maintenance' });
    return m;
  });
  app.delete('/api/maintenance', operator, async (req) => {
    settings.set('maintenance', null);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'maintenance.end', ip: req.ip });
    bus.emit('event', { type: 'maintenance' });
    return { ok: true };
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { isOwner } from '../auth/users.ts';
import { nextRuns, parseCron } from './cron.ts';
import { runSchedule, forgetSchedule, type ScheduleRow } from './runner.ts';

const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };

const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('update'), stacks: z.union([z.literal('all'), z.literal('with-updates'), z.array(z.string()).min(1)]), rollback: z.boolean().default(true) }),
  z.object({ type: z.literal('stack'), stack: z.string(), action: z.enum(['start', 'stop', 'restart', 'recreate', 'pull']) }),
  z.object({ type: z.literal('prune') }),
  z.object({ type: z.literal('scan') }),
  z.object({ type: z.literal('check-updates') }),
  z.object({ type: z.literal('backup'), stacks: z.union([z.literal('all'), z.array(z.string()).min(1)]), repo: z.number(), stop: z.boolean().default(true), keep: z.object({ daily: z.number(), weekly: z.number(), monthly: z.number() }) }),
  z.object({ type: z.literal('verify'), repo: z.number(), full: z.boolean().default(false) }),
  z.object({ type: z.literal('exec'), container: z.string().min(1).max(200), command: z.string().min(1).max(2000) }),
]);
const body = z.object({ name: z.string().min(1).max(80), cron: z.string().min(1).max(100), action, enabled: z.boolean().default(true), catchUp: z.boolean().optional() });

const toApi = (r: ScheduleRow) => {
  let next: number | null = null;
  try { next = r.enabled ? nextRuns(r.cron, 1)[0] : null; } catch { /* invalid */ }
  return { id: r.id, name: r.name, cron: r.cron, action: JSON.parse(r.action), enabled: !!r.enabled, catchUp: !!r.catch_up, lastRun: r.last_run, lastStatus: r.last_status, createdBy: r.created_by, next };
};
const load = (id: number) => (db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as ScheduleRow | undefined) ?? fail(404, 'Schedule not found');

function check(req: FastifyRequest, b: z.infer<typeof body>) {
  try { parseCron(b.cron); nextRuns(b.cron, 1); } catch (e) { fail(400, (e as Error).message); }
  // running commands inside containers is as powerful as a shell on them
  if (b.action.type === 'exec' && !isOwner(req.user!)) fail(403, 'Only the first admin (the owner) can schedule commands inside containers');
}

export default async function automationRoutes(app: FastifyInstance) {
  app.get('/api/schedules', operator, async () => (db.prepare('SELECT * FROM schedules ORDER BY name').all() as unknown as ScheduleRow[]).map(toApi));

  app.post('/api/schedules/preview', operator, async (req) => {
    const { cron } = parse(z.object({ cron: z.string().max(100) }), req.body);
    try { return { runs: nextRuns(cron, 5) }; } catch (e) { fail(400, (e as Error).message); }
  });

  app.post('/api/schedules', operator, async (req) => {
    const b = parse(body, req.body);
    check(req, b);
    const r = db.prepare('INSERT INTO schedules (name, cron, action, enabled, catch_up, created_by, created_at) VALUES (?,?,?,?,?,?,?)').run(b.name, b.cron, JSON.stringify(b.action), b.enabled ? 1 : 0, (b.catchUp ?? b.action.type === 'backup') ? 1 : 0, req.user!.username, Date.now());
    audit({ userId: req.user!.id, username: req.user!.username, action: 'schedule.create', target: b.name, detail: b.action, ip: req.ip });
    return toApi(load(Number(r.lastInsertRowid)));
  });

  app.put('/api/schedules/:id', operator, async (req) => {
    const old = load(Number((req.params as { id: string }).id));
    const b = parse(body, req.body);
    check(req, b);
    if (JSON.parse(old.action).type === 'exec' && req.user!.role !== 'admin') fail(403, 'Only admins can change command schedules');
    db.prepare('UPDATE schedules SET name = ?, cron = ?, action = ?, enabled = ?, catch_up = ? WHERE id = ?').run(b.name, b.cron, JSON.stringify(b.action), b.enabled ? 1 : 0, (b.catchUp ?? !!old.catch_up) ? 1 : 0, old.id);
    forgetSchedule(old.id);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'schedule.update', target: b.name, ip: req.ip });
    return toApi(load(old.id));
  });

  app.delete('/api/schedules/:id', operator, async (req) => {
    const old = load(Number((req.params as { id: string }).id));
    if (JSON.parse(old.action).type === 'exec' && req.user!.role !== 'admin') fail(403, 'Only admins can delete command schedules');
    db.prepare('DELETE FROM schedules WHERE id = ?').run(old.id);
    forgetSchedule(old.id);
    return { ok: true };
  });

  app.post('/api/schedules/:id/run', operator, async (req) => {
    const row = load(Number((req.params as { id: string }).id));
    audit({ userId: req.user!.id, username: req.user!.username, action: 'schedule.run', target: row.name, ip: req.ip });
    return { jobs: await runSchedule(row) };
  });
}

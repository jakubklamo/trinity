import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail, token } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { ROLE_RANK } from '../auth/users.ts';
import { runCheck, type MonitorRow, type Config } from './checks.ts';
import { maintenance, quiet } from '../notify/maintenance.ts';
import { reschedule, getMonitor, pushBeat } from './runner.ts';

const viewer = { preHandler: requireAuth() };
const operator = { preHandler: requireAuth({ role: 'operator' }) };

interface Beat { ts: number; status: number; ping: number | null; message: string | null }
const since = (ms: number) => Date.now() - ms;

function uptime(id: number, ms: number) {
  if (ms <= 86_400_000) {
    const r = db.prepare('SELECT SUM(status != 0) up, COUNT(*) n, AVG(ping) ping FROM monitor_beats WHERE monitor_id = ? AND ts >= ? AND status != 2').get(id, since(ms)) as { up: number; n: number; ping: number | null };
    return { uptime: r.n ? r.up / r.n : null, ping: r.ping == null ? null : Math.round(r.ping) };
  }
  const from = new Date(since(ms)).toISOString().slice(0, 10);
  const r = db.prepare('SELECT SUM(up) up, SUM(up + down) n, SUM(ping_sum) ps, SUM(ping_n) pn FROM monitor_daily WHERE monitor_id = ? AND day >= ?').get(id, from) as { up: number; n: number; ps: number; pn: number };
  return { uptime: r.n ? r.up / r.n : null, ping: r.pn ? Math.round(r.ps / r.pn) : null };
}

/** Headers, keywords and push tokens can hold secrets: only for those who may edit monitors. */
const forViewer = <T extends ReturnType<typeof summary>>(m: T): T => ({ ...m, config: { certDays: (m.config as Config).certDays }, pushToken: null, target: m.target.replace(/\/\/[^/@]*@/, '//').replace(/\?.*$/, '') });
const mayEdit = (req: FastifyRequest) => ROLE_RANK[req.user!.role] >= ROLE_RANK.operator;

function summary(m: MonitorRow) {
  const last = db.prepare('SELECT ts, status, ping, message FROM monitor_beats WHERE monitor_id = ? ORDER BY ts DESC LIMIT 1').get(m.id) as Beat | undefined;
  const recent = (db.prepare('SELECT status, ping FROM monitor_beats WHERE monitor_id = ? ORDER BY ts DESC LIMIT 50').all(m.id) as { status: number; ping: number | null }[]).reverse();
  return {
    id: m.id, name: m.name, type: m.type, target: m.target, config: JSON.parse(m.config), interval: m.interval, retries: m.retries,
    enabled: !!m.enabled, group: m.group_name, pushToken: m.push_token, position: m.position,
    status: m.enabled ? (last?.status ?? null) : -1, lastCheck: last?.ts ?? null, ping: last?.ping ?? null, message: last?.message ?? null,
    uptime24: uptime(m.id, 86_400_000).uptime, recent, maintenance: quiet('monitors', `/monitor/${m.id}`),
  };
}

const body = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(['http', 'tcp', 'ping', 'dns', 'cert', 'docker', 'server', 'push']),
  target: z.string().max(500).default(''),
  config: z.object({}).passthrough().default({}),
  interval: z.number().int().min(20).max(86_400).default(60),
  retries: z.number().int().min(0).max(10).default(1),
  group: z.string().max(60).nullable().optional(),
  enabled: z.boolean().default(true),
});

function validateTarget(type: string, target: string) {
  if (type === 'push') return;
  if (!target.trim()) fail(400, 'Target is required');
  if (type === 'http' && !/^https?:\/\//.test(target)) fail(400, 'HTTP monitors need a URL starting with http:// or https://');
}

export default async function monitorRoutes(app: FastifyInstance) {
  app.get('/api/monitors', viewer, async (req) => (db.prepare('SELECT * FROM monitors ORDER BY position, name').all() as unknown as MonitorRow[]).map((m) => (mayEdit(req) ? summary(m) : forViewer(summary(m)))));

  app.get('/api/monitors/:id', viewer, async (req) => {
    const m = getMonitor(Number((req.params as { id: string }).id)) ?? fail(404, 'Monitor not found');
    const q = req.query as { range?: string };
    const range = { '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 }[q.range ?? '24h'] ?? 86_400_000;
    const beats = db.prepare('SELECT ts, status, ping, message FROM monitor_beats WHERE monitor_id = ? AND ts >= ? ORDER BY ts').all(m.id, since(range)) as unknown as Beat[];
    const days = db.prepare('SELECT day, up, down FROM monitor_daily WHERE monitor_id = ? AND day >= ? ORDER BY day').all(m.id, new Date(since(90 * 86_400_000)).toISOString().slice(0, 10));
    // state changes over the last 7 days, newest first
    const all = db.prepare('SELECT ts, status, message FROM monitor_beats WHERE monitor_id = ? AND ts >= ? AND status != 2 ORDER BY ts').all(m.id, since(7 * 86_400_000)) as unknown as Beat[];
    const events: Beat[] = [];
    for (const b of all) if (!events.length || events[events.length - 1].status !== b.status) events.push(b);
    return {
      ...(mayEdit(req) ? summary(m) : forViewer(summary(m))), beats, days,
      uptimes: { '24h': uptime(m.id, 86_400_000), '7d': uptime(m.id, 7 * 86_400_000), '30d': uptime(m.id, 30 * 86_400_000), '90d': uptime(m.id, 90 * 86_400_000) },
      events: events.reverse().slice(0, 30),
    };
  });

  app.post('/api/monitors', operator, async (req) => {
    const b = parse(body, req.body);
    validateTarget(b.type, b.target);
    const pos = (db.prepare('SELECT COALESCE(MAX(position), 0) + 1 p FROM monitors').get() as { p: number }).p;
    const r = db.prepare('INSERT INTO monitors (name, type, target, config, interval, retries, enabled, group_name, push_token, position, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(b.name, b.type, b.target, JSON.stringify(b.config), b.interval, b.retries, b.enabled ? 1 : 0, b.group || null, b.type === 'push' ? token(18) : null, pos, Date.now());
    const id = Number(r.lastInsertRowid);
    reschedule(id);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'monitor.create', target: b.name, ip: req.ip });
    return summary(getMonitor(id)!);
  });

  /** Many at once, e.g. from dashboard tiles. */
  app.post('/api/monitors/bulk', operator, async (req) => {
    const { monitors } = parse(z.object({ monitors: z.array(body).max(500) }), req.body);
    const ids: number[] = [];
    for (const b of monitors) {
      validateTarget(b.type, b.target);
      const r = db.prepare('INSERT INTO monitors (name, type, target, config, interval, retries, enabled, group_name, push_token, position, created_at) VALUES (?,?,?,?,?,?,?,?,?,0,?)')
        .run(b.name, b.type, b.target, JSON.stringify(b.config), b.interval, b.retries, b.enabled ? 1 : 0, b.group || null, b.type === 'push' ? token(18) : null, Date.now());
      ids.push(Number(r.lastInsertRowid));
    }
    ids.forEach((id) => reschedule(id));
    return { created: ids.length };
  });

  app.put('/api/monitors/:id', operator, async (req) => {
    const m = getMonitor(Number((req.params as { id: string }).id)) ?? fail(404, 'Monitor not found');
    const b = parse(body, req.body);
    validateTarget(b.type, b.target);
    db.prepare('UPDATE monitors SET name = ?, type = ?, target = ?, config = ?, interval = ?, retries = ?, enabled = ?, group_name = ?, push_token = COALESCE(push_token, ?) WHERE id = ?')
      .run(b.name, b.type, b.target, JSON.stringify(b.config), b.interval, b.retries, b.enabled ? 1 : 0, b.group || null, b.type === 'push' ? token(18) : null, m.id);
    reschedule(m.id);
    return summary(getMonitor(m.id)!);
  });

  app.post('/api/monitors/:id/toggle', operator, async (req) => {
    const m = getMonitor(Number((req.params as { id: string }).id)) ?? fail(404, 'Monitor not found');
    db.prepare('UPDATE monitors SET enabled = ? WHERE id = ?').run(m.enabled ? 0 : 1, m.id);
    reschedule(m.id);
    return summary(getMonitor(m.id)!);
  });

  app.delete('/api/monitors/:id', operator, async (req) => {
    const m = getMonitor(Number((req.params as { id: string }).id)) ?? fail(404, 'Monitor not found');
    db.prepare('DELETE FROM monitors WHERE id = ?').run(m.id);
    reschedule(m.id);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'monitor.delete', target: m.name, ip: req.ip });
    return { ok: true };
  });

  /** Try settings before saving. */
  app.post('/api/monitors/test', operator, async (req) => {
    const b = parse(body, req.body);
    validateTarget(b.type, b.target);
    if (b.type === 'push') return { status: 1, message: 'Push monitors wait for heartbeats' };
    return runCheck(b.type, b.target, b.config as Config);
  });

  app.post('/api/monitors/reorder', operator, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.number()) }), req.body);
    const st = db.prepare('UPDATE monitors SET position = ? WHERE id = ?');
    ids.forEach((id, i) => st.run(i, id));
    return { ok: true };
  });

  // Heartbeats from scripts and cron jobs (no login, the token is the secret)
  app.get('/api/push/:token', async (req) => {
    if (!pushBeat((req.params as { token: string }).token, req.query as Record<string, string>)) fail(404, 'Unknown push token');
    return { ok: true };
  });

  // ---------- status pages ----------
  const pageBody = z.object({ slug: z.string().regex(/^[a-z0-9-]{2,40}$/, 'Lowercase letters, digits and -'), title: z.string().min(1).max(80), description: z.string().max(500).optional(), monitors: z.array(z.number()).max(100) });
  const pages = () => db.prepare('SELECT * FROM status_pages ORDER BY title').all() as { id: number; slug: string; title: string; description: string | null; monitors: string }[];
  app.get('/api/status-pages', viewer, async () => pages().map((p) => ({ ...p, monitors: JSON.parse(p.monitors) })));
  app.post('/api/status-pages', operator, async (req) => {
    const b = parse(pageBody, req.body);
    if (db.prepare('SELECT 1 FROM status_pages WHERE slug = ?').get(b.slug)) fail(409, 'That address is taken');
    db.prepare('INSERT INTO status_pages (slug, title, description, monitors, created_at) VALUES (?,?,?,?,?)').run(b.slug, b.title, b.description ?? null, JSON.stringify(b.monitors), Date.now());
    return { ok: true };
  });
  app.put('/api/status-pages/:id', operator, async (req) => {
    const b = parse(pageBody, req.body);
    const id = Number((req.params as { id: string }).id);
    if (db.prepare('SELECT 1 FROM status_pages WHERE slug = ? AND id != ?').get(b.slug, id)) fail(409, 'That address is taken');
    db.prepare('UPDATE status_pages SET slug = ?, title = ?, description = ?, monitors = ? WHERE id = ?').run(b.slug, b.title, b.description ?? null, JSON.stringify(b.monitors), id);
    return { ok: true };
  });
  app.delete('/api/status-pages/:id', operator, async (req) => {
    db.prepare('DELETE FROM status_pages WHERE id = ?').run(Number((req.params as { id: string }).id));
    return { ok: true };
  });

  /** Public, read-only: only names, state and uptime of the monitors placed on the page. */
  app.get('/api/public/status/:slug', async (req) => {
    const p = db.prepare('SELECT * FROM status_pages WHERE slug = ?').get((req.params as { slug: string }).slug) as { title: string; description: string | null; monitors: string } | undefined;
    if (!p) fail(404, 'Status page not found');
    const ids = JSON.parse(p!.monitors) as number[];
    const list = ids.map((id) => getMonitor(id)).filter(Boolean) as MonitorRow[];
    const work = maintenance();
    return {
      title: p!.title, description: p!.description,
      maintenance: work && list.some((m) => quiet('monitors', `/monitor/${m.id}`)) ? { until: work.until, note: work.note } : null,
      monitors: list.map((m) => {
        const s = summary(m);
        const days = db.prepare('SELECT day, up, down FROM monitor_daily WHERE monitor_id = ? AND day >= ? ORDER BY day').all(m.id, new Date(since(90 * 86_400_000)).toISOString().slice(0, 10));
        return { name: m.name, group: m.group_name, status: s.status, maintenance: s.maintenance, uptime24: s.uptime24, uptime90: uptime(m.id, 90 * 86_400_000).uptime, days };
      }),
    };
  });
}

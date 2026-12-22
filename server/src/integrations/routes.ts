import type { FastifyInstance } from 'fastify';
import { db, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { ADAPTERS, forgetSession, type Integration } from './adapters.ts';
import { ACTIONS } from './actions.ts';
import { detectServices } from './detect.ts';

interface Row { id: number; type: string; name: string; url: string; config: string; created_at: number }
const MASK = '••••••••';
const viewer = { preHandler: requireAuth() };
const admin = { preHandler: requireAuth({ role: 'admin' }) };

const toIntegration = (r: Row): Integration => ({ id: r.id, type: r.type, name: r.name, url: r.url, config: JSON.parse(r.config) });
const publicView = (r: Row, withConfig: boolean) => {
  const a = ADAPTERS[r.type];
  const cfg = JSON.parse(r.config) as Record<string, string>;
  return {
    id: r.id, type: r.type, name: r.name, widget: a?.widget, icon: a?.icon, label: a?.label ?? r.type, actions: ACTIONS[r.type]?.list ?? [],
    ...(withConfig ? { url: r.url, config: Object.fromEntries(Object.entries(cfg).map(([k, v]) => [k, a?.fields.find((f) => f.key === k)?.type === 'password' && v ? MASK : v])) } : {}),
  };
};
const load = (id: number) => (db.prepare('SELECT * FROM integrations WHERE id = ?').get(id) as Row | undefined) ?? fail(404, 'Integration not found');

const cache = new Map<number, { at: number; data?: unknown; error?: string }>();
const inflight = new Map<number, Promise<unknown>>();

function clean(type: string, cfg: Record<string, unknown>, old?: Record<string, string>) {
  const a = ADAPTERS[type] ?? fail(400, 'Unknown integration type');
  const out: Record<string, string> = {};
  for (const f of a.fields) {
    let v = cfg[f.key];
    if (v === MASK && old) v = old[f.key];
    const s = v == null ? '' : String(v).slice(0, 1000);
    if (f.required && !s) fail(400, `${f.label} is required`);
    if (s) out[f.key] = s;
  }
  return out;
}
const body = z.object({ type: z.string(), name: z.string().min(1).max(60), url: z.string().regex(/^https?:\/\/.+/, 'URL must start with http:// or https://').max(300), config: z.record(z.string(), z.any()).default({}) });

export default async function integrationRoutes(app: FastifyInstance) {
  app.get('/api/integrations/types', viewer, async () =>
    Object.entries(ADAPTERS).map(([id, a]) => ({ id, label: a.label, widget: a.widget, icon: a.icon, url: a.url, fields: a.fields, actions: ACTIONS[id]?.list ?? [] })));

  app.get('/api/integrations', viewer, async (req) =>
    (db.prepare('SELECT * FROM integrations ORDER BY name').all() as unknown as Row[]).map((r) => publicView(r, req.user!.role === 'admin')));

  /** Services running in Docker that could become integrations; `added` when one already points at that address. */
  app.get('/api/integrations/detect', admin, async (req) => {
    const have = (db.prepare('SELECT type, url FROM integrations').all() as { type: string; url: string }[]);
    const host = req.hostname.replace(/:\d+$/, '');
    return (await detectServices(host)).map((d) => ({ ...d, added: have.some((h) => h.type === d.type && (h.url.replace(/\/$/, '') === d.url || h.url.endsWith(`:${d.url.split(':').pop()}`))) }));
  });

  app.post('/api/integrations', admin, async (req) => {
    const b = parse(body, req.body);
    const r = db.prepare('INSERT INTO integrations (type, name, url, config, created_at) VALUES (?,?,?,?,?)')
      .run(b.type, b.name, b.url.replace(/\/+$/, ''), JSON.stringify(clean(b.type, b.config)), Date.now());
    audit({ userId: req.user!.id, username: req.user!.username, action: 'integration.add', target: `${b.type}:${b.name}`, ip: req.ip });
    return publicView(load(Number(r.lastInsertRowid)), true);
  });

  app.put('/api/integrations/:id', admin, async (req) => {
    const old = load(Number((req.params as { id: string }).id));
    const b = parse(body.omit({ type: true }), req.body);
    db.prepare('UPDATE integrations SET name = ?, url = ?, config = ? WHERE id = ?').run(b.name, b.url.replace(/\/+$/, ''), JSON.stringify(clean(old.type, b.config, JSON.parse(old.config))), old.id);
    cache.delete(old.id); forgetSession(old.id);
    return publicView(load(old.id), true);
  });

  app.delete('/api/integrations/:id', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare('DELETE FROM integrations WHERE id = ?').run(id);
    cache.delete(id); forgetSession(id);
    return { ok: true };
  });

  /** Test unsaved settings from the editor. */
  app.post('/api/integrations/test', admin, async (req) => {
    const b = parse(body.extend({ id: z.number().optional() }), req.body);
    const old = b.id ? JSON.parse(load(b.id).config) : undefined;
    const i: Integration = { id: -Date.now(), type: b.type, name: b.name, url: b.url.replace(/\/+$/, ''), config: clean(b.type, b.config, old) };
    try { await ADAPTERS[b.type].fetch(i); return { ok: true }; } catch (e) { fail(400, (e as Error).message); } finally { forgetSession(i.id); }
  });

  /** Run an action (pause downloads, pause DNS blocking, RSS sync, toggle a light…). */
  app.post('/api/integrations/:id/actions/:action', { preHandler: requireAuth({ role: 'operator' }) }, async (req) => {
    const { id, action } = req.params as { id: string; action: string };
    const row = load(Number(id));
    const acts = ACTIONS[row.type] ?? fail(400, 'This integration has no actions');
    if (!acts.list.some((a) => a.id === action)) fail(400, 'Unknown action');
    const { param } = parse(z.object({ param: z.string().max(200).optional() }).default({}), req.body ?? {});
    try { await acts.run(toIntegration(row), action, param); } catch (e) { fail(502, (e as Error).message); }
    cache.delete(row.id);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'integration.action', target: row.name, detail: { action, param }, ip: req.ip });
    return { ok: true };
  });

  /** Widget data, cached for a few seconds so many open dashboards do not hammer the service. */
  app.get('/api/integrations/:id/data', viewer, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < 8000) { if (hit.error) fail(502, hit.error); return hit.data; }
    const row = load(id);
    const adapter = ADAPTERS[row.type] ?? fail(400, 'Unknown integration type');
    if (!inflight.has(id)) {
      const t0 = performance.now();
      // _ms: how long the service took to answer, shown on the tile
      inflight.set(id, adapter.fetch(toIntegration(row))
        .then((d) => (d && typeof d === 'object' && !Array.isArray(d) ? { ...(d as object), _ms: Math.round(performance.now() - t0) } : d))
        .finally(() => inflight.delete(id)));
    }
    try {
      const data = await inflight.get(id);
      cache.set(id, { at: Date.now(), data });
      return data;
    } catch (e) {
      cache.set(id, { at: Date.now(), error: (e as Error).message });
      fail(502, (e as Error).message);
    }
  });
}

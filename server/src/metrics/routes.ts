import type { FastifyInstance } from 'fastify';
import { settings } from '../db.ts';
import { parse, z } from '../validate.ts';
import { requireAuth } from '../auth/sessions.ts';
import { query, containerOverview, getLimits, topContainers } from './collector.ts';

export default async function metricsRoutes(app: FastifyInstance) {
  app.get('/api/metrics', { preHandler: requireAuth() }, async (req) => {
    const q = req.query as { keys?: string; range?: string };
    const keys = (q.keys ?? 'host.cpu,host.mem').split(',').filter((k) => /^(host|ct|ups)\.[\w.:-]+$/.test(k));
    return query(keys, q.range ?? '24h');
  });
  app.get('/api/metrics/containers', { preHandler: requireAuth({ docker: true }) }, async () => containerOverview());
  app.get('/api/metrics/top', { preHandler: requireAuth({ docker: true }) }, async (req) => topContainers((req.query as { range?: string }).range ?? '24h'));
  app.get('/api/metrics/limits', { preHandler: requireAuth() }, async () => getLimits());
  app.put('/api/metrics/limits', { preHandler: requireAuth({ role: 'admin' }) }, async (req) => {
    const b = parse(z.object({ cpu: z.number().min(0).max(100), mem: z.number().min(0).max(100), disk: z.number().min(0).max(100), minutes: z.number().min(1).max(120) }), req.body);
    settings.set('metric_limits', b);
    return b;
  });
}

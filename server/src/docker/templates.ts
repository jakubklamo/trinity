// Your own stack templates ("save as template"); the built-in app catalog ships with the web UI.
import type { FastifyInstance } from 'fastify';
import { db, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { validateCompose } from './stacks.ts';

const envOk = (u: { role: string; env_access: number }) => u.role === 'admin' || !!u.env_access;
interface Row { id: number; name: string; description: string; icon: string; compose: string; env: string; created_by: string | null; created_at: number }
const body = z.object({
  name: z.string().min(1).max(60), description: z.string().max(300).default(''), icon: z.string().max(80).default(''),
  compose: z.string().min(1).max(200_000), env: z.string().max(50_000).default(''),
});

export default async function templateRoutes(app: FastifyInstance) {
  const viewer = { preHandler: requireAuth({ docker: true }) };
  const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
  const who = (req: { user?: { id: number; username: string } | null; ip: string }) => ({ userId: req.user!.id, username: req.user!.username, ip: req.ip });

  // .env content of a template is only shown to users who may see .env files
  app.get('/api/templates', viewer, async (req) => (db.prepare('SELECT * FROM templates ORDER BY name').all() as unknown as Row[])
    .map((t) => ({ ...t, env: envOk(req.user!) ? t.env : t.env.replace(/=.*$/gm, '=') })));

  app.post('/api/templates', operator, async (req) => {
    const b = parse(body, req.body);
    validateCompose(b.compose);
    const r = db.prepare('INSERT INTO templates (name, description, icon, compose, env, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(b.name, b.description, b.icon, b.compose, envOk(req.user!) ? b.env : '', req.user!.username, Date.now());
    audit({ ...who(req), action: 'template.create', target: b.name });
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/templates/:id', operator, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = parse(body, req.body);
    validateCompose(b.compose);
    const cur = db.prepare('SELECT * FROM templates WHERE id = ?').get(id) as unknown as Row | undefined ?? fail(404, 'Template not found');
    db.prepare('UPDATE templates SET name = ?, description = ?, icon = ?, compose = ?, env = ? WHERE id = ?')
      .run(b.name, b.description, b.icon, b.compose, envOk(req.user!) ? b.env : cur.env, id);
    audit({ ...who(req), action: 'template.update', target: b.name });
    return { ok: true };
  });

  app.delete('/api/templates/:id', operator, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const cur = db.prepare('SELECT name FROM templates WHERE id = ?').get(id) as { name: string } | undefined ?? fail(404, 'Template not found');
    db.prepare('DELETE FROM templates WHERE id = ?').run(id);
    audit({ ...who(req), action: 'template.delete', target: cur.name });
    return { ok: true };
  });
}

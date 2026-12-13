import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { enqueue, summary } from '../jobs.ts';
import { getRepo, ensureRepo, listSnaps, runBackup, restoreBackup, restic, type RepoRow } from './restic.ts';

const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
const admin = { preHandler: requireAuth({ role: 'admin', docker: true }) };
const MASK = '••••••••';
const me = (req: FastifyRequest) => ({ id: req.user!.id, username: req.user!.username });
const SECRET_ENV = /SECRET|KEY|PASS|TOKEN/i;

const toApi = (r: RepoRow) => ({
  id: r.id, name: r.name, kind: r.kind, location: r.location, createdAt: r.created_at,
  env: Object.fromEntries(Object.entries(JSON.parse(r.env) as Record<string, string>).map(([k, v]) => [k, SECRET_ENV.test(k) ? MASK : v])),
});
const repoBody = z.object({
  name: z.string().min(1).max(60), kind: z.enum(['local', 's3', 'b2', 'rest']), location: z.string().min(1).max(500),
  password: z.string().max(500).default(''), env: z.record(z.string(), z.string().max(500)).default({}),
});
const keep = z.object({ daily: z.number().int().min(0).max(365), weekly: z.number().int().min(0).max(520), monthly: z.number().int().min(0).max(240) }).default({ daily: 7, weekly: 4, monthly: 6 });

export default async function backupRoutes(app: FastifyInstance) {
  app.get('/api/backup/repos', operator, async () => (db.prepare('SELECT * FROM backup_repos ORDER BY name').all() as unknown as RepoRow[]).map(toApi));

  app.post('/api/backup/repos', admin, async (req) => {
    const b = parse(repoBody, req.body);
    if (b.kind === 'local' && !b.location.startsWith('/')) fail(400, 'A local repository needs an absolute path on the host, e.g. /mnt/backup/trinity');
    if (b.password.length < 8) fail(400, 'Use a repository password of at least 8 characters, and keep a copy: without it the backups cannot be read');
    const r = db.prepare('INSERT INTO backup_repos (name, kind, location, password, env, created_at) VALUES (?,?,?,?,?,?)').run(b.name, b.kind, b.location, b.password, JSON.stringify(b.env), Date.now());
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.repo_add', target: b.name, ip: req.ip });
    return toApi(getRepo(Number(r.lastInsertRowid)));
  });

  app.put('/api/backup/repos/:id', admin, async (req) => {
    const old = getRepo(Number((req.params as { id: string }).id));
    const b = parse(repoBody, req.body);
    const oldEnv = JSON.parse(old.env) as Record<string, string>;
    const env = Object.fromEntries(Object.entries(b.env).map(([k, v]) => [k, v === MASK ? oldEnv[k] ?? '' : v]));
    db.prepare('UPDATE backup_repos SET name = ?, kind = ?, location = ?, password = ?, env = ? WHERE id = ?')
      .run(b.name, b.kind, b.location, b.password && b.password !== MASK ? b.password : old.password, JSON.stringify(env), old.id);
    return toApi(getRepo(old.id));
  });

  app.delete('/api/backup/repos/:id', admin, async (req) => {
    db.prepare('DELETE FROM backup_repos WHERE id = ?').run(Number((req.params as { id: string }).id));
    return { ok: true };
  });

  /** Opens (or creates) the repository; runs as a task so the output is visible. */
  app.post('/api/backup/repos/:id/check', operator, async (req) => {
    const repo = getRepo(Number((req.params as { id: string }).id));
    const job = enqueue({
      title: `Check ${repo.name}`, user: me(req),
      run: async (out) => { await ensureRepo(repo, out); return (await restic(repo, ['stats', '--mode', 'raw-data'], { out })).code; },
    });
    return { job: summary(job) };
  });

  app.get('/api/backup/snapshots', operator, async (req) => {
    const q = req.query as { repo?: string; stack?: string };
    return listSnaps(Number(q.repo), q.stack || undefined);
  });

  app.post('/api/backup/run', operator, async (req) => {
    const b = parse(z.object({ stack: z.string(), repo: z.number(), stop: z.boolean().default(true), keep }), req.body);
    getRepo(b.repo);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.run', target: b.stack, ip: req.ip });
    const job = enqueue({ title: `Back up ${b.stack}`, stack: b.stack, user: me(req), run: (out) => runBackup(b.stack, b.repo, { stop: b.stop, keep: b.keep }, out) });
    return { job: summary(job) };
  });

  app.post('/api/backup/restore', admin, async (req) => {
    const b = parse(z.object({ stack: z.string(), repo: z.number(), snapshot: z.string() }), req.body);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.restore', target: b.stack, detail: { snapshot: b.snapshot }, ip: req.ip });
    const job = enqueue({ title: `Restore ${b.stack}`, stack: b.stack, user: me(req), run: (out) => restoreBackup(b.repo, b.snapshot, b.stack, out) });
    return { job: summary(job) };
  });

  app.post('/api/backup/forget', admin, async (req) => {
    const b = parse(z.object({ repo: z.number(), snapshot: z.string().regex(/^[0-9a-f]{8,64}$/) }), req.body);
    const repo = getRepo(b.repo);
    const job = enqueue({ title: `Delete backup ${b.snapshot.slice(0, 8)}`, user: me(req), run: async (out) => (await restic(repo, ['forget', b.snapshot, '--prune'], { out })).code });
    return { job: summary(job) };
  });
}

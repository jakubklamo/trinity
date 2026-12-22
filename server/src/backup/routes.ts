import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { enqueue, summary } from '../jobs.ts';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.ts';
import { requireEnvAccess, isElevated } from '../auth/sessions.ts';
import { isOwner } from '../auth/users.ts';
import { getStack, listStacks, compose, FOLDER_RE } from '../docker/stacks.ts';
import { RESTORE_DIR } from './self-restore.ts';
import {
  getRepo, listSnaps, runBackup, restoreBackup, receiveStack, restic, maskUrl, stackData, choiceFor, setChoice, listFiles, dumpFile, verifyRepo, saveDatabase, finishSelfRestore,
  MASK, SNAP_ID, type RepoRow,
} from './restic.ts';

const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
const admin = { preHandler: requireAuth({ role: 'admin', docker: true }) };
const me = (req: FastifyRequest) => ({ id: req.user!.id, username: req.user!.username });
const SECRET_ENV = /SECRET|KEY|PASS|TOKEN/i;

const toApi = (r: RepoRow) => ({
  id: r.id, name: r.name, kind: r.kind, location: maskUrl(r.location), createdAt: r.created_at,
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
      .run(b.name, b.kind, b.location.replace(MASK, () => /:\/\/[^/@\s:]*:([^/@\s]+)@/.exec(old.location)?.[1] ?? ''), b.password && b.password !== MASK ? b.password : old.password, JSON.stringify(env), old.id);
    return toApi(getRepo(old.id));
  });

  app.delete('/api/backup/repos/:id', admin, async (req) => {
    db.prepare('DELETE FROM backup_repos WHERE id = ?').run(Number((req.params as { id: string }).id));
    return { ok: true };
  });

  /** Opens (or creates) the repository and checks it; `full` also reads the newest backup of every stack back. */
  app.post('/api/backup/repos/:id/check', operator, async (req) => {
    const repo = getRepo(Number((req.params as { id: string }).id));
    const { full } = parse(z.object({ full: z.boolean().default(false) }).default({ full: false }), req.body ?? {});
    const job = enqueue({ title: `${full ? 'Test the backups in' : 'Check'} ${repo.name}`, user: me(req), background: true, run: (out) => verifyRepo(repo.id, full, out) });
    return { job: summary(job) };
  });

  // ---------- folders outside the stack ----------
  /** Host folders that containers mount from outside their stack's folder, and whether backups include them. */
  app.get('/api/backup/outside', operator, async () => {
    const { stacks } = await listStacks();
    const rows = await Promise.all(stacks.filter((s) => s.dir).map(async (s) => ({
      stack: s.name, folders: (await stackData(s).catch(() => ({ outside: [] }))).outside.map((o) => ({ ...o, choice: choiceFor(s.name, o.path) })),
    })));
    return rows.filter((r) => r.folders.length);
  });
  app.put('/api/backup/outside', operator, async (req) => {
    const b = parse(z.object({ stack: z.string(), path: z.string().max(1000), choice: z.enum(['include', 'skip']) }), req.body);
    // only what the stack really mounts: this must not become a way to read any host folder
    if (!(await stackData(await getStack(b.stack))).outside.some((o) => o.path === b.path)) fail(400, 'No container of this stack uses that folder');
    setChoice(b.stack, b.path, b.choice);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.outside', target: b.stack, detail: { path: b.path, choice: b.choice }, ip: req.ip });
    return { ok: true };
  });

  app.get('/api/backup/snapshots', operator, async (req) => {
    const q = req.query as { repo?: string; stack?: string; all?: string };
    return listSnaps(Number(q.repo), q.stack || undefined, q.all === '1');
  });

  // ---------- look inside ----------
  const inBackup = z.object({ repo: z.coerce.number(), snapshot: z.string().regex(SNAP_ID), path: z.string().startsWith('/').max(4000) });
  app.get('/api/backup/files', admin, async (req) => {
    const q = parse(inBackup, req.query);
    return listFiles(q.repo, q.snapshot, q.path);
  });
  app.get('/api/backup/download', admin, async (req, reply) => {
    requireEnvAccess(req); // a backup holds .env files too
    const q = parse(inBackup.extend({ folder: z.string().optional() }), req.query);
    getRepo(q.repo);
    const folder = q.folder === '1';
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.download', target: q.path, detail: { snapshot: q.snapshot }, ip: req.ip });
    const body = new PassThrough();
    const gone = new AbortController();
    reply.raw.on('close', () => gone.abort());
    let err = '';
    dumpFile(q.repo, q.snapshot, q.path, folder, body, gone.signal, (t) => { err += t; })
      // a cut-off download must look like one, not like a complete smaller file
      .then((r) => { if (r.code === 0) body.end(); else body.destroy(new Error(err.trim().slice(-300) || 'The file could not be read')); }, (e) => body.destroy(e as Error));
    const name = `${basename(q.path) || 'backup'}${folder ? '.zip' : ''}`;
    return reply.type('application/octet-stream').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`).send(body);
  });

  app.post('/api/backup/run', operator, async (req) => {
    const b = parse(z.object({ stack: z.string(), repo: z.number(), stop: z.boolean().default(true), keep, leaveStopped: z.boolean().default(false), tag: z.literal('move').optional() }), req.body);
    getRepo(b.repo);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.run', target: b.stack, ip: req.ip });
    const job = enqueue({ title: `Back up ${b.stack}`, stack: b.stack, user: me(req), background: true, run: (out) => runBackup(b.stack, b.repo, { stop: b.stop, keep: b.keep, leaveStopped: b.leaveStopped, tag: b.tag }, out) });
    return { job: summary(job) };
  });

  app.post('/api/backup/restore', admin, async (req) => {
    const b = parse(z.object({
      stack: z.string(), repo: z.number(), snapshot: z.string().regex(SNAP_ID), exact: z.boolean().default(true), saveFirst: z.boolean().default(true),
      /** the name it was saved under, when it comes from another server */
      from: z.string().max(200).optional(),
    }), req.body);
    const s = await getStack(b.stack);
    if (s.self && (!isOwner(req.user!) || !isElevated(req))) fail(403, isOwner(req.user!) ? 'Confirm your password to continue' : 'Only the owner can restore Trinity itself', isOwner(req.user!) ? 'ELEVATION_REQUIRED' : 'FORBIDDEN');
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.restore', target: b.stack, detail: { snapshot: b.snapshot }, ip: req.ip });
    const job = enqueue({ title: `Restore ${b.stack}`, stack: b.stack, user: me(req), exclusive: s.self, run: (out) => restoreBackup(b.repo, b.snapshot, b.stack, { exact: b.exact, saveFirst: b.saveFirst, from: b.from }, out) });
    return { job: summary(job) };
  });

  /** Creates a stack here from a backup another server made: moving a stack, or a new machine after the old one died. */
  app.post('/api/backup/receive', admin, async (req) => {
    const b = parse(z.object({ stack: z.string().min(1).max(200), repo: z.number(), snapshot: z.string().regex(SNAP_ID), folder: z.string().max(200).default(''), start: z.boolean().default(true) }), req.body);
    if (b.folder && !FOLDER_RE.test(b.folder)) fail(400, 'Folder: up to 3 levels of letters, digits, "-", "_" or "."');
    if ((await listStacks()).stacks.some((s) => s.name === b.stack)) fail(409, `This server already has a stack called ${b.stack}`);
    const snap = (await listSnaps(b.repo, b.stack, true)).find((x) => x.id.startsWith(b.snapshot)) ?? fail(404, 'That backup is not in the repository');
    const from = snap.paths.find((p) => !/^\/(volumes|host)\//.test(p)) ?? fail(400, 'That backup holds no stack folder');
    const dir = join(config.stacksDir, ...b.folder.split('/').filter(Boolean), basename(from));
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.receive', target: b.stack, detail: { snapshot: b.snapshot, dir }, ip: req.ip });
    const job = enqueue({
      title: `Bring ${b.stack} here`, stack: b.stack, user: me(req),
      run: async (out) => {
        const code = await receiveStack(b.repo, snap.id, b.stack, dir, out);
        if (code !== 0 || !b.start) return code;
        out('$ docker compose up -d\n');
        return compose(await getStack(b.stack), ['up', '-d'], out);
      },
    });
    return { job: summary(job) };
  });

  // ---------- Trinity's own database as a file ----------
  const ownerOnly = (req: FastifyRequest) => {
    if (!isOwner(req.user!)) fail(403, 'Only the owner can do this', 'FORBIDDEN');
    if (!isElevated(req)) fail(403, 'Confirm your password to continue', 'ELEVATION_REQUIRED');
  };
  app.get('/api/backup/self/download', admin, async (req, reply) => {
    ownerOnly(req);
    const file = join(config.dataDir, 'backup', 'download.db');
    await saveDatabase(file);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.self_download', ip: req.ip });
    return reply.type('application/octet-stream').header('content-disposition', `attachment; filename="trinity-${new Date().toISOString().slice(0, 10)}.db"`).send(createReadStream(file).on('close', () => { rm(file, { force: true }).catch(() => undefined); }));
  });
  // streamed to disk, the file can be large
  await app.register(async (up) => {
    up.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));
    up.post('/api/backup/self/restore', { ...admin, bodyLimit: 2 * 1024 ** 3 }, async (req) => {
      ownerOnly(req);
      const files = join(config.dataDir, RESTORE_DIR, 'files');
      await rm(join(config.dataDir, RESTORE_DIR), { recursive: true, force: true });
      await mkdir(join(files, 'backup'), { recursive: true });
      await pipeline(req.body as Readable, createWriteStream(join(files, 'backup', 'trinity.db')));
      audit({ userId: req.user!.id, username: req.user!.username, action: 'backup.self_restore', ip: req.ip });
      await finishSelfRestore(files, () => {});
      return { ok: true };
    });
  });

  app.post('/api/backup/forget', admin, async (req) => {
    const b = parse(z.object({ repo: z.number(), snapshot: z.string().regex(/^[0-9a-f]{8,64}$/) }), req.body);
    const repo = getRepo(b.repo);
    const job = enqueue({ title: `Delete backup ${b.snapshot.slice(0, 8)}`, user: me(req), background: true, run: async (out) => (await restic(repo, ['forget', b.snapshot, '--prune'], { out })).code });
    return { job: summary(job) };
  });
}

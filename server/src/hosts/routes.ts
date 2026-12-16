import type { FastifyInstance } from 'fastify';
import { db, audit } from '../db.ts';
import { config } from '../config.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { http } from '../http.ts';
import { requireAuth } from '../auth/sessions.ts';
import { getHost, callerHeaders, type HostRow } from './proxy.ts';
import type { FastifyRequest } from 'fastify';

interface Ct { name: string; state: string; status: string; health?: string; image?: string }
interface StacksResp { stacks: { name: string; status: string; updates: number; containers: Ct[] }[]; standalone: Ct[]; docker: string | null }
interface SystemResp { cpu: number; cores: number; memory: { used: number; total: number }; disks: { path: string; used: number; total: number }[]; uptime: number; hostname: string }
interface InfoResp { version: string; containers: { total: number; running: number } }

/** Health of one server for the overview: load, containers, stacks, updates and what needs attention. */
function summarize(sys: SystemResp, st: StacksResp, info: InfoResp | null) {
  const all = [...st.stacks.flatMap((s) => s.containers.map((c) => ({ ...c, stack: s.name }))), ...st.standalone.map((c) => ({ ...c, stack: null as string | null }))];
  // stopped by hand exits with 0, 137 or 143; anything else is a crash
  const crashed = (c: Ct) => { const code = Number(/Exited \((\d+)\)/.exec(c.status)?.[1] ?? 0); return c.state === 'exited' && ![0, 137, 143].includes(code); };
  const problems = all.filter((c) => c.state === 'restarting' || c.health === 'unhealthy' || c.state === 'dead' || crashed(c))
    .map((c) => ({ name: c.name, stack: c.stack, why: c.health === 'unhealthy' ? 'unhealthy' : crashed(c) ? c.status : c.state }));
  const count = (k: string) => st.stacks.filter((s) => s.status === k).length;
  return {
    hostname: sys.hostname, cpu: sys.cpu, cores: sys.cores, memory: sys.memory, disk: sys.disks[0] ?? null, uptime: sys.uptime,
    docker: info?.version ?? null, dockerError: st.docker,
    containers: { running: all.filter((c) => c.state === 'running').length, total: all.length },
    stacks: { total: st.stacks.length, running: count('running'), partial: count('partial'), stopped: count('stopped') + count('inactive') },
    updates: st.stacks.reduce((n, s) => n + s.updates, 0),
    problems,
    // what runs where, for the all-servers page
    list: st.stacks.map((s) => ({ name: s.name, status: s.status, updates: s.updates, running: s.containers.filter((c) => c.state === 'running').length, total: s.containers.length, images: [...new Set(s.containers.map((c) => c.image).filter(Boolean))] })),
    standalone: st.standalone.map((c) => ({ name: c.name, state: c.state })),
  };
}

const body = z.object({ name: z.string().min(1).max(60), url: z.string().regex(/^https?:\/\/[^/]+\/?$/, 'Use the base address, e.g. http://192.168.1.20:6482'), token: z.string().min(24).max(200) });

async function probe(url: string, token: string) {
  const headers = { authorization: `Bearer ${token}`, 'x-trinity-user': 'test', 'x-trinity-role': 'viewer' };
  const v = await http(`${url.replace(/\/$/, '')}/api/version`, { timeout: 6000 }).catch((e: Error) => fail(502, `Not reachable: ${e.message}`));
  if (v.status !== 200) fail(502, `No Trinity at that address (HTTP ${v.status})`);
  const info = await http(`${url.replace(/\/$/, '')}/api/docker/info`, { headers, timeout: 8000 });
  if (info.status === 401) fail(401, 'The token was refused. Set TRINITY_AGENT_TOKEN on that server to the same value and restart it.');
  const version = v.json<{ version: string }>().version;
  if (info.status !== 200) return { version, docker: null, hostname: null, containers: null, warning: `Trinity answers, but its Docker does not (${info.status})` };
  const d = info.json<{ name: string; version: string; containers: { running: number; total: number } }>();
  return { version, docker: d.version, hostname: d.name, containers: d.containers };
}

export default async function hostRoutes(app: FastifyInstance) {
  const docker = { preHandler: requireAuth({ docker: true }) };

  /** Every server at a glance; this one is read through its own API so the numbers match the other pages. */
  async function fetchFrom(req: FastifyRequest, h: HostRow | null, path: string) {
    if (!h) {
      const r = await app.inject({ method: 'GET', url: path, headers: { cookie: req.headers.cookie ?? '', ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) } });
      if (r.statusCode !== 200) throw new Error(`${path}: HTTP ${r.statusCode}`);
      return r.json();
    }
    const r = await http(`${h.url.replace(/\/$/, '')}${path}`, { headers: callerHeaders(req, h), timeout: 8000, insecure: true });
    if (r.status !== 200) throw new Error(r.status === 401 ? 'Token refused' : `HTTP ${r.status}`);
    return r.json();
  }
  async function sendTo(req: FastifyRequest, h: HostRow | null, method: 'POST' | 'PUT', path: string, body: unknown) {
    if (!h) {
      const r = await app.inject({ method, url: path, payload: body as object, headers: { 'x-trinity': '1', 'content-type': 'application/json', cookie: req.headers.cookie ?? '', ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) } });
      if (r.statusCode >= 400) throw new Error(r.json<{ error?: string }>().error ?? `HTTP ${r.statusCode}`);
      return r.json();
    }
    const r = await http(`${h.url.replace(/\/$/, '')}${path}`, { method, headers: { ...callerHeaders(req, h), 'content-type': 'application/json' }, body: JSON.stringify(body), timeout: 15000, insecure: true });
    if (r.status >= 400) { let m = `HTTP ${r.status}`; try { m = r.json<{ error?: string }>().error ?? m; } catch { /* text */ } throw new Error(m); }
    return r.json();
  }
  const allTargets = () => [{ id: 'local', name: 'This server', h: null as HostRow | null }, ...(db.prepare('SELECT * FROM hosts ORDER BY name').all() as unknown as HostRow[]).map((h) => ({ id: String(h.id), name: h.name, h }))];

  interface Sched { id: number; name: string; cron: string; enabled: boolean; lastRun: number | null; lastStatus: string | null; next: number | null; action: { type: string; stacks?: string[] | 'all'; repo?: number } }
  /** Backups on every server: repositories, backup schedules and the stacks no schedule covers. */
  app.get('/api/hosts/backups', { preHandler: requireAuth({ role: 'operator', docker: true }) }, async (req) => Promise.all(allTargets().map(async (t) => {
    try {
      const [repos, scheds, st] = await Promise.all([
        fetchFrom(req, t.h, '/api/backup/repos') as Promise<{ id: number; name: string; kind: string; location: string }[]>,
        fetchFrom(req, t.h, '/api/schedules') as Promise<Sched[]>,
        fetchFrom(req, t.h, '/api/stacks') as Promise<{ stacks: { name: string; dir: string | null }[] }>,
      ]);
      const backups = scheds.filter((x) => x.action.type === 'backup');
      const covered = new Set(backups.filter((x) => x.enabled).flatMap((x) => (x.action.stacks === 'all' ? st.stacks.map((y) => y.name) : x.action.stacks ?? [])));
      return {
        id: t.id, name: t.name, ok: true, repos: repos.map((r) => ({ id: r.id, name: r.name, kind: r.kind, location: r.location })),
        schedules: backups.map((x) => ({ id: x.id, name: x.name, cron: x.cron, enabled: x.enabled, lastRun: x.lastRun, lastStatus: x.lastStatus, next: x.next, stacks: x.action.stacks, repo: repos.find((r) => r.id === x.action.repo)?.name ?? '?' })),
        stacks: st.stacks.filter((x) => x.dir).length, unprotected: st.stacks.filter((x) => x.dir && !covered.has(x.name)).map((x) => x.name),
      };
    } catch (e) { return { id: t.id, name: t.name, ok: false, error: (e as Error).message }; }
  })));

  /** Copies one of this server's repositories to other servers and gives each a backup schedule for all its stacks. */
  app.post('/api/hosts/backups/apply', { preHandler: requireAuth({ role: 'admin', docker: true }) }, async (req) => {
    const b = parse(z.object({
      repo: z.number(), servers: z.array(z.string()).min(1).max(50), name: z.string().min(1).max(80), cron: z.string().min(1).max(100),
      stop: z.boolean().default(true), keep: z.object({ daily: z.number().int().min(0), weekly: z.number().int().min(0), monthly: z.number().int().min(0) }),
    }), req.body);
    const src = db.prepare('SELECT * FROM backup_repos WHERE id = ?').get(b.repo) as { name: string; kind: string; location: string; password: string; env: string } | undefined ?? fail(404, 'Repository not found');
    const results = [];
    for (const t of allTargets().filter((x) => b.servers.includes(x.id))) {
      try {
        let repoId = b.repo;
        if (t.h) {
          const there = await fetchFrom(req, t.h, '/api/backup/repos') as { id: number; name: string; kind: string; location: string }[];
          repoId = there.find((r) => r.kind === src.kind && r.location === src.location)?.id
            ?? (await sendTo(req, t.h, 'POST', '/api/backup/repos', { name: src.name, kind: src.kind, location: src.location, password: src.password, env: JSON.parse(src.env) }) as { id: number }).id;
        }
        await sendTo(req, t.h, 'POST', '/api/schedules', { name: b.name, cron: b.cron, enabled: true, action: { type: 'backup', stacks: 'all', repo: repoId, stop: b.stop, keep: b.keep } });
        results.push({ id: t.id, name: t.name, ok: true });
      } catch (e) { results.push({ id: t.id, name: t.name, ok: false, error: (e as Error).message }); }
    }
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'backup.apply_all', target: src.name, detail: { servers: b.servers } });
    return results;
  });

  app.get('/api/hosts/overview', docker, async (req) => {
    const rows = db.prepare('SELECT * FROM hosts ORDER BY name').all() as unknown as HostRow[];
    const targets: { id: string; name: string; h: HostRow | null }[] = [{ id: 'local', name: 'This server', h: null }, ...rows.map((h) => ({ id: String(h.id), name: h.name, h }))];
    return Promise.all(targets.map(async (t) => {
      try {
        const [sys, st, info] = await Promise.all([
          fetchFrom(req, t.h, '/api/system') as Promise<SystemResp>, fetchFrom(req, t.h, '/api/stacks') as Promise<StacksResp>,
          (fetchFrom(req, t.h, '/api/docker/info') as Promise<InfoResp>).catch(() => null),
        ]);
        return { id: t.id, name: t.name, ok: true, ...summarize(sys, st, info) };
      } catch (e) { return { id: t.id, name: t.name, ok: false, error: (e as Error).message }; }
    }));
  });
  const admin = { preHandler: requireAuth({ role: 'admin' }) };

  /** Servers the Docker pages can switch between ("local" is always first). */
  app.get('/api/hosts', docker, async (req) => {
    const rows = db.prepare('SELECT * FROM hosts ORDER BY name').all() as unknown as HostRow[];
    return {
      agent: !!config.agentToken,
      hosts: rows.map((h) => ({ id: h.id, name: h.name, ...(req.user!.role === 'admin' ? { url: h.url } : {}) })),
    };
  });

  app.post('/api/hosts/test', admin, async (req) => {
    const b = parse(body.partial({ name: true }).extend({ id: z.number().optional() }), req.body);
    const token = b.token === '••••••••' && b.id ? getHost(b.id)?.token ?? '' : b.token;
    return probe(b.url, token);
  });

  app.post('/api/hosts', admin, async (req) => {
    const b = parse(body, req.body);
    await probe(b.url, b.token);
    const r = db.prepare('INSERT INTO hosts (name, url, token, created_at) VALUES (?,?,?,?)').run(b.name, b.url.replace(/\/$/, ''), b.token, Date.now());
    audit({ userId: req.user!.id, username: req.user!.username, action: 'host.add', target: b.name, ip: req.ip });
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/hosts/:id', admin, async (req) => {
    const old = getHost(Number((req.params as { id: string }).id)) ?? fail(404, 'Unknown server');
    const b = parse(body.extend({ token: z.string().max(200) }), req.body);
    const token = b.token === '••••••••' || !b.token ? old.token : b.token;
    await probe(b.url, token);
    db.prepare('UPDATE hosts SET name = ?, url = ?, token = ? WHERE id = ?').run(b.name, b.url.replace(/\/$/, ''), token, old.id);
    return { ok: true };
  });

  app.delete('/api/hosts/:id', admin, async (req) => {
    const h = getHost(Number((req.params as { id: string }).id)) ?? fail(404, 'Unknown server');
    db.prepare('DELETE FROM hosts WHERE id = ?').run(h.id);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'host.remove', target: h.name, ip: req.ip });
    return { ok: true };
  });

  /** Status of every server for the Hosts page. */
  app.get('/api/hosts/status', admin, async () => {
    const rows = db.prepare('SELECT * FROM hosts ORDER BY name').all() as unknown as HostRow[];
    return Promise.all(rows.map(async (h) => {
      try { return { id: h.id, ok: true, ...(await probe(h.url, h.token)) }; } catch (e) { return { id: h.id, ok: false, error: (e as Error).message }; }
    }));
  });
}

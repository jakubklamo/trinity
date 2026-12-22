// Requests to the API of any server, on behalf of the signed-in user. `null` is this server.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db } from '../db.ts';
import { fail } from '../util.ts';
import { http } from '../http.ts';
import { maskUrl } from '../backup/restic.ts';
import { callerHeaders, type HostRow } from './proxy.ts';

/** This server is read through its own API so the numbers match the other pages. */
export async function fetchFrom(app: FastifyInstance, req: FastifyRequest, h: HostRow | null, path: string, timeout = 8000) {
  if (!h) {
    const r = await app.inject({ method: 'GET', url: path, headers: { cookie: req.headers.cookie ?? '', ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) } });
    if (r.statusCode !== 200) throw new Error(`${path}: HTTP ${r.statusCode}`);
    return r.json();
  }
  const r = await http(`${h.url.replace(/\/$/, '')}${path}`, { headers: callerHeaders(req, h), timeout, insecure: true });
  if (r.status !== 200) throw new Error(r.status === 401 ? 'Token refused' : `HTTP ${r.status}`);
  return r.json();
}

export async function sendTo(app: FastifyInstance, req: FastifyRequest, h: HostRow | null, method: 'POST' | 'PUT', path: string, body: unknown) {
  if (!h) {
    const r = await app.inject({ method, url: path, payload: body as object, headers: { 'x-trinity': '1', 'content-type': 'application/json', cookie: req.headers.cookie ?? '', ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) } });
    if (r.statusCode >= 400) throw new Error(r.json<{ error?: string }>().error ?? `HTTP ${r.statusCode}`);
    return r.json();
  }
  const r = await http(`${h.url.replace(/\/$/, '')}${path}`, { method, headers: { ...callerHeaders(req, h), 'content-type': 'application/json' }, body: JSON.stringify(body), timeout: 15000, insecure: true });
  if (r.status >= 400) { let m = `HTTP ${r.status}`; try { m = r.json<{ error?: string }>().error ?? m; } catch { /* text */ } throw new Error(m); }
  return r.json();
}

interface Repo { id: number; name: string; kind: string; location: string }
/** Makes a repository of one server known on another. Passwords leave a server only from here, the one that manages the others. */
export async function copyRepo(app: FastifyInstance, req: FastifyRequest, from: HostRow | null, id: number, to: HostRow | null) {
  const src = (await fetchFrom(app, req, from, '/api/backup/repos') as Repo[]).find((r) => r.id === id) ?? fail(404, 'Repository not found');
  const same = (r: Repo) => r.kind === src.kind && r.location === src.location;
  const there = (await fetchFrom(app, req, to, '/api/backup/repos') as Repo[]).find(same);
  if (there) return there.id;
  const own = (db.prepare('SELECT * FROM backup_repos').all() as unknown as (Repo & { password: string; env: string })[]).find((r) => same({ ...r, location: maskUrl(r.location) }));
  if (!own || !to) return fail(400, `Add the repository “${src.name}” on ${to?.name ?? 'this server'} too, with the same location and password`);
  return (await sendTo(app, req, to, 'POST', '/api/backup/repos', { name: own.name, kind: own.kind, location: own.location, password: own.password, env: JSON.parse(own.env) }) as { id: number }).id;
}

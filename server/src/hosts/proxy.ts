// Multi-host: Docker requests for another server are forwarded to the Trinity agent running there.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { db } from '../db.ts';
import { loadSession, isElevated } from '../auth/sessions.ts';
import { hasDocker, hasShell, setupState } from '../auth/users.ts';

export interface HostRow { id: number; name: string; url: string; token: string; created_at: number }
export const getHost = (id: number) => db.prepare('SELECT * FROM hosts WHERE id = ?').get(id) as HostRow | undefined;

/** Everything that talks to Docker; dashboards, monitors, users and settings always stay on this server. */
const PROXIED = /^\/api\/(stacks|stacks-bulk|containers|jobs|updates|docker|resources|backup|schedules|metrics|system|events)(\/|\?|$)/;

/** The matched route (`/api/stacks/:name`), or undefined outside the API. The raw URL can spell the same route with %-escapes, so guards look at this. */
export const apiRoute = (req: FastifyRequest) => { const r = req.routeOptions.url; return r?.startsWith('/api/') ? r : undefined; };

export const hostOf = (req: FastifyRequest) => {
  // ?host= wins over the header: the dashboard asks with ?host=local whatever server the Docker pages show
  const h = (req.query as { host?: string } | undefined)?.host ?? req.headers['x-trinity-host'];
  return h && h !== 'local' ? Number(h) : null;
};

/** Headers that tell the agent who is asking and what they may do. */
export function callerHeaders(req: FastifyRequest, h: HostRow): Record<string, string> {
  const u = req.user!;
  return {
    authorization: `Bearer ${h.token}`, 'x-trinity': '1',
    'x-trinity-user': u.username, 'x-trinity-role': u.role,
    'x-trinity-env': u.role === 'admin' || u.env_access ? '1' : '0',
    'x-trinity-shell': hasShell(u) ? '1' : '0',
    'x-trinity-elevated': isElevated(req) ? String(req.session!.elevated_until) : '0',
  };
}

const deny = (reply: FastifyReply, status: number, error: string, code?: string) => { reply.code(status).send({ error, code }); return reply; };

/** onRequest hook: returns the reply when the request was forwarded (or refused), undefined to handle it here. */
export function maybeProxy(req: FastifyRequest, reply: FastifyReply) {
  if (!PROXIED.test(apiRoute(req) ?? req.url) || req.headers.upgrade) return;
  const id = hostOf(req);
  if (id === null) return;
  loadSession(req);
  if (!req.session || !req.user) return deny(reply, 401, 'Not signed in', 'UNAUTHENTICATED');
  if (!req.session.mfa_ok) return deny(reply, 401, 'Second factor required', 'MFA_REQUIRED');
  const st = setupState(req.user);
  if (st.changePassword || st.enrollMfa) return deny(reply, 403, 'Finish account setup first', 'SETUP_REQUIRED');
  if (!hasDocker(req.user)) return deny(reply, 403, 'Your account has no access to Docker management', 'NO_DOCKER');
  const host = getHost(id);
  if (!host) return deny(reply, 404, 'Unknown server', 'NO_HOST');

  const target = new URL(req.url, host.url);
  target.searchParams.delete('host');
  // ".." in the path must not reach other parts of the agent, nor another machine
  if (!PROXIED.test(target.pathname) || target.host !== new URL(host.url).host) return deny(reply, 400, 'Invalid path');
  const fn = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const headers: Record<string, string> = { ...callerHeaders(req, host) };
  for (const k of ['content-type', 'content-length', 'accept', 'last-event-id']) if (req.headers[k]) headers[k] = String(req.headers[k]);

  reply.hijack();
  const res = reply.raw;
  const up = fn(target, { method: req.method, headers, rejectUnauthorized: false, timeout: 15_000 }, (r) => {
    up.setTimeout(0); // streams (logs, events, task output) stay open
    const out: Record<string, string> = {};
    for (const k of ['content-type', 'cache-control', 'content-disposition', 'x-accel-buffering']) if (r.headers[k]) out[k] = String(r.headers[k]);
    res.writeHead(r.statusCode ?? 502, out);
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timed out')));
  up.on('error', (e: NodeJS.ErrnoException) => {
    if (res.headersSent) return res.end();
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `Server “${host.name}” is not reachable: ${e.code ?? e.message}`, code: 'HOST_DOWN' }));
  });
  res.on('close', () => up.destroy());
  req.raw.pipe(up);
  return reply;
}

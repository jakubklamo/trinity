// The HTTP application: every route, the request guards and the web UI.
import Fastify, { type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import fstatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';
import { log } from './log.ts';
import { requireAuth } from './auth/sessions.ts';
import authRoutes from './auth/routes.ts';
import adminRoutes from './auth/admin.ts';
import dockerRoutes from './docker/routes.ts';
import terminalRoutes from './docker/terminal.ts';
import websocket from '@fastify/websocket';
import dashboardRoutes from './dashboard/routes.ts';
import systemRoutes from './system/routes.ts';
import notifyRoutes from './notify/routes.ts';
import maintenanceRoutes from './notify/maintenance.ts';
import digestRoutes from './notify/digest.ts';
import upsRoutes from './system/ups.ts';
import integrationRoutes from './integrations/routes.ts';
import monitorRoutes from './monitor/routes.ts';
import metricsRoutes from './metrics/routes.ts';
import automationRoutes from './automation/routes.ts';
import backupRoutes from './backup/routes.ts';
import iconRoutes from './dashboard/icons.ts';
import resourceRoutes from './docker/resources.ts';
import hostRoutes from './hosts/routes.ts';
import moveRoutes from './hosts/move.ts';
import gitRoutes from './docker/git-routes.ts';
import templateRoutes from './docker/templates.ts';
import scanRoutes from './docker/scan.ts';
import domainRoutes from './docker/domains.ts';
import dnsRoutes from './docker/dns.ts';
import logRoutes from './docker/logwatch.ts';
import changelogRoutes from './docker/changelog.ts';
import limitRoutes from './docker/limits.ts';
import wolRoutes from './system/wol.ts';
import oidcRoutes from './auth/oidc.ts';
import configRoutes from './system/configio.ts';
import importRoutes from './system/import.ts';
import weatherRoutes from './system/weather.ts';
import versionRoutes from './system/version.ts';
import { maybeProxy, apiRoute } from './hosts/proxy.ts';
import { bus } from './docker/client.ts';

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
].join('; ');

export async function build(opts: { https?: { key: Buffer; cert: Buffer } } = {}) {
  const app = Fastify({ ...opts, trustProxy: config.trustProxy, logger: false, bodyLimit: 4 * 1024 * 1024 } as FastifyServerOptions);
  await app.register(cookie);
  await app.register(websocket);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'same-origin').header('x-frame-options', 'DENY');
    // CSRF: state changing API calls must carry a header a cross-site form cannot set
    // bearer tokens (agents) are not sent by browsers on their own, so they need no CSRF header
    if (apiRoute(req) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-trinity'] !== '1' && !req.headers.authorization?.startsWith('Bearer ')) {
      reply.code(403).send({ error: 'Missing request header', code: 'CSRF' });
    }
    // ids become part of a Docker API path
    if (!reply.sent && apiRoute(req)?.startsWith('/api/containers/:id') && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test((req.params as { id: string }).id)) reply.code(400).send({ error: 'Invalid container id' });
    // Docker requests for another server go to its Trinity agent
    if (!reply.sent) return maybeProxy(req, reply);
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string; validation?: unknown }, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) log.error(req.method, req.url, err);
    const message = status >= 500 && !(err as { json?: unknown }).json ? (err.message || 'Internal error') : err.message;
    reply.code(status).send({ error: message, code: err.code });
  });

  await app.register(authRoutes);
  await app.register(adminRoutes);
  await app.register(versionRoutes);
  await app.register(dockerRoutes);
  await app.register(terminalRoutes);
  await app.register(dashboardRoutes);
  await app.register(systemRoutes);
  await app.register(notifyRoutes);
  await app.register(maintenanceRoutes);
  await app.register(digestRoutes);
  await app.register(upsRoutes);
  await app.register(integrationRoutes);
  await app.register(monitorRoutes);
  await app.register(metricsRoutes);
  await app.register(automationRoutes);
  await app.register(backupRoutes);
  await app.register(iconRoutes);
  await app.register(resourceRoutes);
  await app.register(hostRoutes);
  await app.register(moveRoutes);
  await app.register(gitRoutes);
  await app.register(templateRoutes);
  await app.register(scanRoutes);
  await app.register(domainRoutes);
  await app.register(dnsRoutes);
  await app.register(logRoutes);
  await app.register(changelogRoutes);
  await app.register(limitRoutes);
  await app.register(wolRoutes);
  await app.register(oidcRoutes);
  await app.register(configRoutes);
  await app.register(importRoutes);
  await app.register(weatherRoutes);

  // Live updates (docker events, stack changes) over Server-Sent Events
  app.get('/api/events', { preHandler: requireAuth() }, async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 3000\n\n');
    const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
    bus.on('event', send);
    req.raw.on('close', () => { clearInterval(beat); bus.off('event', send); });
  });

  if (existsSync(config.webDir)) {
    await app.register(fstatic, {
      root: config.webDir, wildcard: true,
      setHeaders: (res, path) => {
        res.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
        if (path.endsWith('.html')) res.header('content-security-policy', CSP);
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (/^\/(api|assets)\//.test(req.url) || !existsSync(join(config.webDir, 'index.html'))) return reply.code(404).send({ error: 'Not found' });
    reply.header('cache-control', 'no-cache').header('content-security-policy', CSP).sendFile('index.html');
  });
  return app;
}

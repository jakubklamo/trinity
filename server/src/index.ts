import Fastify, { type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import fstatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';
import { log, c } from './log.ts';
import { db } from './db.ts';
import { loadTls, watchTls } from './tls.ts';
import { ensureAdmin, printAdmin } from './auth/users.ts';
import { pruneSessions, requireAuth } from './auth/sessions.ts';
import authRoutes from './auth/routes.ts';
import adminRoutes from './auth/admin.ts';
import dockerRoutes from './docker/routes.ts';
import terminalRoutes from './docker/terminal.ts';
import websocket from '@fastify/websocket';
import dashboardRoutes, { seedBoards } from './dashboard/routes.ts';
import systemRoutes from './system/routes.ts';
import notifyRoutes from './notify/routes.ts';
import integrationRoutes from './integrations/routes.ts';
import monitorRoutes from './monitor/routes.ts';
import metricsRoutes from './metrics/routes.ts';
import automationRoutes from './automation/routes.ts';
import backupRoutes from './backup/routes.ts';
import iconRoutes from './dashboard/icons.ts';
import resourceRoutes from './docker/resources.ts';
import hostRoutes from './hosts/routes.ts';
import templateRoutes from './docker/templates.ts';
import scanRoutes from './docker/scan.ts';
import domainRoutes from './docker/domains.ts';
import dnsRoutes from './docker/dns.ts';
import logRoutes, { startLogWatch } from './docker/logwatch.ts';
import changelogRoutes from './docker/changelog.ts';
import limitRoutes from './docker/limits.ts';
import wolRoutes from './system/wol.ts';
import oidcRoutes from './auth/oidc.ts';
import configRoutes from './system/configio.ts';
import weatherRoutes from './system/weather.ts';
import { maybeProxy } from './hosts/proxy.ts';
import { startScheduler } from './automation/runner.ts';
import { startMetrics } from './metrics/collector.ts';
import { startMonitors } from './monitor/runner.ts';
import { notify } from './notify/notify.ts';
import { onJobFailed } from './jobs.ts';
import { detectSelf, checkStacksMount } from './docker/self.ts';
import { watchContainers } from './docker/watch.ts';
import { scheduleUpdateChecks } from './docker/updates.ts';
import { bus, watchDockerEvents, docker } from './docker/client.ts';
import { listStacks } from './docker/stacks.ts';

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
].join('; ');

async function build(opts: { https?: { key: Buffer; cert: Buffer } } = {}) {
  const app = Fastify({ ...opts, trustProxy: config.trustProxy, logger: false, bodyLimit: 4 * 1024 * 1024 } as FastifyServerOptions);
  await app.register(cookie);
  await app.register(websocket);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'same-origin').header('x-frame-options', 'DENY');
    // CSRF: state changing API calls must carry a header a cross-site form cannot set
    // bearer tokens (agents) are not sent by browsers on their own, so they need no CSRF header
    if (req.url.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-trinity'] !== '1' && !req.headers.authorization?.startsWith('Bearer ')) {
      reply.code(403).send({ error: 'Missing request header', code: 'CSRF' });
    }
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
  await app.register(dockerRoutes);
  await app.register(terminalRoutes);
  await app.register(dashboardRoutes);
  await app.register(systemRoutes);
  await app.register(notifyRoutes);
  await app.register(integrationRoutes);
  await app.register(monitorRoutes);
  await app.register(metricsRoutes);
  await app.register(automationRoutes);
  await app.register(backupRoutes);
  await app.register(iconRoutes);
  await app.register(resourceRoutes);
  await app.register(hostRoutes);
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

async function main() {
  log.logo(config.version);
  const adminPassword = await ensureAdmin();
  seedBoards();

  const rows: [string, string][] = [];
  try {
    const [v, info] = await Promise.all([docker.version(), docker.info()]);
    watchDockerEvents();
    watchContainers();
    startLogWatch();
    scheduleUpdateChecks();
    const selfId = await detectSelf();
    if (selfId) rows.push(['self', c.dim(`container ${selfId.slice(0, 12)} · protected from stop/down`)]);
    const mount = await checkStacksMount();
    if (mount.reason === 'mismatch') {
      rows.push(['stacks', c.red(`MOUNT MISMATCH: host ${mount.source} -> container ${mount.destination}`)]);
      rows.push(['', c.dim(`Fix: mount it at the same path (- ${mount.source}:${mount.source}) and set TRINITY_STACKS_DIR=${mount.source}`)]);
    } else if (mount.reason === 'not-mounted') {
      rows.push(['stacks', c.red(`NOT MOUNTED: ${mount.destination} is not a volume of this container`)]);
      rows.push(['', c.dim(`Fix: add - /your/stacks:/your/stacks and set TRINITY_STACKS_DIR=/your/stacks`)]);
    }
    rows.push(['docker', `${c.white('connected')}  ${c.dim(`engine ${v.Version} · ${info.ContainersRunning}/${info.Containers} containers running`)}`]);
  } catch {
    rows.push(['docker', c.red('not reachable') + c.dim('  mount /var/run/docker.sock')]);
  }
  const { stacks } = await listStacks().catch(() => ({ stacks: [] as unknown[] }));
  rows.push(['stacks', `${c.white(config.stacksDir)}  ${c.dim(`${stacks.length} found`)}`]);
  rows.push(['data', c.white(config.dataDir)]);

  const http = await build();
  await http.listen({ port: config.httpPort, host: config.host });
  rows.push(['http', `${c.white(`:${config.httpPort}`)}  ${c.dim('listening')}`]);

  let https: Awaited<ReturnType<typeof build>> | null = null;
  if (config.httpsPort > 0) {
    try {
      const tls = await loadTls();
      https = await build({ https: { key: tls.key, cert: tls.cert } });
      await https.listen({ port: config.httpsPort, host: config.host });
      const i = tls.info;
      const days = Math.round((i.expires.getTime() - Date.now()) / 86_400_000);
      rows.push(['https', `${c.white(`:${config.httpsPort}`)}  ${c.dim(i.source === 'self-signed' ? 'self-signed certificate' : `certificate ${i.certPath}`)}`]);
      rows.push(['cert', `${c.white(i.names.slice(0, 4).join(', ') + (i.names.length > 4 ? ` +${i.names.length - 4}` : ''))}  ${days < 14 ? c.red(`expires in ${days} days`) : c.dim(`${i.issuer} · ${days} days left`)}`]);
      const srv = https.server as unknown as { setSecureContext(o: object): void };
      watchTls(tls, (t) => srv.setSecureContext({ key: t.key, cert: t.cert }));
    } catch (e) {
      rows.push(['https', c.red(`disabled: ${(e as Error).message}`)]);
    }
  } else rows.push(['https', c.dim('disabled (TRINITY_HTTPS_PORT=0)')]);
  if (config.trustProxy) rows.push(['proxy', c.dim('trusting X-Forwarded-* headers')]);

  log.summary(rows);
  if (adminPassword) printAdmin(adminPassword);
  log.ok('Trinity is ready');

  startMonitors();
  startMetrics();
  startScheduler();
  setInterval(pruneSessions, 3_600_000).unref();
  onJobFailed((j) => notify('tasks', { title: `Task failed: ${j.title}`, body: `Started by ${j.username ?? 'system'}. Open Trinity to see the output.`, link: j.stack ? `/docker/stacks/${j.stack}` : '/docker' }));
  const stop = async () => {
    log.info('Shutting down');
    await Promise.allSettled([http.close(), https?.close()]);
    db.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((e) => { log.error(e); process.exit(1); });

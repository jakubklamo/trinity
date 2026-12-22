import { config } from './config.ts';
import { log, c } from './log.ts';
import { db, pruneAudit } from './db.ts';
import { startVersionCheck } from './system/version.ts';
import { loadTls, watchTls } from './tls.ts';
import { ensureAdmin, printAdmin } from './auth/users.ts';
import { pruneSessions } from './auth/sessions.ts';
import { seedBoards } from './dashboard/routes.ts';
import { startLogWatch } from './docker/logwatch.ts';
import { startScheduler } from './automation/runner.ts';
import { startMetrics } from './metrics/collector.ts';
import { startMonitors } from './monitor/runner.ts';
import { notify } from './notify/notify.ts';
import { startDigest } from './notify/digest.ts';
import { startUps } from './system/ups.ts';
import { onJobFailed } from './jobs.ts';
import { detectSelf, checkStacksMount } from './docker/self.ts';
import { watchContainers } from './docker/watch.ts';
import { scheduleUpdateChecks } from './docker/updates.ts';
import { watchDockerEvents, docker } from './docker/client.ts';
import { listStacks } from './docker/stacks.ts';
import { build } from './app.ts';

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
  startVersionCheck();
  startDigest();
  startUps();
  setInterval(pruneSessions, 3_600_000).unref();
  pruneAudit();
  setInterval(() => pruneAudit(), 86_400_000).unref();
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

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { audit } from '../db.ts';
import { config } from '../config.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth, requireEnvAccess } from '../auth/sessions.ts';
import { docker, bus } from './client.ts';
import { ndjson, textStream } from '../stream.ts';
import {
  hasUpdate, listStacks, getStack, requireFiles, writeAtomic, validateCompose, createStack, removeStackDir, compose, toContainerInfo, stackFolders, pullImages,
  type StackSummary,
} from './stacks.ts';
import { listSnapshots, createSnapshot, deleteSnapshot, readSnapshotFile, restoreSnapshot, getSnapshot, compareSnapshot } from './snapshots.ts';
import { enqueue, listJobs, getJob, cancelJob, clearFinished, follow, summary } from '../jobs.ts';
import { isSelf, runViaHelper } from './self.ts';
import { disconnect, gitFor, gitPull } from './git.ts';
import { refreshLocal } from './updates.ts';
import { scanAfterUpdate } from './scan.ts';

const viewer = { preHandler: requireAuth({ docker: true }) };
const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
const admin = { preHandler: requireAuth({ role: 'admin', docker: true }) };
const who = (req: FastifyRequest) => ({ userId: req.user?.id, username: req.user?.username, ip: req.ip });
const changed = (stack?: string) => bus.emit('event', { type: 'stacks', stack });
const me = (req: FastifyRequest) => ({ id: req.user!.id, username: req.user!.username });

const ACTIONS = ['start', 'stop', 'restart', 'down', 'update', 'pull', 'recreate'] as const;
export type Action = (typeof ACTIONS)[number];
const VERB: Record<Action, string> = { start: 'Start', stop: 'Stop', restart: 'Restart', down: 'Down', update: 'Update', pull: 'Pull', recreate: 'Recreate' };
const SELF_BLOCKED = 'Trinity cannot stop itself. Stop it from the host (docker compose stop) if you really need to.';

async function containerAction(id: string, action: string) {
  if (isSelf(id) && ['stop', 'pause', 'kill'].includes(action)) fail(400, SELF_BLOCKED, 'SELF');
  const c = docker.getContainer(id);
  switch (action) {
    case 'start': return c.start();
    case 'stop': return c.stop();
    case 'restart': return c.restart();
    case 'pause': return c.pause();
    case 'unpause': return c.unpause();
    case 'kill': return c.kill();
    default: fail(400, 'Unknown action');
  }
}

const selfService = (s: StackSummary) => s.containers.find((c) => c.self)?.service;
const touchesSelf = (s: StackSummary, service?: string) => s.self && (!service || service === selfService(s));

/** Validates and queues a compose action; the job re-reads the stack when it actually starts. */
function queueStackAction(req: FastifyRequest, s: StackSummary, action: Action, service?: string) {
  const j = queueAction(s, action, service, me(req));
  audit({ ...who(req), action: `stack.${action}`, target: s.name, detail: service ? { service } : undefined });
  return j;
}

/** Validates and queues a compose action for a user or for the scheduler (no user). */
export function queueAction(s: StackSummary, action: Action, service?: string, user?: { id: number; username: string }) {
  if (touchesSelf(s, service) && (action === 'stop' || action === 'down')) fail(400, SELF_BLOCKED, 'SELF');
  if (!s.composeFile && !['start', 'stop', 'restart'].includes(action)) fail(400, 'This needs the compose file, which Trinity cannot reach.');
  const svc = service ? [service] : [];
  const username = user?.username ?? 'scheduler';
  return enqueue({
    title: `${VERB[action]} ${service ? `${s.name}/${service}` : s.name}`, stack: s.name, user, exclusive: touchesSelf(s, service),
    run: async (out) => {
      let cur = await getStack(s.name);
      try {
        // Stacks whose files we cannot see can still be driven container by container.
        if (!cur.composeFile) {
          for (const c of cur.containers.filter((c) => !service || c.service === service)) {
            out(`${action} ${c.name}\n`);
            await containerAction(c.id, action).catch((e) => out(`  ${(e as Error).message}\n`));
          }
          return 0;
        }
        const viaHelper = touchesSelf(cur, service);
        const run = async (args: string[]) => {
          if (viaHelper && args[0] !== 'pull' && args[0] !== 'build') return runViaHelper(cur, args, out);
          out(`$ docker compose ${args.join(' ')}\n`);
          return compose(cur, args, out);
        };
        switch (action) {
          case 'start': return await run(['up', '-d', '--remove-orphans', ...svc]);
          case 'stop': return await run(['stop', ...svc]);
          case 'restart': return await run(['restart', ...svc]);
          case 'down': return await run(['down', '--remove-orphans']);
          case 'recreate': {
            // what usually unsticks a stack: fresh containers (and networks, for the whole stack)
            if (service) return await run(['up', '-d', '--force-recreate', '--no-deps', service]);
            if (viaHelper) return await run(['up', '-d', '--force-recreate', '--remove-orphans']);
            const code = await run(['down', '--remove-orphans']);
            if (code !== 0) return code;
            return await run(['up', '-d', '--remove-orphans']);
          }
          case 'pull':
          case 'update': {
            if (cur.containers.length) {
              const snap = await createSnapshot(cur, 'auto', `before ${action}`, username);
              out(`Snapshot ${snap.id} saved (${snap.images.length} images pinned)\n`);
            }
            const git = action === 'update' && !service && cur.git?.pullOnUpdate ? gitFor(cur.dir) : undefined;
            if (git) {
              if (!(await gitPull(git, out)).ok) return 1;
              cur = await getStack(s.name);
            }
            const code = await pullImages(cur, service, run);
            if (code !== 0 || action === 'pull') return code;
            const up = await run(['up', '-d', '--remove-orphans', ...svc]);
            if (up === 0) scanAfterUpdate(cur.name);
            return up;
          }
        }
        return 1;
      } finally {
        changed(s.name);
        if (['pull', 'update', 'start', 'recreate'].includes(action)) refreshLocal();
      }
    },
  });
}

export default async function dockerRoutes(app: FastifyInstance) {
  // ---------- overview ----------
  app.get('/api/stacks', viewer, async () => listStacks());
  app.get('/api/stacks/folders', operator, async () => ({ root: config.stacksDir, folders: await stackFolders() }));

  app.get('/api/stacks/:name', viewer, async (req) => {
    const s = await getStack((req.params as { name: string }).name);
    return { ...s, snapshots: listSnapshots(s.name).length };
  });

  app.post('/api/stacks', operator, async (req) => {
    const b = parse(z.object({ name: z.string(), compose: z.string().max(1_000_000), env: z.string().max(1_000_000).optional(), folder: z.string().max(200).optional() }), req.body);
    if (b.env) requireEnvAccess(req);
    const dir = await createStack(b.name, b.compose, b.env, b.folder?.replace(/^\/+|\/+$/g, '') ?? '');
    audit({ ...who(req), action: 'stack.create', target: b.name, detail: { dir } });
    changed(b.name);
    return { ok: true, dir };
  });

  app.delete('/api/stacks/:name', admin, async (req) => {
    const s = await getStack((req.params as { name: string }).name);
    const b = parse(z.object({ confirm: z.string() }), req.body);
    if (b.confirm !== s.name) fail(400, 'Type the stack name to confirm');
    if (!s.managed) fail(400, 'Only stacks in the stacks folder can be deleted');
    if (s.self) fail(400, 'Trinity cannot delete its own stack.', 'SELF');
    const username = req.user!.username;
    const job = enqueue({
      title: `Delete ${s.name}`, stack: s.name, user: me(req),
      run: async (out) => {
        try {
          const cur = await getStack(s.name);
          out('Taking a final snapshot…\n');
          await createSnapshot(cur, 'manual', 'before delete', username);
          const code = await compose(cur, ['down', '--remove-orphans'], out);
          if (code !== 0) return code;
          const git = gitFor(cur.dir);
          await removeStackDir(cur.dir!);
          if (git && !gitFor(join(cur.dir!, '..'))) await disconnect(git); // the stack was the whole repository
          out(`Removed ${cur.dir}\n`);
          return 0;
        } finally { changed(s.name); }
      },
    });
    audit({ ...who(req), action: 'stack.delete', target: s.name });
    return { job: summary(job) };
  });

  // ---------- lifecycle ----------
  app.post('/api/stacks/:name/actions/:action', operator, async (req) => {
    const { name, action } = req.params as { name: string; action: Action };
    if (!ACTIONS.includes(action)) fail(400, 'Unknown action');
    const { service } = parse(z.object({ service: z.string().regex(/^[a-zA-Z0-9_.-]+$/).optional() }).default({}), req.body ?? {});
    const job = queueStackAction(req, await getStack(name), action, service);
    return { job: summary(job) };
  });

  /** Pull (or update) many stacks at once; each one becomes its own job in the queue. */
  app.post('/api/stacks-bulk/:action', operator, async (req) => {
    const { action } = req.params as { action: 'pull' | 'update' };
    if (action !== 'pull' && action !== 'update') fail(400, 'Only pull and update can run on all stacks');
    const { onlyUpdates } = parse(z.object({ onlyUpdates: z.boolean().default(false) }).default({ onlyUpdates: false }), req.body ?? {});
    const { stacks } = await listStacks();
    const targets = stacks.filter((s) => s.composeFile && s.status !== 'inactive' && (!onlyUpdates || hasUpdate(s)));
    // Trinity's own stack last, so its restart does not cut the queue short
    targets.sort((a, b) => Number(a.self) - Number(b.self));
    return { jobs: targets.map((s) => summary(queueStackAction(req, s, action))) };
  });

  // ---------- jobs ----------
  app.get('/api/jobs', operator, async () => listJobs());
  app.get('/api/jobs/:id/stream', operator, async (req, reply) => {
    const j = getJob((req.params as { id: string }).id) ?? fail(404, 'Task not found');
    const out = ndjson(reply);
    const stop = follow(j, (e) => {
      if (e.t === 'out') out.out(e.d);
      else out.end(e.code, { state: e.state });
    });
    reply.raw.on('close', stop);
  });
  app.post('/api/jobs/:id/cancel', operator, async (req) => ({ ok: cancelJob((req.params as { id: string }).id) }));
  app.delete('/api/jobs', operator, async () => { clearFinished(); return { ok: true }; });

  app.get('/api/stacks/:name/logs', viewer, async (req, reply) => {
    const s = await getStack((req.params as { name: string }).name);
    const q = req.query as { tail?: string; timestamps?: string; service?: string };
    const tail = String(Math.min(Number(q.tail) || 300, 5000));
    const { res, signal } = textStream(req, reply);
    const args = ['logs', '--follow', '--no-color', '--tail', tail];
    if (q.timestamps === '1') args.push('--timestamps');
    if (q.service && /^[a-zA-Z0-9_.-]+$/.test(q.service)) args.push(q.service);
    await compose(s, args, (d) => res.write(d), signal).catch(() => undefined);
    res.end();
  });

  // ---------- files ----------
  app.get('/api/stacks/:name/compose', operator, async (req) => {
    const s = await getStack((req.params as { name: string }).name);
    const { dir, file } = requireFiles(s);
    return { file, content: await readFile(join(dir, file), 'utf8'), hasEnv: s.hasEnv };
  });

  app.put('/api/stacks/:name/compose', operator, async (req) => {
    const s = await getStack((req.params as { name: string }).name);
    const { dir, file } = requireFiles(s);
    const { content } = parse(z.object({ content: z.string().max(1_000_000) }), req.body);
    validateCompose(content);
    await createSnapshot(s, 'auto', `before editing ${file}`, req.user!.username);
    await writeAtomic(join(dir, file), content);
    audit({ ...who(req), action: 'stack.edit_compose', target: s.name });
    changed(s.name);
    return { ok: true };
  });

  app.get('/api/stacks/:name/env', operator, async (req) => {
    requireEnvAccess(req);
    const s = await getStack((req.params as { name: string }).name);
    const { dir } = requireFiles(s);
    const p = join(dir, '.env');
    audit({ ...who(req), action: 'stack.read_env', target: s.name });
    return { exists: existsSync(p), content: existsSync(p) ? await readFile(p, 'utf8') : '' };
  });

  app.put('/api/stacks/:name/env', operator, async (req) => {
    requireEnvAccess(req);
    const s = await getStack((req.params as { name: string }).name);
    const { dir } = requireFiles(s);
    const { content } = parse(z.object({ content: z.string().max(1_000_000) }), req.body);
    await createSnapshot(s, 'auto', 'before editing .env', req.user!.username);
    await writeAtomic(join(dir, '.env'), content);
    audit({ ...who(req), action: 'stack.edit_env', target: s.name });
    changed(s.name);
    return { ok: true };
  });

  /** `docker compose config` against the files on disk: catches interpolation and schema errors. */
  app.post('/api/stacks/:name/validate', operator, async (req) => {
    const s = await getStack((req.params as { name: string }).name);
    requireFiles(s);
    let output = '';
    const code = await compose(s, ['config', '--quiet'], (d) => { output += d; });
    return { ok: code === 0, output };
  });

  // ---------- snapshots ----------
  app.get('/api/stacks/:name/snapshots', operator, async (req) => listSnapshots((req.params as { name: string }).name));

  app.post('/api/stacks/:name/snapshots', operator, async (req) => {
    const s = await getStack((req.params as { name: string }).name);
    const { note } = parse(z.object({ note: z.string().max(200).optional() }).default({}), req.body ?? {});
    const snap = await createSnapshot(s, 'manual', note || null, req.user!.username);
    audit({ ...who(req), action: 'snapshot.create', target: s.name, detail: { id: snap.id } });
    return snap;
  });

  app.get('/api/stacks/:name/snapshots/:id/files/:file', operator, async (req) => {
    const { name, id, file } = req.params as { name: string; id: string; file: string };
    if (file === '.env' || file.endsWith('.env')) requireEnvAccess(req);
    return { content: await readSnapshotFile(name, id, file) };
  });

  app.get('/api/stacks/:name/snapshots/:id/compare', operator, async (req) => {
    const { name, id } = req.params as { name: string; id: string };
    const { to } = parse(z.object({ to: z.string().max(60).optional() }), req.query);
    const r = await compareSnapshot(await getStack(name), id, to || undefined);
    const secret = (f: string) => f === '.env' || f.endsWith('.env');
    // the page asks for the password and comes back
    if (r.files.some((f) => secret(f.name)) && (req.query as { env?: string }).env === '1') requireEnvAccess(req);
    else r.files = r.files.map((f) => (secret(f.name) ? { name: f.name, before: null, after: null, secret: true } : f));
    return r;
  });

  app.delete('/api/stacks/:name/snapshots/:id', operator, async (req) => {
    const { name, id } = req.params as { name: string; id: string };
    await deleteSnapshot(name, id);
    audit({ ...who(req), action: 'snapshot.delete', target: name, detail: { id } });
    return { ok: true };
  });

  app.post('/api/stacks/:name/snapshots/:id/restore', operator, async (req) => {
    const { name, id } = req.params as { name: string; id: string };
    const s = await getStack(name);
    getSnapshot(name, id);
    const username = req.user!.username;
    audit({ ...who(req), action: 'snapshot.restore', target: name, detail: { id } });
    const job = enqueue({
      title: `Roll back ${name}`, stack: name, user: me(req), exclusive: s.self,
      run: async (out) => {
        try {
          const cur = await getStack(name);
          const safety = await createSnapshot(cur, 'auto', `before rollback to ${id}`, username);
          out(`Current state saved as ${safety.id}\n`);
          await restoreSnapshot(cur, id, out);
          const fresh = await getStack(name);
          if (fresh.self && fresh.dir && fresh.composeFile) return runViaHelper(fresh, ['up', '-d', '--remove-orphans'], out);
          out('$ docker compose up -d --remove-orphans\n');
          return await compose(fresh, ['up', '-d', '--remove-orphans'], out);
        } finally { changed(name); refreshLocal(); }
      },
    });
    return { job: summary(job) };
  });

  // ---------- containers ----------
  app.get('/api/containers', viewer, async () => (await docker.listContainers({ all: true })).map(toContainerInfo));

  app.get('/api/containers/:id', viewer, async (req) => {
    const i = await docker.getContainer((req.params as { id: string }).id).inspect();
    return {
      id: i.Id, name: i.Name.replace(/^\//, ''), image: i.Config.Image, imageId: i.Image, created: i.Created,
      state: i.State, restartPolicy: i.HostConfig.RestartPolicy, labels: i.Config.Labels,
      mounts: i.Mounts.map((m) => ({ type: m.Type, source: m.Source, destination: m.Destination, rw: m.RW })),
      networks: Object.entries(i.NetworkSettings.Networks ?? {}).map(([n, v]) => ({ name: n, ip: v.IPAddress })),
      ports: i.NetworkSettings.Ports, cmd: i.Config.Cmd, entrypoint: i.Config.Entrypoint, tty: i.Config.Tty,
      self: isSelf(i.Id),
    };
  });

  app.get('/api/containers/:id/stats', viewer, async (req) => {
    const st = await docker.getContainer((req.params as { id: string }).id).stats({ stream: false });
    const cpuDelta = st.cpu_stats.cpu_usage.total_usage - st.precpu_stats.cpu_usage.total_usage;
    const sysDelta = (st.cpu_stats.system_cpu_usage ?? 0) - (st.precpu_stats.system_cpu_usage ?? 0);
    const cpus = st.cpu_stats.online_cpus || st.cpu_stats.cpu_usage.percpu_usage?.length || 1;
    const cache = (st.memory_stats.stats as Record<string, number> | undefined)?.inactive_file ?? 0;
    let rx = 0, tx = 0;
    for (const n of Object.values(st.networks ?? {})) { rx += n.rx_bytes; tx += n.tx_bytes; }
    return {
      cpu: sysDelta > 0 ? (cpuDelta / sysDelta) * cpus * 100 : 0,
      memory: { used: (st.memory_stats.usage ?? 0) - cache, limit: st.memory_stats.limit ?? 0 },
      network: { rx, tx },
    };
  });

  app.post('/api/containers/:id/actions/:action', operator, async (req) => {
    const { id, action } = req.params as { id: string; action: string };
    await containerAction(id, action);
    const name = (await docker.getContainer(id).inspect().catch(() => null))?.Name?.replace(/^\//, '');
    audit({ ...who(req), action: `container.${action}`, target: name ?? id });
    changed();
    return { ok: true };
  });

  app.get('/api/containers/:id/logs', viewer, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { tail?: string; timestamps?: string };
    const c = docker.getContainer(id);
    const info = await c.inspect();
    const { res, signal } = textStream(req, reply);
    const stream = (await c.logs({ follow: true, stdout: true, stderr: true, tail: Math.min(Number(q.tail) || 300, 5000), timestamps: q.timestamps === '1' })) as unknown as NodeJS.ReadableStream & { destroy(): void };
    signal.addEventListener('abort', () => stream.destroy());
    if (info.Config.Tty) stream.pipe(res);
    else {
      const out = new PassThrough();
      docker.modem.demuxStream(stream, out, out);
      out.pipe(res);
      stream.on('end', () => res.end());
    }
  });

  // ---------- docker host ----------
  app.get('/api/docker/info', viewer, async () => {
    const [info, version] = await Promise.all([docker.info(), docker.version()]);
    return {
      version: version.Version, apiVersion: version.ApiVersion, os: info.OperatingSystem, kernel: info.KernelVersion,
      arch: info.Architecture, cpus: info.NCPU, memory: info.MemTotal, name: info.Name,
      containers: { total: info.Containers, running: info.ContainersRunning, paused: info.ContainersPaused, stopped: info.ContainersStopped },
      images: info.Images, storageDriver: info.Driver,
      // whether Docker can enforce memory / CPU limits here (the kernel's cgroup controllers)
      limits: { memory: info.MemoryLimit !== false, cpu: info.CpuCfsQuota !== false, swap: info.SwapLimit !== false, cgroup: info.CgroupVersion ?? '', os: info.OperatingSystem ?? '' },
    };
  });

  app.post('/api/docker/prune-images', admin, async (req) => {
    audit({ ...who(req), action: 'docker.prune_images' });
    const job = enqueue({
      title: 'Prune dangling images', user: me(req),
      // dangling only; snapshot tags keep pinned images alive
      run: (out) => new Promise((resolve) => {
        const p = spawn('docker', ['image', 'prune', '-f']);
        p.stdout.on('data', (d: Buffer) => out(d.toString()));
        p.stderr.on('data', (d: Buffer) => out(d.toString()));
        p.on('close', (code) => resolve(code ?? 1));
        p.on('error', (e) => { out(e.message); resolve(1); });
      }),
    });
    return { job: summary(job) };
  });
}

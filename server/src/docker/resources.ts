// Everything Docker beyond stacks: images, volumes, networks, disk usage, prune, events, and the network map.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import { audit } from '../db.ts';
import { http } from '../http.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { docker, bus, recentEvents } from './client.ts';
import { enqueue, summary } from '../jobs.ts';
import { selfContainerId } from './self.ts';
import { listStacks, normalizeProject } from './stacks.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import YAML from 'yaml';

const viewer = { preHandler: requireAuth({ docker: true }) };
const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
const admin = { preHandler: requireAuth({ role: 'admin', docker: true }) };
const me = (req: FastifyRequest) => ({ id: req.user!.id, username: req.user!.username });
const who = (req: FastifyRequest) => ({ userId: req.user!.id, username: req.user!.username, ip: req.ip });
const changed = () => bus.emit('event', { type: 'resources' });
const msg = (e: unknown) => ((e as { json?: { message?: string } }).json?.message ?? (e as Error).message);

/** Runs a docker CLI command as a queued task so its output is visible. */
type Step = string[] | ((out: (s: string) => void) => Promise<number>);
function cliJob(req: FastifyRequest, title: string, args: Step[]) {
  return enqueue({
    title, user: me(req),
    run: async (out) => {
      let code = 0;
      for (const a of args) {
        if (typeof a === 'function') { code = await a(out); if (code !== 0) break; continue; }
        out(`$ docker ${a.join(' ')}\n`);
        code = await new Promise<number>((resolve) => {
          const p = spawn('docker', a);
          p.stdout.on('data', (d: Buffer) => out(d.toString()));
          p.stderr.on('data', (d: Buffer) => out(d.toString()));
          p.on('close', (c) => resolve(c ?? 1));
          p.on('error', (e) => { out(`${e.message}\n`); resolve(1); });
        });
        if (code !== 0) break;
      }
      changed();
      return code;
    },
  });
}

async function selfInfo() {
  const id = selfContainerId();
  if (!id) return null;
  return docker.getContainer(id).inspect().catch(() => null);
}

/** "nginx" and "docker.io/library/nginx:latest" are the same image. */
export function normRef(ref: string) {
  let r = ref.trim().replace(/^docker\.io\//, '').replace(/^index\.docker\.io\//, '').replace(/^library\//, '');
  if (!r.includes('@') && !/:[^/]+$/.test(r)) r += ':latest';
  return r;
}

/** Image references in the compose files of every stack Trinity can read (also stopped ones). */
async function stackImageRefs() {
  const refs = new Map<string, Set<string>>();
  const add = (ref: string, stack: string) => { const k = normRef(ref); if (!refs.has(k)) refs.set(k, new Set()); refs.get(k)!.add(stack); };
  const { stacks } = await listStacks().catch(() => ({ stacks: [] as Awaited<ReturnType<typeof listStacks>>['stacks'] }));
  for (const st of stacks) {
    for (const c of st.containers) add(c.image, st.name);
    if (!st.dir || !st.composeFile) continue;
    try {
      const doc = YAML.parse(await readFile(join(st.dir, st.composeFile), 'utf8')) as { name?: string; services?: Record<string, { image?: string; build?: unknown }> };
      const project = normalizeProject(doc?.name ?? st.name);
      for (const [svc, def] of Object.entries(doc?.services ?? {})) {
        if (typeof def?.image === 'string' && !def.image.includes('${')) add(def.image, st.name);
        else if (def?.build) add(`${project}-${svc}`, st.name);
      }
    } catch { /* unreadable compose file: its containers above still count */ }
  }
  return refs;
}

export interface ImageUse {
  id: string; tags: string[]; digests: string[]; size: number; created: number; dangling: boolean;
  containers: { name: string; state: string }[];
  /** stacks whose compose file names this image (also stopped stacks) */
  stacks: string[];
  /** rollback point for this stack */
  snapshotOf?: string;
  self: boolean;
  /** daemon's own count of containers using it */
  refCount: number;
  source?: string;
}

/** Everything that keeps an image needed, checked several independent ways. */
export async function imageUsage(): Promise<ImageUse[]> {
  const [images, containers, df, refs, self] = await Promise.all([
    docker.listImages({ all: false }), docker.listContainers({ all: true }),
    docker.df().catch(() => null) as Promise<{ Images?: { Id: string; Containers: number }[] } | null>,
    stackImageRefs(), selfInfo(),
  ]);
  const dfCount = new Map((df?.Images ?? []).map((i) => [i.Id, i.Containers]));
  return images.map((i) => {
    const tags = (i.RepoTags ?? []).filter((t) => t !== '<none>:<none>');
    const names = new Set([...tags.map(normRef), ...(i.RepoDigests ?? []).map(normRef)]);
    const users = containers.filter((c) => c.ImageID === i.Id || c.Image === i.Id || names.has(normRef(c.Image)));
    const stacks = new Set<string>();
    for (const n of names) for (const st of refs.get(n) ?? []) stacks.add(st);
    const snap = tags.find((t) => t.startsWith('trinity-snapshot/'));
    const labels = i.Labels ?? {};
    return {
      id: i.Id, tags, digests: i.RepoDigests ?? [], size: i.Size, created: i.Created * 1000, dangling: !tags.length,
      containers: users.map((c) => ({ name: c.Names[0]?.replace(/^\//, '') ?? c.Id.slice(0, 12), state: c.State })),
      stacks: [...stacks], snapshotOf: snap ? snap.slice('trinity-snapshot/'.length).split(':')[0] : undefined,
      self: !!self && (self.Image === i.Id || users.some((c) => c.Id === self.Id)),
      refCount: Math.max(dfCount.get(i.Id) ?? 0, i.Containers > 0 ? i.Containers : 0, users.length),
      source: labels['org.opencontainers.image.source'] ?? labels['org.opencontainers.image.url'] ?? (labels['com.docker.compose.project'] ? `built by stack ${labels['com.docker.compose.project']}` : undefined),
    };
  }).sort((a, b) => b.created - a.created);
}
const isNeeded = (i: ImageUse) => i.self || i.refCount > 0 || i.containers.length > 0 || i.stacks.length > 0 || !!i.snapshotOf;

export default async function resourceRoutes(app: FastifyInstance) {
  // ---------- images ----------
  app.get('/api/resources/images', viewer, async () => imageUsage());

  // ---------- Docker Hub search ----------
  app.get('/api/resources/hub/search', viewer, async (req) => {
    const { q } = parse(z.object({ q: z.string().min(2).max(100) }), req.query);
    const r = await http(`https://hub.docker.com/v2/search/repositories/?query=${encodeURIComponent(q)}&page_size=20`, { timeout: 8000 }).catch((e: Error) => fail(502, `Docker Hub not reachable: ${e.message}`));
    if (r.status !== 200) fail(502, `Docker Hub answered ${r.status}`);
    return r.json<{ results: { repo_name: string; short_description: string; star_count: number; pull_count: number; is_official: boolean }[] }>().results
      .map((x) => ({ name: x.repo_name, description: x.short_description, stars: x.star_count, pulls: x.pull_count, official: x.is_official }));
  });
  app.get('/api/resources/hub/tags', viewer, async (req) => {
    const { repo } = parse(z.object({ repo: z.string().regex(/^[\w.-]+(\/[\w.-]+)?$/) }), req.query);
    const path = repo.includes('/') ? repo : `library/${repo}`;
    const r = await http(`https://hub.docker.com/v2/repositories/${path}/tags?page_size=25&ordering=last_updated`, { timeout: 8000 }).catch((e: Error) => fail(502, `Docker Hub not reachable: ${e.message}`));
    if (r.status !== 200) fail(502, `Docker Hub answered ${r.status}`);
    return r.json<{ results: { name: string; last_updated: string; full_size: number }[] }>().results.map((t) => ({ name: t.name, updated: t.last_updated, size: t.full_size }));
  });

  app.post('/api/resources/images/pull', operator, async (req) => {
    const { image } = parse(z.object({ image: z.string().regex(/^[\w./:@-]{1,300}$/, 'Image name like nginx:alpine or ghcr.io/owner/app:tag') }), req.body);
    audit({ ...who(req), action: 'image.pull', target: image });
    return { job: summary(cliJob(req, `Pull ${image}`, [['pull', image]])) };
  });

  app.delete('/api/resources/images/:id', operator, async (req) => {
    const { id } = req.params as { id: string };
    // never forced: an image any container uses (running or stopped) can not go
    const img = (await imageUsage()).find((i) => i.id === id) ?? fail(404, 'Image not found');
    if (img.self) fail(400, 'This is the image Trinity runs from');
    if (img.containers.length || img.refCount) fail(409, `In use by ${img.containers.map((c) => c.name).join(', ') || `${img.refCount} container(s)`}. Remove those containers first.`);
    try {
      // one tag at a time, so an image with several names never needs force
      if (img.tags.length) for (const t of img.tags) await docker.getImage(t).remove();
      else await docker.getImage(id).remove();
    } catch (e) { fail(409, msg(e)); }
    audit({ ...who(req), action: 'image.remove', target: id.slice(0, 19) });
    changed();
    return { ok: true };
  });

  app.post('/api/resources/images/prune', operator, async (req) => {
    const { all } = parse(z.object({ all: z.boolean().default(false) }), req.body ?? {});
    audit({ ...who(req), action: 'image.prune', detail: { all } });
    if (!all) return { job: summary(cliJob(req, 'Remove dangling images', [['image', 'prune', '-f']])) };
    // not `docker image prune -a`: that would also take images of stopped stacks and snapshot rollbacks
    return { job: summary(cliJob(req, 'Remove unused images', [removeUnusedImages])) };
  });
  async function removeUnusedImages(out: (s: string) => void) {
        out('Removing images no container, stack or snapshot needs\n');
        const list = (await imageUsage()).filter((i) => !isNeeded(i));
        if (!list.length) out('Nothing to remove: every image is used by a container, a stack or a snapshot.\n');
        let freed = 0;
        for (const i of list) {
          const name = i.tags[0] ?? i.id.slice(7, 19);
          try {
            if (i.tags.length) for (const t of i.tags) await docker.getImage(t).remove();
            else await docker.getImage(i.id).remove();
            freed += i.size; out(`removed  ${name}\n`);
          } catch (e) { out(`kept     ${name}: ${msg(e)}\n`); }
        }
        out(`Freed about ${(freed / 1e9).toFixed(2)} GB\n\n`);
        changed();
        return 0;
  }

  // ---------- volumes ----------
  app.get('/api/resources/volumes', viewer, async () => {
    const [vols, df, containers] = await Promise.all([docker.listVolumes(), docker.df().catch(() => null), docker.listContainers({ all: true })]);
    const sizes = new Map<string, { size: number; refs: number }>(((df as { Volumes?: { Name: string; UsageData?: { Size: number; RefCount: number } }[] } | null)?.Volumes ?? [])
      .map((v) => [v.Name, { size: v.UsageData?.Size ?? -1, refs: v.UsageData?.RefCount ?? 0 }]));
    return (vols.Volumes ?? []).map((v) => ({
      name: v.Name, driver: v.Driver, mountpoint: v.Mountpoint, created: (v as { CreatedAt?: string }).CreatedAt,
      project: v.Labels?.['com.docker.compose.project'], size: sizes.get(v.Name)?.size ?? -1,
      containers: containers.filter((c) => c.Mounts?.some((m) => m.Name === v.Name)).map((c) => c.Names[0]?.replace(/^\//, '')),
      anonymous: /^[0-9a-f]{64}$/.test(v.Name),
    })).sort((a, b) => a.name.localeCompare(b.name));
  });

  app.post('/api/resources/volumes', operator, async (req) => {
    const b = parse(z.object({ name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/), driver: z.string().max(60).default('local') }), req.body);
    try { await docker.createVolume({ Name: b.name, Driver: b.driver }); } catch (e) { fail(409, msg(e)); }
    audit({ ...who(req), action: 'volume.create', target: b.name });
    changed();
    return { ok: true };
  });

  app.delete('/api/resources/volumes/:name', admin, async (req) => {
    const { name } = req.params as { name: string };
    const self = await selfInfo();
    if (self?.Mounts.some((m) => m.Name === name)) fail(400, 'Trinity uses this volume');
    try { await docker.getVolume(name).remove(); } catch (e) { fail(409, msg(e)); }
    audit({ ...who(req), action: 'volume.remove', target: name });
    changed();
    return { ok: true };
  });

  app.post('/api/resources/volumes/prune', admin, async (req) => {
    const { all } = parse(z.object({ all: z.boolean().default(false) }), req.body ?? {});
    audit({ ...who(req), action: 'volume.prune', detail: { all } });
    return { job: summary(cliJob(req, all ? 'Remove all unused volumes' : 'Remove unused anonymous volumes', [['volume', 'prune', '-f', ...(all ? ['-a'] : [])]])) };
  });

  // ---------- networks ----------
  async function networks() {
    const list = await docker.listNetworks();
    return Promise.all(list.map(async (n) => {
      const i = await docker.getNetwork(n.Id).inspect().catch(() => n) as typeof n & { Containers?: Record<string, { Name: string; IPv4Address: string }> };
      const cfg = i.IPAM?.Config?.[0] as { Subnet?: string; Gateway?: string } | undefined;
      return {
        id: n.Id, name: n.Name, driver: n.Driver, scope: n.Scope, internal: !!n.Internal, attachable: !!(n as { Attachable?: boolean }).Attachable,
        subnet: cfg?.Subnet, gateway: cfg?.Gateway, project: n.Labels?.['com.docker.compose.project'],
        builtin: ['bridge', 'host', 'none'].includes(n.Name),
        containers: Object.entries(i.Containers ?? {}).map(([id, c]) => ({ id, name: c.Name, ip: c.IPv4Address?.split('/')[0] })),
      };
    }));
  }
  app.get('/api/resources/networks', viewer, async () => (await networks()).sort((a, b) => Number(b.builtin) - Number(a.builtin) || a.name.localeCompare(b.name)));

  app.post('/api/resources/networks', operator, async (req) => {
    const b = parse(z.object({ name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/), driver: z.enum(['bridge', 'macvlan', 'ipvlan', 'overlay']).default('bridge'), subnet: z.string().max(50).optional(), gateway: z.string().max(50).optional(), internal: z.boolean().default(false), parent: z.string().max(40).optional() }), req.body);
    try {
      await docker.createNetwork({
        Name: b.name, Driver: b.driver, Internal: b.internal, Attachable: true,
        ...(b.subnet ? { IPAM: { Driver: 'default', Config: [{ Subnet: b.subnet, ...(b.gateway ? { Gateway: b.gateway } : {}) }] } } : {}),
        ...(b.parent ? { Options: { parent: b.parent } } : {}),
      });
    } catch (e) { fail(409, msg(e)); }
    audit({ ...who(req), action: 'network.create', target: b.name });
    changed();
    return { ok: true };
  });

  app.delete('/api/resources/networks/:id', operator, async (req) => {
    const { id } = req.params as { id: string };
    const self = await selfInfo();
    if (self && Object.values(self.NetworkSettings.Networks ?? {}).some((n) => n.NetworkID === id)) fail(400, 'Trinity is connected to this network');
    try { await docker.getNetwork(id).remove(); } catch (e) { fail(409, msg(e)); }
    audit({ ...who(req), action: 'network.remove', target: id.slice(0, 12) });
    changed();
    return { ok: true };
  });

  app.post('/api/resources/networks/:id/:op', operator, async (req) => {
    const { id, op } = req.params as { id: string; op: string };
    if (op !== 'connect' && op !== 'disconnect') fail(404, 'Unknown operation');
    const { container } = parse(z.object({ container: z.string().min(1).max(200) }), req.body);
    if (op === 'disconnect' && selfContainerId() && (container === selfContainerId() || selfContainerId()!.startsWith(container))) fail(400, 'Trinity cannot disconnect itself');
    try {
      const n = docker.getNetwork(id);
      if (op === 'connect') await n.connect({ Container: container }); else await n.disconnect({ Container: container, Force: true });
    } catch (e) { fail(409, msg(e)); }
    audit({ ...who(req), action: `network.${op}`, target: id.slice(0, 12), detail: { container } });
    changed();
    return { ok: true };
  });

  app.post('/api/resources/networks/prune', operator, async (req) => {
    audit({ ...who(req), action: 'network.prune' });
    return { job: summary(cliJob(req, 'Remove unused networks', [['network', 'prune', '-f']])) };
  });

  // ---------- disk usage, system prune, events ----------
  app.get('/api/resources/df', viewer, async () => {
    const d = await docker.df() as {
      LayersSize?: number;
      Images?: { Size: number; SharedSize: number; Containers: number }[];
      Containers?: { SizeRw?: number; State: string }[];
      Volumes?: { UsageData?: { Size: number; RefCount: number } }[];
      BuildCache?: { Size: number; InUse: boolean }[];
    };
    const imgs = d.Images ?? [], cts = d.Containers ?? [], vols = d.Volumes ?? [], cache = d.BuildCache ?? [];
    return {
      images: { count: imgs.length, size: d.LayersSize ?? imgs.reduce((n, i) => n + i.Size, 0), reclaimable: imgs.filter((i) => !i.Containers).reduce((n, i) => n + i.Size - (i.SharedSize > 0 ? i.SharedSize : 0), 0) },
      containers: { count: cts.length, size: cts.reduce((n, c) => n + (c.SizeRw ?? 0), 0), reclaimable: cts.filter((c) => c.State !== 'running').reduce((n, c) => n + (c.SizeRw ?? 0), 0) },
      volumes: { count: vols.length, size: vols.reduce((n, v) => n + Math.max(0, v.UsageData?.Size ?? 0), 0), reclaimable: vols.filter((v) => !v.UsageData?.RefCount).reduce((n, v) => n + Math.max(0, v.UsageData?.Size ?? 0), 0) },
      buildCache: { count: cache.length, size: cache.reduce((n, c) => n + c.Size, 0), reclaimable: cache.filter((c) => !c.InUse).reduce((n, c) => n + c.Size, 0) },
    };
  });

  app.post('/api/resources/prune', admin, async (req) => {
    const b = parse(z.object({ containers: z.boolean().default(false), images: z.enum(['none', 'dangling', 'all']).default('none'), volumes: z.boolean().default(false), networks: z.boolean().default(false), buildCache: z.boolean().default(false) }), req.body);
    const steps: Step[] = [];
    if (b.containers) steps.push(['container', 'prune', '-f']);
    if (b.images !== 'none') steps.push(['image', 'prune', '-f']);
    if (b.images === 'all') steps.push(removeUnusedImages);
    if (b.networks) steps.push(['network', 'prune', '-f']);
    if (b.volumes) steps.push(['volume', 'prune', '-f']);
    if (b.buildCache) steps.push(['builder', 'prune', '-f']);
    if (!steps.length) fail(400, 'Choose what to clean up');
    audit({ ...who(req), action: 'system.prune', detail: b });
    return { job: summary(cliJob(req, 'Clean up Docker', steps)) };
  });

  app.get('/api/resources/events', viewer, async () => recentEvents());

  /** Containers, the networks they share and the ports they publish: the data behind the network map. */
  app.get('/api/resources/map', viewer, async () => {
    const [nets, containers] = await Promise.all([networks(), docker.listContainers({ all: true })]);
    return {
      networks: nets.filter((n) => n.name !== 'none').map(({ containers: _c, ...n }) => n),
      containers: containers.map((c) => ({
        id: c.Id, name: c.Names[0]?.replace(/^\//, ''), state: c.State, image: c.Image,
        project: c.Labels?.['com.docker.compose.project'], service: c.Labels?.['com.docker.compose.service'],
        self: c.Id === selfContainerId(),
        networks: Object.entries(c.NetworkSettings?.Networks ?? {}).map(([name, n]) => ({ id: n.NetworkID, name, ip: n.IPAddress })),
        ports: [...new Map((c.Ports ?? []).filter((p) => p.PublicPort).map((p) => [`${p.PublicPort}/${p.Type}`, { public: p.PublicPort, private: p.PrivatePort, type: p.Type }])).values()],
      })),
    };
  });
}

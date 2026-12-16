// Memory / CPU limits per service, written into the stack's compose file (so they survive updates) and
// applied by recreating just that service.
import type { FastifyInstance } from 'fastify';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import YAML from 'yaml';
import { audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { enqueue, summary } from '../jobs.ts';
import { docker, bus } from './client.ts';
import { getStack, requireFiles, writeAtomic, compose, validateCompose } from './stacks.ts';
import { createSnapshot } from './snapshots.ts';
import { isSelf } from './self.ts';

const MEM = /^\d+(\.\d+)?\s*[kmg]i?b?$/i;
const toBytes = (s: string) => { const m = /^([\d.]+)\s*([kmg])/i.exec(s.trim()); return m ? Math.round(Number(m[1]) * 1024 ** ' kmg'.indexOf(m[2].toLowerCase())) : 0; };

async function locate(id: string) {
  const info = await docker.getContainer(id).inspect().catch(() => fail(404, 'Container not found'));
  const project = info.Config.Labels?.['com.docker.compose.project'];
  const service = info.Config.Labels?.['com.docker.compose.service'];
  return { info, project, service };
}

export default async function limitRoutes(app: FastifyInstance) {
  app.get('/api/containers/:id/limits', { preHandler: requireAuth({ docker: true }) }, async (req) => {
    const { info, project, service } = await locate((req.params as { id: string }).id);
    let inCompose: { memory: string | null; cpus: number | null } | null = null;
    if (project && service) {
      const s = await getStack(project).catch(() => null);
      if (s?.dir && s.composeFile) {
        const doc = YAML.parse(await readFile(join(s.dir, s.composeFile), 'utf8')) as { services?: Record<string, { mem_limit?: string | number; cpus?: number | string; deploy?: { resources?: { limits?: { memory?: string; cpus?: string | number } } } }> };
        const svc = doc?.services?.[service];
        if (svc) inCompose = { memory: String(svc.deploy?.resources?.limits?.memory ?? svc.mem_limit ?? '') || null, cpus: Number(svc.deploy?.resources?.limits?.cpus ?? svc.cpus ?? 0) || null };
      }
    }
    // the kernel must offer memory / CPU cgroups, or Docker ignores limits (often off on Raspberry Pi)
    const d = await docker.info().catch(() => null) as { NCPU?: number; MemTotal?: number; MemoryLimit?: boolean; SwapLimit?: boolean; CpuCfsQuota?: boolean; CgroupVersion?: string; OperatingSystem?: string } | null;
    return {
      support: { memory: d?.MemoryLimit !== false, cpu: d?.CpuCfsQuota !== false, swap: d?.SwapLimit !== false, cgroup: d?.CgroupVersion ?? '', os: d?.OperatingSystem ?? '' },
      host: { cpus: d?.NCPU ?? null, memory: d?.MemTotal ?? null },
      project, service, editable: !!inCompose, self: isSelf(info.Id),
      running: { memory: info.HostConfig.Memory || null, cpus: info.HostConfig.NanoCpus ? info.HostConfig.NanoCpus / 1e9 : null },
      inCompose,
    };
  });

  app.post('/api/containers/:id/limits', { preHandler: requireAuth({ role: 'operator', docker: true }) }, async (req) => {
    const b = parse(z.object({
      memory: z.string().regex(MEM, 'Memory like 512m or 2g').nullable(), cpus: z.number().min(0.05).max(512).nullable(), apply: z.boolean().default(true),
    }), req.body);
    const { info, project, service } = await locate((req.params as { id: string }).id);
    if (!project || !service) fail(400, 'Limits can only be saved for containers of a compose stack');
    if (b.memory && toBytes(b.memory) < 6 * 1024 * 1024) fail(400, 'Docker needs at least 6 MB of memory');
    const host = await docker.info().catch(() => null) as { NCPU?: number; MemTotal?: number } | null;
    if (b.cpus && host?.NCPU && b.cpus > host.NCPU) fail(400, `This server has ${host.NCPU} CPU cores, so the limit can be at most ${host.NCPU}`);
    if (b.memory && host?.MemTotal && toBytes(b.memory) > host.MemTotal) fail(400, `This server has ${Math.floor(host.MemTotal / 1024 ** 2)} MB of memory, so the limit cannot be higher`);
    const s = await getStack(project!);
    const { dir, file } = requireFiles(s);
    const path = join(dir, file);
    const doc = YAML.parseDocument(await readFile(path, 'utf8'));
    if (!doc.hasIn(['services', service!])) fail(400, `Service ${service} is not in ${file}`);
    // keep whichever style the file already uses; deploy.resources.limits wins when present
    const deploy = doc.hasIn(['services', service!, 'deploy', 'resources', 'limits']);
    const set = (key: 'memory' | 'cpus', v: string | number | null) => {
      const at = deploy ? ['services', service!, 'deploy', 'resources', 'limits', key] : ['services', service!, key === 'memory' ? 'mem_limit' : 'cpus'];
      if (v === null) doc.deleteIn(at); else doc.setIn(at, key === 'cpus' && deploy ? String(v) : v);
    };
    set('memory', b.memory ? b.memory.replace(/\s+/g, '').toLowerCase() : null);
    set('cpus', b.cpus);
    const content = doc.toString();
    validateCompose(content);
    await createSnapshot(s, 'auto', `before changing limits of ${service}`, req.user!.username);
    await writeAtomic(path, content);
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'container.limits', target: `${project}/${service}`, detail: { memory: b.memory, cpus: b.cpus } });
    bus.emit('event', { type: 'stacks', stack: project });
    if (!b.apply) return { ok: true };
    if (isSelf(info.Id)) return { ok: true, note: 'Saved. Trinity applies limits to itself on its next restart or update.' };
    const job = enqueue({
      title: `Apply limits to ${service}`, stack: project, user: { id: req.user!.id, username: req.user!.username },
      run: async (out) => { const cur = await getStack(project!); out(`$ docker compose up -d ${service}\n`); return compose(cur, ['up', '-d', service!], out); },
    });
    return { ok: true, job: summary(job) };
  });
}

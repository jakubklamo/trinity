// Image vulnerability scans with Trivy, run as a throwaway container next to Trinity.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import { db, settings, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { requireAuth } from '../auth/sessions.ts';
import { enqueue, summary } from '../jobs.ts';
import { notify } from '../notify/notify.ts';
import { docker, bus } from './client.ts';
import { selfContainerId } from './self.ts';
import { getStack } from './stacks.ts';

const TRIVY = 'aquasec/trivy:latest';
const SEV = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'] as const;
type Sev = typeof SEV[number];
export interface Vuln { id: string; pkg: string; installed: string; fixed?: string; severity: Sev; title?: string }
interface ScanSettings { afterUpdate: boolean; notifyAt: 'CRITICAL' | 'HIGH' | 'off' }
const getSettings = () => settings.get<ScanSettings>('image_scan', { afterUpdate: false, notifyAt: 'CRITICAL' });

/** Host path of the Docker socket (Trinity may see it under another path than the daemon). */
async function socketOnHost() {
  const id = selfContainerId();
  if (!id) return '/var/run/docker.sock';
  const me = await docker.getContainer(id).inspect().catch(() => null);
  return me?.Mounts?.find((m) => m.Destination === '/var/run/docker.sock')?.Source ?? '/var/run/docker.sock';
}

function run(args: string[], out: (s: string) => void, signal?: AbortSignal, name?: string) {
  return new Promise<{ code: number; stdout: string }>((resolve) => {
    let stdout = '';
    const p = spawn('docker', args);
    // stopping the CLI is not enough: remove the Trivy container itself
    const stop = () => { if (name) spawn('docker', ['rm', '-f', name]).on('error', () => {}); p.kill(); };
    signal?.addEventListener('abort', stop, { once: true });
    p.on('close', () => signal?.removeEventListener('abort', stop));
    p.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    p.stderr.on('data', (d: Buffer) => out(d.toString()));
    p.on('close', (c) => resolve({ code: c ?? 1, stdout }));
    p.on('error', (e) => { out(`${e.message}\n`); resolve({ code: 1, stdout }); });
  });
}

/** Scans one image (by id) and stores the result. */
export async function scanImage(imageId: string, ref: string, out: (s: string) => void, signal?: AbortSignal) {
  const sock = await socketOnHost();
  out(`Scanning ${ref}…\n`);
  const name = `trinity-trivy-${Date.now().toString(36)}`;
  const r = await run(['run', '--rm', '--name', name, '--label', 'trinity.helper=true', '-v', `${sock}:/var/run/docker.sock:ro`, '-v', 'trinity-trivy-cache:/root/.cache/',
    TRIVY, 'image', '--quiet', '--format', 'json', '--scanners', 'vuln', '--timeout', '15m', imageId], out, signal, name);
  // a stopped scan keeps the previous result
  if (signal?.aborted) return { counts: null, error: 'stopped', fixable: 0 };
  const counts: Record<Sev, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, UNKNOWN: 0 };
  let vulns: Vuln[] = [];
  let error: string | null = null;
  try {
    if (r.code !== 0) throw new Error(`Trivy exited with ${r.code}`);
    const json = JSON.parse(r.stdout) as { Results?: { Vulnerabilities?: { VulnerabilityID: string; PkgName: string; InstalledVersion: string; FixedVersion?: string; Severity: string; Title?: string }[] }[] };
    const seen = new Set<string>();
    for (const res of json.Results ?? []) for (const v of res.Vulnerabilities ?? []) {
      const k = `${v.VulnerabilityID}|${v.PkgName}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const sev = (SEV.includes(v.Severity as Sev) ? v.Severity : 'UNKNOWN') as Sev;
      counts[sev]++;
      vulns.push({ id: v.VulnerabilityID, pkg: v.PkgName, installed: v.InstalledVersion, fixed: v.FixedVersion || undefined, severity: sev, title: v.Title?.slice(0, 200) });
    }
    vulns = vulns.sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity) || Number(!!b.fixed) - Number(!!a.fixed)).slice(0, 500);
    out(`  ${SEV.map((s) => `${counts[s]} ${s.toLowerCase()}`).join(', ')}\n`);
  } catch (e) { error = (e as Error).message; out(`  failed: ${error}\n`); }
  db.prepare('INSERT OR REPLACE INTO image_scans (image_id, ref, scanned_at, counts, vulns, error) VALUES (?, ?, ?, ?, ?, ?)')
    .run(imageId, ref, Date.now(), JSON.stringify(counts), JSON.stringify(vulns), error);
  bus.emit('event', { type: 'resources' });
  return { counts, error, fixable: vulns.filter((v) => v.fixed).length };
}

/** Images of running containers, or the given ones. */
async function targets(ids?: string[]) {
  const [images, containers] = await Promise.all([docker.listImages(), docker.listContainers({ all: true })]);
  const used = new Set(containers.map((c) => c.ImageID));
  return images.filter((i) => (ids ? ids.includes(i.Id) : used.has(i.Id)) && !(i.RepoTags ?? []).some((t) => t.startsWith('trinity-snapshot/')))
    .map((i) => ({ id: i.Id, ref: (i.RepoTags ?? []).find((t) => t !== '<none>:<none>') ?? i.Id.slice(7, 19) }));
}

const over = (counts: Record<Sev, number>, at: ScanSettings['notifyAt']) => at === 'off' ? 0 : counts.CRITICAL + (at === 'HIGH' ? counts.HIGH : 0);

/** Scans a list of images one by one; with `warn`, sends one notification for everything at or above the set level. */
async function scanList(list: { id: string; ref: string }[], out: (s: string) => void, signal: AbortSignal, warn?: string) {
  const at = getSettings().notifyAt;
  const bad: string[] = [];
  let failed = 0;
  for (const t of list) {
    if (signal.aborted) break;
    const r = await scanImage(t.id, t.ref, out, signal);
    if (!r.counts) continue;
    if (r.error) failed++;
    else if (over(r.counts, at)) bad.push(`${t.ref}: ${r.counts.CRITICAL} critical${at === 'HIGH' ? `, ${r.counts.HIGH} high` : ''}${r.fixable ? ` (${r.fixable} fixable)` : ''}`);
  }
  if (warn && bad.length && !signal.aborted) notify('security', { title: warn, body: bad.join('\n'), level: 'warning', link: '/docker/images' });
  return failed ? 1 : 0;
}

/** After an update: scan the stack's new images and warn when they carry serious, known vulnerabilities. */
export function scanAfterUpdate(stack: string) {
  if (!getSettings().afterUpdate) return;
  enqueue({
    title: `Security scan ${stack}`, stack, user: { id: 0, username: 'Trinity' }, stoppable: true,
    run: async (out, signal) => {
      const st = await getStack(stack).catch(() => null);
      if (!st) return 0;
      return scanList(await targets([...new Set(st.containers.map((c) => c.imageId))]), out, signal, `${stack}: known vulnerabilities after update`);
    },
  });
}

/** Scheduled scan of every image in use (Automation). */
export function scanAllJob(title: string) {
  return enqueue({
    title, stoppable: true,
    run: async (out, signal) => scanList(await targets(), out, signal, 'Known vulnerabilities in images you run'),
  });
}

export default async function scanRoutes(app: FastifyInstance) {
  const viewer = { preHandler: requireAuth({ docker: true }) };
  const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
  const admin = { preHandler: requireAuth({ role: 'admin', docker: true }) };
  const me = (req: FastifyRequest) => ({ id: req.user!.id, username: req.user!.username });

  app.get('/api/resources/scans', viewer, async () => (db.prepare('SELECT image_id, ref, scanned_at, counts, vulns, error FROM image_scans').all() as { image_id: string; ref: string; scanned_at: number; counts: string; vulns: string; error: string | null }[])
    .map((r) => ({ imageId: r.image_id, ref: r.ref, scannedAt: r.scanned_at, counts: JSON.parse(r.counts), fixable: (JSON.parse(r.vulns) as Vuln[]).filter((v) => v.fixed).length, error: r.error })));

  app.get('/api/resources/scans/:id', viewer, async (req) => {
    const r = db.prepare('SELECT * FROM image_scans WHERE image_id = ?').get((req.params as { id: string }).id) as { ref: string; scanned_at: number; counts: string; vulns: string; error: string | null } | undefined;
    return r ? { ref: r.ref, scannedAt: r.scanned_at, counts: JSON.parse(r.counts), vulns: JSON.parse(r.vulns), error: r.error } : null;
  });

  app.post('/api/resources/scan', operator, async (req) => {
    const b = parse(z.object({ ids: z.array(z.string().max(100)).max(200).optional() }), req.body ?? {});
    const list = await targets(b.ids);
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'image.scan', detail: { count: list.length } });
    return { job: summary(enqueue({
      title: list.length === 1 ? `Security scan ${list[0].ref}` : `Security scan (${list.length} images)`, user: me(req), stoppable: true,
      run: async (out, signal) => {
        out(`Using ${TRIVY}; the first run downloads it and its vulnerability database.\n\n`);
        return scanList(list, out, signal);
      },
    })) };
  });

  app.get('/api/resources/scan-settings', viewer, async () => getSettings());
  app.put('/api/resources/scan-settings', admin, async (req) => {
    const b = parse(z.object({ afterUpdate: z.boolean(), notifyAt: z.enum(['CRITICAL', 'HIGH', 'off']) }), req.body);
    settings.set('image_scan', b);
    return b;
  });
}

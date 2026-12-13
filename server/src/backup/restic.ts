// Backups with restic, run in helper containers so any host path and named volume can be read.
import { db, settings } from '../db.ts';
import { randomBytes } from 'node:crypto';
import { fail } from '../util.ts';
import { docker } from '../docker/client.ts';
import { getStack, compose } from '../docker/stacks.ts';
import { runHelper } from '../docker/self.ts';
import { notify } from '../notify/notify.ts';

export interface RepoRow { id: number; name: string; kind: 'local' | 's3' | 'b2' | 'rest'; location: string; password: string; env: string; created_at: number }
export interface Keep { daily: number; weekly: number; monthly: number }

export const getRepo = (id: number) => (db.prepare('SELECT * FROM backup_repos WHERE id = ?').get(id) as RepoRow | undefined) ?? fail(404, 'Backup repository not found');

/** Mounts and environment that point restic at a repository. */
function repoAccess(r: RepoRow) {
  const env = [`RESTIC_PASSWORD=${r.password}`, 'RESTIC_CACHE_DIR=/tmp/restic-cache', ...Object.entries(JSON.parse(r.env) as Record<string, string>).map(([k, v]) => `${k}=${v}`)];
  if (r.kind === 'local') return { env: [...env, 'RESTIC_REPOSITORY=/repo'], binds: [`${r.location}:/repo`] };
  return { env: [...env, `RESTIC_REPOSITORY=${r.location}`], binds: [] as string[] };
}

export async function restic(r: RepoRow, args: string[], o: { binds?: string[]; out?: (s: string) => void; capture?: boolean } = {}) {
  const a = repoAccess(r);
  return runHelper({ cmd: ['restic', ...args], env: a.env, binds: [...a.binds, ...(o.binds ?? [])], out: o.out, capture: o.capture });
}

/** Creates the repository on first use. */
export async function ensureRepo(r: RepoRow, out: (s: string) => void) {
  const c = await restic(r, ['cat', 'config'], { capture: true });
  if (c.code === 0) return;
  out(`Initialising repository ${r.name}…\n`);
  const i = await restic(r, ['init'], { out });
  if (i.code !== 0) throw new Error('Could not open or create the repository (check location, credentials and password)');
}

/** Named volumes used by the stack's containers. */
async function stackVolumes(name: string) {
  const s = await getStack(name);
  const vols = new Set<string>();
  for (const c of s.containers) {
    const i = await docker.getContainer(c.id).inspect().catch(() => null);
    for (const m of i?.Mounts ?? []) if (m.Type === 'volume' && m.Name) vols.add(m.Name);
  }
  return [...vols];
}

export async function runBackup(stackName: string, repoId: number, o: { stop: boolean; keep: Keep }, out: (s: string) => void) {
  const repo = getRepo(repoId);
  const s = await getStack(stackName);
  if (!s.dir) { out('The stack folder is not reachable, nothing to back up.\n'); return 1; }
  await ensureRepo(repo, out);
  const vols = await stackVolumes(stackName);
  const binds = [`${s.dir}:${s.dir}:ro`, ...vols.map((v) => `${v}:/volumes/${v}:ro`)];
  const stop = o.stop && !s.self && s.containers.some((c) => c.state === 'running');
  out(`Backing up ${s.dir}${vols.length ? ` and volumes ${vols.join(', ')}` : ''} to ${repo.name}\n`);
  if (stop) { out('$ docker compose stop\n'); await compose(s, ['stop'], out); }
  let code = 1;
  try {
    code = (await restic(repo, ['backup', '--tag', 'trinity', '--tag', `stack:${stackName}`, '--tag', `server:${instanceId()}`, '--host', 'trinity', '--exclude', '*.trinity-tmp', s.dir, ...vols.map((v) => `/volumes/${v}`)], { binds, out })).code;
  } finally {
    if (stop) { out('$ docker compose start\n'); await compose(await getStack(stackName), ['start'], out); }
  }
  if (code !== 0) return code;
  const k = o.keep;
  if (k.daily || k.weekly || k.monthly) {
    out('Applying retention…\n');
    await restic(repo, ['forget', '--tag', `stack:${stackName}`, '--group-by', 'tags', '--keep-daily', String(k.daily || 0), '--keep-weekly', String(k.weekly || 0), '--keep-monthly', String(k.monthly || 0), '--keep-last', '1', '--prune'], { out });
  }
  return 0;
}

/** Stable id of this Trinity installation, so servers sharing a backup repository keep their snapshots apart. */
export function instanceId() {
  let id = settings.get<string | null>('instance_id', null);
  if (!id) { id = randomBytes(6).toString('hex'); settings.set('instance_id', id); }
  return id;
}

export interface Snap { id: string; short_id: string; time: string; paths: string[]; tags?: string[]; summary?: { total_bytes_processed?: number; data_added?: number } }

export async function listSnaps(repoId: number, stack?: string) {
  const repo = getRepo(repoId);
  const r = await restic(repo, ['snapshots', '--json', ...(stack ? ['--tag', `stack:${stack}`] : ['--tag', 'trinity'])], { capture: true });
  if (r.code !== 0) fail(502, 'Could not read the repository (does it exist yet? run a backup first)');
  // several servers may share one repository: show this server's snapshots (and old ones without a server tag)
  const mine = (x: Snap) => { const t = x.tags?.find((y) => y.startsWith('server:')); return !t || t === `server:${instanceId()}`; };
  const list = (JSON.parse(r.stdout || '[]') as Snap[]).filter(mine);
  return list.map((x) => ({ id: x.id, short: x.short_id, time: x.time, paths: x.paths, stack: x.tags?.find((t) => t.startsWith('stack:'))?.slice(6), size: x.summary?.total_bytes_processed, added: x.summary?.data_added })).reverse();
}

/** Puts files and volumes of a snapshot back. The stack is stopped while it happens. */
export async function restoreBackup(repoId: number, snapId: string, stackName: string, out: (s: string) => void) {
  const repo = getRepo(repoId);
  const s = await getStack(stackName);
  if (!s.dir) { out('The stack folder is not reachable.\n'); return 1; }
  if (s.self) { out('Trinity cannot restore its own stack while it runs. Restore it with restic on the host.\n'); return 1; }
  if (!/^[0-9a-f]{8,64}$/.test(snapId)) { out('Invalid snapshot id\n'); return 1; }
  const vols = await stackVolumes(stackName);
  out('$ docker compose stop\n');
  await compose(s, ['stop'], out);
  let code = 1;
  try {
    code = (await restic(repo, ['restore', snapId, '--target', '/', '--include', s.dir, ...vols.flatMap((v) => ['--include', `/volumes/${v}`])], {
      binds: [`${s.dir}:${s.dir}`, ...vols.map((v) => `${v}:/volumes/${v}`)], out,
    })).code;
  } finally {
    out('$ docker compose up -d\n');
    await compose(await getStack(stackName), ['up', '-d'], out);
  }
  if (code === 0) notify('backups', { title: `${stackName} restored`, body: `Restored from backup ${snapId.slice(0, 8)}.`, level: 'success', link: `/docker/stacks/${stackName}` });
  return code;
}


// Backups with restic, run in helper containers so any host path and named volume can be read.
import { db, settings } from '../db.ts';
import { backup as copyDatabase } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.ts';
import { fail } from '../util.ts';
import { docker } from '../docker/client.ts';
import { getStack, compose, type StackSummary } from '../docker/stacks.ts';
import { runHelper, selfContainerId } from '../docker/self.ts';
import { notify } from '../notify/notify.ts';
import { RESTORE_DIR, checkRestorable } from './self-restore.ts';

type Out = (s: string) => void;
export interface RepoRow { id: number; name: string; kind: 'local' | 's3' | 'b2' | 'rest'; location: string; password: string; env: string; created_at: number }
export interface Keep { daily: number; weekly: number; monthly: number }

export const getRepo = (id: number) => (db.prepare('SELECT * FROM backup_repos WHERE id = ?').get(id) as RepoRow | undefined) ?? fail(404, 'Backup repository not found');

export const MASK = '••••••••';
/** Hides the password in rest:https://user:pass@host. */
export const maskUrl = (s: string) => s.replace(/(:\/\/[^/@\s:]*:)[^/@\s]+@/, `$1${MASK}@`);

/** Mounts and environment that point restic at a repository. */
function repoAccess(r: RepoRow) {
  const env = [`RESTIC_PASSWORD=${r.password}`, 'RESTIC_CACHE_DIR=/cache', ...Object.entries(JSON.parse(r.env) as Record<string, string>).map(([k, v]) => `${k}=${v}`)];
  // the cache survives the helper, otherwise every look into a remote repository downloads its index again
  const binds = ['trinity-restic-cache:/cache'];
  if (r.kind === 'local') return { env: [...env, 'RESTIC_REPOSITORY=/repo'], binds: [...binds, `${r.location}:/repo`] };
  return { env: [...env, `RESTIC_REPOSITORY=${r.location}`], binds };
}

export async function restic(r: RepoRow, args: string[], o: { binds?: string[]; out?: Out; capture?: boolean; pipe?: NodeJS.WritableStream; signal?: AbortSignal } = {}) {
  const a = repoAccess(r);
  // several servers may share the repository: wait for their lock instead of failing
  return runHelper({ cmd: ['restic', '--retry-lock', '10m', ...args], env: a.env, binds: [...a.binds, ...(o.binds ?? [])], out: o.out, capture: o.capture, pipe: o.pipe, signal: o.signal });
}

/** Creates the repository on first use. */
export async function ensureRepo(r: RepoRow, out: Out) {
  const c = await restic(r, ['cat', 'config'], { capture: true });
  if (c.code === 0) return;
  out(`Initialising repository ${r.name}…\n`);
  const i = await restic(r, ['init'], { out });
  if (i.code !== 0) throw new Error('Could not open or create the repository (check location, credentials and password)');
}

// ---------- what belongs to a stack ----------

const SYSTEM = /^\/$|^\/(proc|sys|dev|run|var\/run|var\/lib\/docker|lib\/modules|boot|tmp|usr\/share\/zoneinfo|etc\/(localtime|timezone|machine-id|passwd|group|resolv\.conf|hosts|hostname|os-release|ssl))(\/|$)|\.sock$/;
const inside = (path: string, dir: string) => path === dir || path.startsWith(`${dir.replace(/\/+$/, '')}/`);

export interface Mount { type: string; name?: string; source: string; service: string }
/** Splits mounts into named volumes and host folders outside the stack's own folder. */
export function sortMounts(mounts: Mount[], dir: string | null) {
  const volumes = new Set<string>();
  const outside = new Map<string, Set<string>>();
  for (const m of mounts) {
    if (m.type === 'volume' && m.name) volumes.add(m.name);
    if (m.type !== 'bind' || SYSTEM.test(m.source) || (dir && inside(m.source, dir))) continue;
    outside.set(m.source, (outside.get(m.source) ?? new Set()).add(m.service));
  }
  return { volumes: [...volumes].sort(), outside: [...outside].map(([path, s]) => ({ path, services: [...s] })).sort((a, b) => a.path.localeCompare(b.path)) };
}

export async function stackData(s: StackSummary) {
  const mounts: Mount[] = [];
  for (const c of s.containers) {
    const i = await docker.getContainer(c.id).inspect().catch(() => null);
    for (const m of i?.Mounts ?? []) mounts.push({ type: m.Type, name: m.Name, source: m.Source, service: c.service ?? c.name });
  }
  // taken down or never started: the compose file knows
  if (!s.containers.length && s.files.length) {
    let text = '';
    if ((await compose(s, ['config', '--format', 'json'], (d) => { text += d; })) === 0) {
      try {
        const doc = JSON.parse(text.slice(text.search(/^\{/m))) as { services: Record<string, { volumes?: { type: string; source?: string }[] }>; volumes?: Record<string, { name?: string }> };
        for (const [service, def] of Object.entries(doc.services)) for (const v of def.volumes ?? []) if (v.source) mounts.push({ type: v.type, source: v.source, name: doc.volumes?.[v.source]?.name ?? v.source, service });
      } catch { /* the folder is still backed up */ }
    }
  }
  const data = sortMounts(mounts, s.dir);
  // Trinity mounts the folder of all stacks to manage them; those are backed up on their own
  if (s.self) data.outside = data.outside.filter((o) => !inside(config.stacksDir, o.path) && !inside(o.path, config.stacksDir));
  return data;
}

/** Decisions about host folders outside a stack's folder: they can be a small config folder or a 10 TB media library, so somebody has to say. */
type Choice = 'include' | 'skip';
const choices = () => settings.get<Record<string, Record<string, Choice>>>('backup_outside', {});
export const choiceFor = (stack: string, path: string): Choice | 'new' => choices()[stack]?.[path] ?? 'new';
export function setChoice(stack: string, path: string, choice: Choice) {
  const all = choices();
  settings.set('backup_outside', { ...all, [stack]: { ...all[stack], [path]: choice } });
}

/** Where Trinity's own data folder is on the host and in its backups. */
async function selfData(s: StackSummary) {
  const id = selfContainerId();
  const m = id ? (await docker.getContainer(id).inspect()).Mounts.find((x) => x.Destination === config.dataDir) : undefined;
  if (!m) throw new Error(`Cannot find where ${config.dataDir} is stored on the host`);
  if (m.Type === 'volume') return { source: m.Name!, at: `/volumes/${m.Name}` };
  return { source: m.Source, at: s.dir && inside(m.Source, s.dir) ? m.Source : `/host${m.Source}` };
}

// ---------- backup ----------

/** Stacks a backup has stopped right now, so a restart of Trinity in the middle can bring them back (see automation/runner.ts). */
export interface Stopped { stack: string; services: string[] }
const stopped = () => settings.get<Stopped[]>('stopped_for_backup', []);

async function whileStopped<T>(s: StackSummary, out: Out, fn: () => Promise<T>, startAgain = true): Promise<T> {
  // only what runs now: a finished one-shot container or a service switched off by hand stays that way
  const services = [...new Set(s.containers.filter((c) => c.state === 'running').map((c) => c.service).filter(Boolean))] as string[];
  if (!services.length || s.self) return fn();
  settings.set('stopped_for_backup', [...stopped().filter((x) => x.stack !== s.name), { stack: s.name, services }]);
  const forget = () => settings.set('stopped_for_backup', stopped().filter((x) => x.stack !== s.name));
  let done = false;
  try {
    out('$ docker compose stop\n');
    if ((await compose(s, ['stop'], out)) !== 0) throw new Error('The stack could not be stopped, so nothing was done');
    const r = await fn();
    done = true;
    return r;
  } finally {
    if (startAgain || !done) { out(`$ docker compose start ${services.join(' ')}\n`); await compose(s, ['start', ...services], out); }
    forget();
  }
}

export async function runBackup(stackName: string, repoId: number, o: { stop: boolean; keep?: Keep; tag?: string; leaveStopped?: boolean }, out: Out) {
  const repo = getRepo(repoId);
  const s = await getStack(stackName);
  if (!s.dir) { out('The stack folder is not reachable, nothing to back up.\n'); return 1; }
  await ensureRepo(repo, out);
  const data = await stackData(s);
  const exclude = ['*.trinity-tmp'];
  const outside = data.outside.filter((x) => choiceFor(stackName, x.path) === 'include').map((x) => x.path);
  if (s.self) {
    // a running database cannot simply be copied: save a consistent copy and leave the live files out
    const own = await selfData(s);
    if (own.at.startsWith('/host') && !outside.includes(own.source)) outside.push(own.source);
    out('Saving a copy of the Trinity database…\n');
    await saveDatabase(join(config.dataDir, 'backup', 'trinity.db'));
    exclude.push(...['trinity.db', 'trinity.db-wal', 'trinity.db-shm', 'trinity.db.before-restore*', RESTORE_DIR].map((f) => `${own.at}/${f}`));
  }
  const left = data.outside.filter((x) => choiceFor(stackName, x.path) === 'new' && !outside.includes(x.path));
  const paths = [s.dir, ...data.volumes.map((v) => `/volumes/${v}`), ...outside.map((p) => `/host${p}`)];
  const binds = [`${s.dir}:${s.dir}:ro`, ...data.volumes.map((v) => `${v}:/volumes/${v}:ro`), ...outside.map((p) => `${p}:/host${p}:ro`)];
  out(`Backing up to ${repo.name}:\n${[s.dir, ...data.volumes.map((v) => `volume ${v}`), ...outside].map((x) => `  ${x}\n`).join('')}`);
  for (const l of left) out(`! NOT in this backup: ${l.path} (used by ${l.services.join(', ')}). Decide in Backups whether it belongs to it.\n`);

  const tags = ['trinity', `stack:${stackName}`, `server:${instanceId()}`, ...(s.self ? ['trinity-self'] : []), ...(o.tag ? [o.tag] : [])];
  // the name of the machine, only to tell servers apart in lists (os.hostname() is the container's and changes)
  const host = await docker.info().then((i: { Name?: string }) => i.Name || 'trinity', () => 'trinity');
  const run = () => restic(repo, ['backup', ...tags.flatMap((t) => ['--tag', t]), '--host', host, ...exclude.flatMap((e) => ['--exclude', e]), ...paths], { binds, out });
  const { code } = o.stop ? await whileStopped(s, out, run, !o.leaveStopped) : await run();
  if (code !== 0) { if (code === 3) out('Some files could not be read, so this backup is not complete.\n'); return code; }
  const k = o.keep;
  if (k && (k.daily || k.weekly || k.monthly)) {
    out('Applying retention…\n');
    await restic(repo, ['forget', '--tag', `stack:${stackName},server:${instanceId()}`, '--group-by', 'tags', '--keep-daily', String(k.daily || 0), '--keep-weekly', String(k.weekly || 0), '--keep-monthly', String(k.monthly || 0), '--keep-last', '1', '--prune'], { out });
  }
  return 0;
}

/** A consistent copy of the running database. */
export async function saveDatabase(to: string) {
  await mkdir(join(to, '..'), { recursive: true });
  const tmp = `${to}.tmp`;
  await rm(tmp, { force: true });
  await copyDatabase(db, tmp);
  await rename(tmp, to);
}

/** Stable id of this Trinity installation, so servers sharing a backup repository keep their snapshots apart. */
export function instanceId() {
  let id = settings.get<string | null>('instance_id', null);
  if (!id) { id = randomBytes(6).toString('hex'); settings.set('instance_id', id); }
  return id;
}

// ---------- looking into backups ----------

export interface Snap { id: string; short_id: string; time: string; hostname?: string; paths: string[]; tags?: string[]; summary?: { total_bytes_processed?: number; data_added?: number } }
export const SNAP_ID = /^[0-9a-f]{8,64}$/;
const tagOf = (x: Snap, key: string) => x.tags?.find((t) => t.startsWith(`${key}:`))?.slice(key.length + 1);

/** `everywhere`: also what other servers saved in the same repository. */
export async function listSnaps(repoId: number, stack?: string, everywhere = false) {
  const repo = getRepo(repoId);
  const r = await restic(repo, ['snapshots', '--json', '--no-lock', ...(stack ? ['--tag', `stack:${stack}`] : ['--tag', 'trinity'])], { capture: true });
  if (r.code !== 0) fail(502, 'Could not read the repository (does it exist yet? run a backup first)');
  // several servers may share one repository: show this server's snapshots (and old ones without a server tag)
  const mine = (x: Snap) => { const t = tagOf(x, 'server'); return !t || t === instanceId(); };
  return (JSON.parse(r.stdout || '[]') as Snap[]).filter((x) => everywhere || mine(x))
    .map((x) => ({ id: x.id, short: x.short_id, time: x.time, paths: x.paths, stack: tagOf(x, 'stack'), server: mine(x) ? undefined : x.hostname && x.hostname !== 'trinity' ? x.hostname : tagOf(x, 'server'), size: x.summary?.total_bytes_processed, added: x.summary?.data_added, beforeRestore: x.tags?.includes('before-restore') || undefined, trinity: x.tags?.includes('trinity-self') || undefined })).reverse();
}
type Listed = Awaited<ReturnType<typeof listSnaps>>[number];

async function snapshotOf(repoId: number, snapId: string, stack: string, everywhere = false): Promise<Listed> {
  if (!SNAP_ID.test(snapId)) throw new Error('Invalid snapshot id');
  return (await listSnaps(repoId, stack, everywhere)).find((x) => x.id.startsWith(snapId)) ?? fail(404, 'That backup is not in the repository (any more)');
}

export interface Entry { name: string; path: string; dir: boolean; size?: number; mtime?: string }
/** `restic ls --json`: one object per line, the first describes the snapshot. */
export function parseLs(text: string, dir: string): Entry[] {
  const base = dir.replace(/\/+$/, '');
  const out: Entry[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let n: { struct_type?: string; message_type?: string; name?: string; path?: string; type?: string; size?: number; mtime?: string };
    try { n = JSON.parse(line); } catch { continue; }
    if (!n.path || !n.type || n.path === base || n.path.slice(0, n.path.lastIndexOf('/')) !== base) continue;
    out.push({ name: n.name ?? n.path.slice(base.length + 1), path: n.path, dir: n.type === 'dir', size: n.type === 'file' ? n.size ?? 0 : undefined, mtime: n.mtime });
  }
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

export async function listFiles(repoId: number, snapId: string, dir: string) {
  const r = await restic(getRepo(repoId), ['ls', '--json', '--no-lock', snapId, dir], { capture: true });
  if (r.code !== 0) fail(502, 'Could not read that folder from the backup');
  return parseLs(r.stdout, dir);
}

/** Streams a file, or a folder as a zip. */
export const dumpFile = (repoId: number, snapId: string, path: string, folder: boolean, pipe: NodeJS.WritableStream, signal: AbortSignal, out: Out) =>
  restic(getRepo(repoId), ['dump', '--no-lock', ...(folder ? ['--archive', 'zip'] : []), snapId, path], { pipe, signal, out });

/** Is everything still readable? `full` reads the newest backup of every stack from start to end, like a restore that writes nowhere. */
export async function verifyRepo(repoId: number, full: boolean, out: Out) {
  const repo = getRepo(repoId);
  await ensureRepo(repo, out);
  out(full ? 'Checking the repository…\n' : 'Checking the repository and a random 5 % of its data…\n');
  const c = await restic(repo, ['check', ...(full ? [] : ['--read-data-subset', '5%'])], { out });
  if (c.code !== 0 || !full) return c.code;
  const newest = new Map<string, Listed>();
  for (const s of await listSnaps(repoId)) if (s.stack && !newest.has(s.stack)) newest.set(s.stack, s);
  let bad = 0;
  const a = repoAccess(repo);
  for (const [stack, s] of newest) {
    out(`Reading back ${stack} (${s.short}, ${s.time.slice(0, 16).replace('T', ' ')})… `);
    const r = await runHelper({ cmd: ['sh', '-c', 'exec restic --retry-lock 10m dump "$1" / > /dev/null', 'sh', s.id], env: a.env, binds: a.binds, out });
    out(r.code === 0 ? 'ok\n' : `failed (${r.code})\n`);
    if (r.code !== 0) bad++;
  }
  out(bad ? `\n${bad} of ${newest.size} backups could not be read completely.\n` : `\nAll ${newest.size} newest backups can be read completely.\n`);
  return bad ? 1 : 0;
}

// ---------- restore ----------

/** Restic takes patterns, not paths. */
export const literal = (path: string) => path.replace(/[\\*?[\]]/g, '\\$&');

/** What a snapshot holds, and where that goes on this server. */
export function restorePlan(paths: string[], dir: string) {
  const stackDir = paths.find((p) => !/^\/(volumes|host)\//.test(p));
  const volumes = paths.filter((p) => p.startsWith('/volumes/')).map((p) => p.slice('/volumes/'.length));
  const outside = paths.filter((p) => p.startsWith('/host/')).map((p) => p.slice('/host'.length));
  return {
    volumes, outside,
    // the folder may have another place here than when it was saved
    binds: [...(stackDir ? [`${dir}:${stackDir}`] : []), ...volumes.map((v) => `${v}:/volumes/${v}`), ...outside.map((p) => `${p}:/host${p}`)],
    include: paths.flatMap((p) => ['--include', literal(p)]),
  };
}

/** Volumes that are gone (or never were on this server) come back labelled like compose would, so it accepts them as its own. */
async function ensureVolumes(names: string[], project: string) {
  for (const n of names) {
    if (await docker.getVolume(n).inspect().then(() => true, () => false)) continue;
    await docker.createVolume({ Name: n, Labels: n.startsWith(`${project}_`) ? { 'com.docker.compose.project': project, 'com.docker.compose.volume': n.slice(project.length + 1) } : {} });
  }
}

async function writeBack(repo: RepoRow, snap: Listed, project: string, dir: string, exact: boolean, out: Out) {
  // folders outside the stack may be shared with others: write the files back, but never delete there
  const shared = snap.paths.filter((p) => p.startsWith('/host/'));
  const own = snap.paths.filter((p) => !shared.includes(p));
  for (const [paths, del] of [[own, exact], [shared, false]] as const) {
    if (!paths.length) continue;
    const plan = restorePlan(paths, dir);
    await ensureVolumes(plan.volumes, project);
    const { code } = await restic(repo, ['restore', snap.id, '--target', '/', ...(del ? ['--delete'] : []), ...plan.include], { binds: plan.binds, out });
    if (code !== 0) return code;
  }
  return 0;
}

/** Puts files and volumes of a snapshot back. The stack is stopped while it happens. */
export async function restoreBackup(repoId: number, snapId: string, stackName: string, o: { exact: boolean; saveFirst: boolean; from?: string }, out: Out) {
  const repo = getRepo(repoId);
  const s = await getStack(stackName);
  if (!s.dir) { out('The stack folder is not reachable.\n'); return 1; }
  // `from`: a backup of this stack made by another server (or by this one before it was installed again)
  const snap = await snapshotOf(repoId, snapId, o.from ?? stackName, !!o.from);
  if (s.self) return restoreSelf(repo, snap, s, out);
  if (o.saveFirst) {
    out('Backing up the current state first, so this can be undone.\n');
    const c = await runBackup(stackName, repoId, { stop: true, tag: 'before-restore', leaveStopped: true }, out);
    if (c !== 0) { out('That failed, so nothing was restored.\n'); await compose(s, ['up', '-d'], out); return c; }
  } else { out('$ docker compose stop\n'); await compose(s, ['stop'], out); }
  let code = 1;
  try { code = await writeBack(repo, snap, stackName, s.dir, o.exact, out); } finally {
    out('$ docker compose up -d\n');
    await compose(await getStack(stackName), ['up', '-d'], out);
  }
  if (code === 0) notify('backups', { title: `${stackName} restored`, body: `Restored from backup ${snap.short}.`, level: 'success', link: `/docker/stacks/${stackName}` });
  return code;
}

/** Trinity cannot replace its database while it runs: put the copy next to it, the next start swaps them (self-restore.ts). */
async function restoreSelf(repo: RepoRow, snap: Listed, s: StackSummary, out: Out) {
  // the backup may come from another machine, where the data folder had another place
  const f = await restic(repo, ['find', '--json', '--no-lock', '--snapshot', snap.id, 'trinity.db'], { capture: true });
  const at = (JSON.parse(f.stdout || '[]') as { matches?: { path: string }[] }[]).flatMap((x) => x.matches ?? []).map((m) => m.path).find((p) => p.endsWith('/backup/trinity.db'))?.slice(0, -'/backup/trinity.db'.length);
  if (!at) { out('This backup holds no copy of the Trinity database (it was made before version 1.2). Restore it with restic on the host.\n'); return 1; }
  const own = await selfData(s);
  const to = join(config.dataDir, RESTORE_DIR);
  await rm(to, { recursive: true, force: true });
  const { code } = await restic(repo, ['restore', snap.id, '--target', `/data/${RESTORE_DIR}/files`, '--include', literal(at)], { binds: [`${own.source}:/data`], out });
  if (code !== 0) { await rm(to, { recursive: true, force: true }); return code; }
  return finishSelfRestore(join(to, 'files', ...at.split('/').filter(Boolean)), out);
}

/** `files`: a folder laid out like the data folder, with the database in backup/trinity.db. */
export async function finishSelfRestore(files: string, out: Out) {
  const to = join(config.dataDir, RESTORE_DIR);
  try { checkRestorable(join(files, 'backup', 'trinity.db')); } catch (e) { await rm(to, { recursive: true, force: true }); throw e; }
  const ready = join(to, 'ready');
  await rm(ready, { recursive: true, force: true });
  await rename(files, ready);
  await rename(join(ready, 'backup', 'trinity.db'), join(ready, 'trinity.db'));
  await rm(join(ready, 'backup'), { recursive: true, force: true });
  out(`Restored: ${(await readdir(ready)).join(', ')}\nTrinity restarts now to switch to it. Its compose file and .env are left as they are.\n`);
  const id = selfContainerId();
  setTimeout(() => { if (id) docker.getContainer(id).restart().catch(() => process.exit(0)); else process.exit(0); }, 1500);
  return 0;
}

/** Takes over a stack another server saved in a shared repository (see hosts/move.ts). */
export async function receiveStack(repoId: number, snapId: string, stackName: string, dir: string, out: Out) {
  const repo = getRepo(repoId);
  const snap = await snapshotOf(repoId, snapId, stackName, true);
  const plan = restorePlan(snap.paths, dir);
  if (existsSync(dir)) throw new Error(`${dir} already exists on this server`);
  for (const v of plan.volumes) if (await docker.getVolume(v).inspect().then(() => true, () => false)) throw new Error(`The volume ${v} already exists on this server. Remove or rename it first, so nothing gets mixed up.`);
  await mkdir(dir, { recursive: true });
  return writeBack(repo, snap, stackName, dir, false, out);
}

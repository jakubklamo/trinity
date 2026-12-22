import { readdir, readFile, stat, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { db } from '../db.ts';
import { config } from '../config.ts';
import { docker } from './client.ts';
import { fail, token } from '../util.ts';
import { gitFor, gitHead, gitRollback } from './git.ts';
import { writeAtomic, type StackSummary } from './stacks.ts';

const MAX_FILE = 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;
/** Written by the app while it runs, so never part of a rollback. */
const DATA_NAME = /\.(log|db|db3|sqlite3?|pid|lock|sock|bak|dump)$|-(wal|shm|journal)$|\.trinity-tmp$/i;
/** Config is text. Databases, archives and images are the app's data: rolling those back would lose what it wrote since. */
export const isConfigFile = (name: string, content: Uint8Array) => !DATA_NAME.test(name) && content.length <= MAX_FILE && !content.includes(0);
const root = (stack: string, id: string) => join(config.dataDir, 'snapshots', stack, id);
const repoFor = (stack: string) => `trinity-snapshot/${stack.replace(/[^a-z0-9_.-]/g, '')}`;

export interface PinnedImage { service: string; ref: string; imageId: string; tag: string }
export interface SnapshotRow { id: string; stack: string; kind: 'manual' | 'auto'; note: string | null; created_at: number; created_by: string | null; files: string; images: string; size: number; git_commit: string | null }

export const toApi = (r: SnapshotRow) => ({
  id: r.id, stack: r.stack, kind: r.kind, note: r.note, createdAt: r.created_at, createdBy: r.created_by,
  files: JSON.parse(r.files) as string[], images: JSON.parse(r.images) as PinnedImage[], size: r.size, commit: r.git_commit,
});

export const listSnapshots = (stack: string) =>
  (db.prepare('SELECT * FROM snapshots WHERE stack = ? ORDER BY created_at DESC').all(stack) as unknown as SnapshotRow[]).map(toApi);

export const getSnapshot = (stack: string, id: string) => {
  const r = db.prepare('SELECT * FROM snapshots WHERE stack = ? AND id = ?').get(stack, id) as SnapshotRow | undefined;
  return r ? toApi(r) : fail(404, 'Snapshot not found');
};

/** The stack's own top-level config files. */
async function* configFiles(dir: string | null) {
  let total = 0;
  for (const name of dir ? (await readdir(dir)).sort() : []) {
    const st = await stat(join(dir!, name)).catch(() => null);
    if (!st?.isFile() || st.size > MAX_FILE || total + st.size > MAX_TOTAL) continue;
    const content = await readFile(join(dir!, name)).catch(() => null);
    if (!content || !isConfigFile(name, content)) continue;
    total += st.size;
    yield { name, content };
  }
}

export interface FileChange { name: string; before: string | null; after: string | null }
/** What differs between a snapshot and another one, or the files as they are now. */
export async function compareSnapshot(s: StackSummary, id: string, other?: string) {
  const files = async (snap: string) => new Map(await Promise.all(getSnapshot(s.name, snap).files.map(async (f) => [f, await readFile(join(root(s.name, snap), f))] as const)));
  const a = await files(id);
  const b = other ? await files(other) : new Map<string, Buffer>();
  if (!other) for await (const { name, content } of configFiles(s.dir)) b.set(name, content);
  const changed: FileChange[] = [];
  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const before = a.get(name), after = b.get(name);
    // snapshots made before 1.2 also hold data files
    if ((before && !isConfigFile(name, before)) || (before && after && before.equals(after))) continue;
    changed.push({ name, before: before?.toString('utf8') ?? null, after: after?.toString('utf8') ?? null });
  }
  const now = other ? new Map(getSnapshot(s.name, other).images.map((i) => [i.service, i])) : new Map(s.containers.map((c) => [c.service ?? c.name, { ref: c.image, imageId: c.imageId }]));
  const images = getSnapshot(s.name, id).images.filter((i) => now.get(i.service)?.imageId !== i.imageId)
    .map((i) => ({ service: i.service, before: { ref: i.ref, id: i.imageId }, after: now.has(i.service) ? { ref: now.get(i.service)!.ref, id: now.get(i.service)!.imageId } : null }));
  return { files: changed, images };
}

/**
 * A snapshot = the stack's top-level config files (compose, .env, ...) + a tag on every image the
 * stack is running right now, so a later `pull` cannot garbage-collect the version we may want back.
 */
export async function createSnapshot(s: StackSummary, kind: 'manual' | 'auto', note: string | null, by: string | null) {
  const id = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${token(4).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
  const dest = root(s.name, id);
  await mkdir(dest, { recursive: true });
  const files: string[] = [];
  let size = 0;
  for await (const { name, content } of configFiles(s.dir)) {
    await writeFile(join(dest, name), content, { mode: 0o600 });
    files.push(name); size += content.length;
  }
  const git = gitFor(s.dir);
  const images: PinnedImage[] = [];
  const seen = new Set<string>();
  for (const c of s.containers) {
    const service = c.service ?? c.name;
    if (seen.has(service)) continue;
    seen.add(service);
    const inspect = await docker.getContainer(c.id).inspect().catch(() => null);
    const ref = inspect?.Config?.Image ?? c.image;
    const tag = `${id}-${service}`.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 128);
    try {
      await docker.getImage(c.imageId).tag({ repo: repoFor(s.name), tag });
      images.push({ service, ref, imageId: c.imageId, tag });
    } catch { /* image gone or not taggable; the files are still saved */ }
  }
  db.prepare('INSERT INTO snapshots (id, stack, kind, note, created_at, created_by, files, images, size, git_commit) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, s.name, kind, note, Date.now(), by, JSON.stringify(files), JSON.stringify(images), size, git ? await gitHead(git) : null);
  if (kind === 'auto') await pruneAuto(s.name);
  return getSnapshot(s.name, id);
}

async function pruneAuto(stack: string) {
  const old = db.prepare("SELECT id FROM snapshots WHERE stack = ? AND kind = 'auto' ORDER BY created_at DESC LIMIT -1 OFFSET ?").all(stack, config.autoSnapshotKeep) as { id: string }[];
  for (const o of old) await deleteSnapshot(stack, o.id);
}

export async function deleteSnapshot(stack: string, id: string) {
  const snap = getSnapshot(stack, id);
  for (const img of snap.images) {
    await docker.getImage(`${repoFor(stack)}:${img.tag}`).remove({ noprune: true }).catch(() => undefined);
  }
  await rm(root(stack, id), { recursive: true, force: true });
  db.prepare('DELETE FROM snapshots WHERE id = ?').run(id);
}

export async function readSnapshotFile(stack: string, id: string, file: string) {
  const snap = getSnapshot(stack, id);
  if (!snap.files.includes(file)) fail(404, 'File not in snapshot');
  return readFile(join(root(stack, id), file), 'utf8');
}

function splitRef(ref: string) {
  if (ref.includes('@')) return null; // pinned by digest: nothing to re-point
  const slash = ref.lastIndexOf('/');
  const colon = ref.lastIndexOf(':');
  return colon > slash ? { repo: ref.slice(0, colon), tag: ref.slice(colon + 1) } : { repo: ref, tag: 'latest' };
}

/** Put the files back and point every image reference at the pinned image again. Caller runs `compose up -d` afterwards. */
export async function restoreSnapshot(s: StackSummary, id: string, log: (line: string) => void) {
  const snap = getSnapshot(s.name, id);
  if (s.dir) {
    const git = gitFor(s.dir);
    // first everything the repository holds, then the files as they were, edits made here included
    if (git && snap.commit) await gitRollback(git, s.dir, snap.commit, log).catch((e: Error) => log(`Git: ${e.message}\n`));
    for (const f of snap.files) {
      const saved = await readFile(join(root(s.name, id), f));
      // snapshots made before 1.2 also hold data files: leave the current ones alone
      if (!isConfigFile(f, saved)) { log(`${f}: data file, kept as it is\n`); continue; }
      const now = await readFile(join(s.dir, f)).catch(() => null);
      if (now?.equals(saved)) continue;
      await writeAtomic(join(s.dir, f), saved);
      log(`restored ${f}\n`);
    }
  }
  for (const img of snap.images) {
    const target = splitRef(img.ref);
    if (!target) { log(`${img.service}: image pinned by digest, kept as is\n`); continue; }
    try {
      await docker.getImage(`${repoFor(s.name)}:${img.tag}`).tag(target);
      log(`${img.service}: ${img.ref} -> ${img.imageId.slice(7, 19)}\n`);
    } catch (e) {
      log(`${img.service}: could not restore image (${(e as Error).message})\n`);
    }
  }
  return snap;
}

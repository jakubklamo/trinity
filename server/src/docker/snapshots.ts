import { readdir, readFile, stat, mkdir, copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { db } from '../db.ts';
import { config } from '../config.ts';
import { docker } from './client.ts';
import { fail, token } from '../util.ts';
import { writeAtomic, type StackSummary } from './stacks.ts';

const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 50 * 1024 * 1024;
const root = (stack: string, id: string) => join(config.dataDir, 'snapshots', stack, id);
const repoFor = (stack: string) => `trinity-snapshot/${stack.replace(/[^a-z0-9_.-]/g, '')}`;

export interface PinnedImage { service: string; ref: string; imageId: string; tag: string }
export interface SnapshotRow { id: string; stack: string; kind: 'manual' | 'auto'; note: string | null; created_at: number; created_by: string | null; files: string; images: string; size: number }

export const toApi = (r: SnapshotRow) => ({
  id: r.id, stack: r.stack, kind: r.kind, note: r.note, createdAt: r.created_at, createdBy: r.created_by,
  files: JSON.parse(r.files) as string[], images: JSON.parse(r.images) as PinnedImage[], size: r.size,
});

export const listSnapshots = (stack: string) =>
  (db.prepare('SELECT * FROM snapshots WHERE stack = ? ORDER BY created_at DESC').all(stack) as unknown as SnapshotRow[]).map(toApi);

export const getSnapshot = (stack: string, id: string) => {
  const r = db.prepare('SELECT * FROM snapshots WHERE stack = ? AND id = ?').get(stack, id) as SnapshotRow | undefined;
  return r ? toApi(r) : fail(404, 'Snapshot not found');
};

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
  if (s.dir) {
    for (const f of await readdir(s.dir)) {
      const p = join(s.dir, f);
      const st = await stat(p).catch(() => null);
      if (!st?.isFile() || st.size > MAX_FILE || size + st.size > MAX_TOTAL || f.endsWith('.trinity-tmp')) continue;
      await copyFile(p, join(dest, f));
      files.push(f); size += st.size;
    }
  }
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
  db.prepare('INSERT INTO snapshots (id, stack, kind, note, created_at, created_by, files, images, size) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, s.name, kind, note, Date.now(), by, JSON.stringify(files), JSON.stringify(images), size);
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
    for (const f of snap.files) {
      await writeAtomic(join(s.dir, f), await readFile(join(root(s.name, id), f), 'utf8'));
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

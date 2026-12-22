// Update watcher: compares the digest of each image tag in the registry with the local image.
// Uses the daemon's /distribution endpoint, so registry auth and mirrors work like `docker pull`.
import { checkGit } from './git.ts';
import { db, settings } from '../db.ts';
import { docker, bus } from './client.ts';
import { log } from '../log.ts';
import { notify } from '../notify/notify.ts';
import { changelogFor } from './changelog.ts';

interface Row { ref: string; local_digests: string | null; remote_digest: string | null; available: number; checked_at: number; error: string | null; notified_digest: string | null }

let cache: Map<string, boolean> | null = null;
const loadCache = () => {
  cache = new Map((db.prepare('SELECT ref, available FROM image_updates').all() as unknown as Row[]).map((r) => [r.ref, !!r.available]));
  return cache;
};
let outdated = new Set<string>();
/** Sync lookup used while listing containers: newer image in the registry, or pulled but not yet recreated. */
export const updateFor = (ref: string, containerId: string) => ((cache ?? loadCache()).get(ref) ?? false) || outdated.has(containerId);

/** Cheap, local only: which containers run an older image than their tag points to now. */
export async function refreshLocal() {
  try {
    const containers = await docker.listContainers({ all: true });
    const ids = new Map<string, { id: string; digests: string[] } | null>();
    const next = new Set<string>();
    for (const c of containers) {
      if (c.Image.startsWith('sha256:') || c.Image.includes('@')) continue;
      if (!ids.has(c.Image)) {
        const i = await docker.getImage(c.Image).inspect().catch(() => null);
        ids.set(c.Image, i ? { id: i.Id, digests: i.RepoDigests ?? [] } : null);
      }
      const img = ids.get(c.Image);
      if (img && img.id !== c.ImageID) next.add(c.Id);
    }
    // a pull brought the local tag up to date with the registry
    for (const r of db.prepare('SELECT ref, remote_digest FROM image_updates WHERE available = 1').all() as unknown as Row[]) {
      const img = ids.get(r.ref);
      if (img && r.remote_digest && img.digests.some((d) => d.endsWith(`@${r.remote_digest}`))) db.prepare('UPDATE image_updates SET available = 0 WHERE ref = ?').run(r.ref);
    }
    outdated = next;
    loadCache();
    bus.emit('event', { type: 'stacks' });
  } catch { /* docker unavailable */ }
}

const remoteDigest = (ref: string) => new Promise<string>((resolve, reject) => {
  docker.modem.dial({ path: `/distribution/${ref}/json`, method: 'GET', statusCodes: { 200: true, 401: 'unauthorized', 403: 'forbidden', 404: 'not found', 500: 'registry error' } },
    (err: Error | null, data: unknown) => (err ? reject(err) : resolve((data as { Descriptor: { digest: string } }).Descriptor.digest)));
});

let running = false;
let lastRun = 0;
export const updateStatus = () => ({ running, lastRun, intervalHours: settings.get('update_check_hours', 6) });

export async function checkUpdates(reason = 'scheduled') {
  if (running) return;
  running = true;
  bus.emit('event', { type: 'updates' });
  const found: { ref: string; containers: string[] }[] = [];
  await checkGit().catch((e: Error) => log.warn('Git check failed:', e.message));
  try {
    const containers = await docker.listContainers({ all: true });
    const refs = new Map<string, string[]>();
    for (const c of containers) {
      if (c.Image.startsWith('sha256:') || c.Image.includes('@') || c.Labels?.['trinity.helper']) continue;
      const name = (c.Names?.[0] ?? '').replace(/^\//, '');
      refs.set(c.Image, [...(refs.get(c.Image) ?? []), name]);
    }
    for (const [ref, names] of refs) {
      const prev = db.prepare('SELECT * FROM image_updates WHERE ref = ?').get(ref) as Row | undefined;
      let row: Row = { ref, local_digests: null, remote_digest: null, available: 0, checked_at: Date.now(), error: null, notified_digest: prev?.notified_digest ?? null };
      let local: string[] = [];
      try {
        local = (await docker.getImage(ref).inspect()).RepoDigests ?? [];
        if (!local.length) continue; // built locally, nothing to compare
        const remote = await remoteDigest(ref);
        const available = !local.some((d) => d.endsWith(`@${remote}`));
        row = { ...row, local_digests: JSON.stringify(local), remote_digest: remote, available: available ? 1 : 0 };
        if (available && row.notified_digest !== remote) { found.push({ ref, containers: names }); row.notified_digest = remote; }
      } catch (e) {
        // registry unreachable / rate limited: keep the old verdict unless the image was updated in the meantime
        const pulled = !!prev?.remote_digest && local.some((d) => d.endsWith(`@${prev.remote_digest}`));
        row = { ...row, local_digests: JSON.stringify(local), remote_digest: prev?.remote_digest ?? null, available: pulled ? 0 : prev?.available ?? 0, error: (e as Error).message.slice(0, 200) };
      }
      db.prepare(`INSERT INTO image_updates (ref, local_digests, remote_digest, available, checked_at, error, notified_digest) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(ref) DO UPDATE SET local_digests=excluded.local_digests, remote_digest=excluded.remote_digest, available=excluded.available, checked_at=excluded.checked_at, error=excluded.error, notified_digest=excluded.notified_digest`)
        .run(row.ref, row.local_digests, row.remote_digest, row.available, row.checked_at, row.error, row.notified_digest);
      await new Promise((r) => setTimeout(r, 400)); // be gentle with registry rate limits
    }
    // forget images nobody uses anymore
    const all = [...refs.keys()];
    if (all.length) db.prepare(`DELETE FROM image_updates WHERE ref NOT IN (${all.map(() => '?').join(',')})`).run(...all);
    await refreshLocal();
    lastRun = Date.now();
    settings.set('update_last_run', lastRun);
    log.info(`Update check (${reason}): ${refs.size} images, ${[...cache!.values()].filter(Boolean).length} with updates`);
    if (found.length) {
      // a new major version usually needs reading the release notes first
      const majors = new Map<string, string>();
      for (const f of found.slice(0, 10)) {
        const c = await Promise.race([changelogFor(f.ref).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 10_000))]);
        if (c?.major) majors.set(f.ref, `${c.current} → ${c.latest}`);
      }
      notify('updates', {
        title: found.length === 1 ? `${majors.size ? 'Major update' : 'Update available'}: ${found[0].ref}` : `${found.length} image updates available${majors.size ? ` (${majors.size} major)` : ''}`,
        body: found.map((f) => `${f.ref}  (${f.containers.join(', ')})${majors.has(f.ref) ? `\n  ⚠ new major version ${majors.get(f.ref)}: read the release notes before updating` : ''}`).join('\n'),
        link: '/docker',
      });
    }
  } catch (e) {
    log.warn('Update check failed:', (e as Error).message);
  } finally {
    running = false;
    bus.emit('event', { type: 'updates' });
    bus.emit('event', { type: 'stacks' });
  }
}

export function listUpdates() {
  return (db.prepare('SELECT ref, available, checked_at, error FROM image_updates ORDER BY available DESC, ref').all() as unknown as Row[])
    .map((r) => ({ ref: r.ref, available: !!r.available, checkedAt: r.checked_at, error: r.error }));
}

/** Images pulled or containers recreated outside Trinity (e.g. on the host): re-evaluate shortly after. */
let localTimer: ReturnType<typeof setTimeout> | undefined;
bus.on('event', (e: { type: string; action?: string }) => {
  const relevant = (e.type === 'image' && /^(pull|tag|untag|delete|load|import)$/.test(e.action ?? ''))
    || (e.type === 'container' && /^(create|destroy|start)$/.test(e.action ?? ''));
  if (!relevant) return;
  clearTimeout(localTimer);
  localTimer = setTimeout(() => refreshLocal(), 4000);
});

export function scheduleUpdateChecks() {
  lastRun = settings.get('update_last_run', 0);
  const tick = () => {
    const h = settings.get('update_check_hours', 6);
    if (h > 0 && Date.now() - lastRun > h * 3_600_000) checkUpdates();
  };
  setTimeout(() => { refreshLocal(); tick(); }, 30_000).unref();
  setInterval(tick, 10 * 60_000).unref();
}

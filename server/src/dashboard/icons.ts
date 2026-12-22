// Icons for dashboard tiles: dashboard-icons (with fallbacks) cached on disk, plus uploaded custom icons.
import type { FastifyInstance } from 'fastify';
import { mkdir, readFile, writeFile, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.ts';
import { log } from '../log.ts';
import { parse, z } from '../validate.ts';
import { createHash } from 'node:crypto';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';

// Same file layout everywhere: <base>/<ext>/<name>.<ext>. selfh.st icons cover many apps dashboard-icons lacks.
const SOURCES = [
  'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons',
  'https://raw.githubusercontent.com/homarr-labs/dashboard-icons/main',
  'https://cdn.jsdelivr.net/gh/selfhst/icons',
];
const INDEXES = [`${SOURCES[0]}/tree.json`, `${SOURCES[1]}/tree.json`];
const MISSING_TTL = 3 * 86_400_000;
const dir = () => join(config.dataDir, 'icons');
const customDir = () => join(config.dataDir, 'icons', 'custom');
const TYPES: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', jpeg: 'image/jpeg' };

let index: { at: number; names: string[] } | null = null;
async function loadIndex() {
  if (index && Date.now() - index.at < 86_400_000) return index.names;
  const cache = join(dir(), '_index.json');
  for (const url of INDEXES) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!r.ok) continue;
      const t = (await r.json()) as { svg?: string[]; png?: string[] };
      const names = [...new Set([...(t.svg ?? []), ...(t.png ?? [])].map((f) => f.replace(/\.(svg|png)$/, '')))].sort();
      await mkdir(dir(), { recursive: true });
      await writeFile(cache, JSON.stringify(names));
      index = { at: Date.now(), names };
      return names;
    } catch { /* next */ }
  }
  if (existsSync(cache)) index = { at: Date.now() - 82_800_000, names: JSON.parse(await readFile(cache, 'utf8')) }; // retry in an hour
  else { log.warn('Icon index unavailable (no internet?)'); index = { at: Date.now() - 85_800_000, names: [] }; }
  return index.names;
}

// a few downloads at a time: a search page asks for dozens of icons at once
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>) {
  if (active >= 6) await new Promise<void>((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

const inflight = new Map<string, Promise<{ ext: string; buf: Buffer } | null>>();

/** Cached file, else download. Only a real 404 everywhere marks an icon as missing (for 3 days). */
async function getIcon(name: string, formats: string[]) {
  await mkdir(dir(), { recursive: true });
  for (const ext of formats) {
    const p = join(dir(), `${name}.${ext}`);
    if (existsSync(p)) return { ext, buf: await readFile(p) };
  }
  const marker = join(dir(), `${name}.${formats.join('-')}.missing`);
  const m = await stat(marker).catch(() => null);
  if (m && Date.now() - m.mtimeMs < MISSING_TTL) return null;
  const key = `${name}|${formats.join()}`;
  if (!inflight.has(key)) {
    inflight.set(key, slot(async () => {
      let transient = false;
      for (const ext of formats) {
        for (const base of SOURCES) {
          try {
            const r = await fetch(`${base}/${ext}/${name}.${ext}`, { signal: AbortSignal.timeout(10_000) });
            if (r.ok) {
              const buf = Buffer.from(await r.arrayBuffer());
              await writeFile(join(dir(), `${name}.${ext}`), buf);
              return { ext, buf };
            }
            if (r.status !== 404) transient = true;
          } catch { transient = true; }
        }
      }
      if (!transient) await writeFile(marker, '404');
      return null;
    }).finally(() => inflight.delete(key)));
  }
  return inflight.get(key)!;
}

export default async function iconRoutes(app: FastifyInstance) {
  const viewer = { preHandler: requireAuth() };
  const operator = { preHandler: requireAuth({ role: 'operator' }) };

  app.get('/api/icons/search', viewer, async (req) => {
    const q = String((req.query as { q?: string }).q ?? '').toLowerCase().trim();
    const names = await loadIndex();
    if (!q) return names.slice(0, 60);
    const starts = names.filter((n) => n.startsWith(q));
    const has = names.filter((n) => !n.startsWith(q) && n.includes(q));
    return [...starts, ...has].slice(0, 60);
  });

  app.get('/api/icons/di/:name', viewer, async (req, reply) => {
    const name = (req.params as { name: string }).name.toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,80}$/.test(name)) fail(400, 'bad icon name');
    // for clients that cannot draw SVG
    const formats = (req.query as { format?: string }).format === 'png' ? ['png'] : ['svg', 'png'];
    const icon = await getIcon(name, formats);
    if (!icon) fail(404, 'icon not found');
    return reply.type(TYPES[icon!.ext]).header('cache-control', 'public, max-age=604800').send(icon!.buf);
  });

  // ---------- custom icons ----------
  app.get('/api/icons/custom', viewer, async () => {
    await mkdir(customDir(), { recursive: true });
    // one entry per icon, even when it is stored as PNG and SVG
    return [...new Set((await readdir(customDir())).filter((f) => /\.(png|webp|jpeg|svg)$/.test(f)).map((f) => f.replace(/\.\w+$/, '')))];
  });
  app.get('/api/icons/custom/:id', viewer, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!/^[\w-]{1,40}$/.test(id)) fail(400, 'bad id');
    const fmt = (req.query as { format?: string }).format;
    for (const ext of fmt === 'png' ? ['png', 'webp', 'jpeg'] : ['svg', 'png', 'webp', 'jpeg']) {
      const p = join(customDir(), `${id}.${ext}`);
      if (existsSync(p)) return reply.type(TYPES[ext]).header('cache-control', 'public, max-age=31536000, immutable').header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox").send(await readFile(p));
    }
    fail(404, 'icon not found');
  });
  /** The browser converts uploads to a small PNG; SVG is kept as well for the sharpest look on the web. */
  app.post('/api/icons/custom', operator, async (req) => {
    const b = parse(z.object({ png: z.string().max(400_000), svg: z.string().max(200_000).optional() }), req.body);
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(b.png);
    if (!m) fail(400, 'Send a PNG image');
    await mkdir(customDir(), { recursive: true });
    // the same picture uploaded twice keeps one id
    const png = Buffer.from(m![1], 'base64');
    const id = createHash('sha256').update(png).digest('hex').slice(0, 12);
    await writeFile(join(customDir(), `${id}.png`), png);
    if (b.svg && /^<svg[\s>]/i.test(b.svg.trim()) && !/<script|on\w+\s*=|javascript:/i.test(b.svg)) await writeFile(join(customDir(), `${id}.svg`), b.svg);
    return { id, icon: `custom:${id}` };
  });
  app.delete('/api/icons/custom/:id', operator, async (req) => {
    const id = (req.params as { id: string }).id;
    if (!/^[\w-]{1,40}$/.test(id)) fail(400, 'bad id');
    for (const ext of ['png', 'webp', 'jpeg', 'svg']) await rm(join(customDir(), `${id}.${ext}`), { force: true });
    return { ok: true };
  });
}

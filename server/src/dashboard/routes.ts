import type { FastifyInstance, FastifyRequest } from 'fastify';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { db, audit } from '../db.ts';
import { config } from '../config.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { docker } from '../docker/client.ts';
import { toContainerInfo } from '../docker/stacks.ts';
import { log } from '../log.ts';
import { connect as tlsConnect } from 'node:tls';

const viewer = { preHandler: requireAuth() };
const operator = { preHandler: requireAuth({ role: 'operator' }) };
const who = (req: FastifyRequest) => ({ userId: req.user?.id, username: req.user?.username, ip: req.ip });

interface BoardRow { id: number; name: string; icon: string | null; position: number; data: string; updated_at: number }
const toApi = (r: BoardRow) => ({ id: r.id, name: r.name, icon: r.icon, position: r.position, data: JSON.parse(r.data), updatedAt: r.updated_at });

const tile = z.object({ id: z.string().max(40), type: z.string().max(20) }).passthrough();
const boardData = z.object({
  sections: z.array(z.object({ id: z.string().max(40), title: z.string().max(80), collapsed: z.boolean().optional(), tiles: z.array(tile).max(200) }).passthrough()).max(50),
  settings: z.object({}).passthrough().default({}),
});

const id = () => Math.random().toString(36).slice(2, 10);
export function seedBoards() {
  const n = (db.prepare('SELECT COUNT(*) n FROM boards').get() as { n: number }).n;
  if (n) return;
  const data = {
    settings: { monochromeIcons: true },
    sections: [
      { id: id(), title: 'Overview', tiles: [
        { id: id(), type: 'clock', w: 1, h: 1 },
        { id: id(), type: 'system', w: 2, h: 1 },
        { id: id(), type: 'search', w: 2, h: 1, engine: 'https://duckduckgo.com/?q=%s' },
      ] },
      { id: id(), title: 'Apps', tiles: [
        { id: id(), type: 'note', w: 2, h: 1, title: 'Welcome to Trinity', text: 'Press Edit to add apps, or import them from Docker.' },
      ] },
    ],
  };
  db.prepare('INSERT INTO boards (name, icon, position, data, updated_at) VALUES (?,?,?,?,?)').run('Home', 'home', 0, JSON.stringify(data), Date.now());
}

// ---------- reachability checks ----------
const pingCache = new Map<string, { at: number; result: { ok: boolean; status?: number; ms?: number; error?: string } }>();
function ping(url: string): Promise<{ ok: boolean; status?: number; ms?: number; error?: string }> {
  const hit = pingCache.get(url);
  if (hit && Date.now() - hit.at < 20_000) return Promise.resolve(hit.result);
  return new Promise((resolve) => {
    const started = performance.now();
    let u: URL;
    try { u = new URL(url); } catch { return resolve({ ok: false, error: 'bad url' }); }
    const done = (r: { ok: boolean; status?: number; ms?: number; error?: string }) => { pingCache.set(url, { at: Date.now(), result: r }); resolve(r); };
    const fn = u.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = fn(u, { method: 'GET', timeout: 5000, rejectUnauthorized: false, headers: { 'user-agent': 'Trinity-Healthcheck' } }, (res) => {
      res.destroy();
      done({ ok: (res.statusCode ?? 500) < 500, status: res.statusCode, ms: Math.round(performance.now() - started) });
    });
    req.on('timeout', () => { req.destroy(); done({ ok: false, error: 'timeout' }); });
    req.on('error', (e) => done({ ok: false, error: (e as NodeJS.ErrnoException).code ?? e.message }));
    req.end();
  });
}

// ---------- http or https? ask the port instead of guessing from its number ----------
const protoCache = new Map<string, { at: number; proto: 'https' | 'http' | null }>();
function tryTls(host: string, port: number) {
  return new Promise<'https' | 'http' | null>((resolve) => {
    let settled = false;
    const done = (v: 'https' | 'http' | null) => { if (!settled) { settled = true; sock.destroy(); resolve(v); } };
    const sock = tlsConnect({ host, port, servername: /^[\d.]+$|:/.test(host) ? undefined : host, rejectUnauthorized: false, timeout: 1500 }, () => done('https'));
    // reachable but the TLS handshake failed: it speaks something else (plain HTTP)
    sock.on('error', (e: NodeJS.ErrnoException) => done(['ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND', 'ETIMEDOUT', 'ENETUNREACH'].includes(e.code ?? '') ? null : 'http'));
    sock.on('timeout', () => done(null));
  });
}
async function defaultGateway() {
  try {
    const t = await readFile('/proc/net/route', 'utf8');
    const hex = t.split('\n').map((l) => l.split('\t')).find((c) => c[1] === '00000000')?.[2];
    return hex ? hex.match(/../g)!.reverse().map((h) => parseInt(h, 16)).join('.') : null;
  } catch { return null; }
}
export async function protocolOf(host: string, port: number, privatePort: number) {
  const key = `${host}:${port}`;
  const hit = protoCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.proto ?? guess(privatePort);
  let proto = await tryTls(host, port);
  if (!proto) { const gw = await defaultGateway(); if (gw) proto = await tryTls(gw, port); }
  protoCache.set(key, { at: Date.now(), proto });
  return proto ?? guess(privatePort);
}
const guess = (p: number) => ([443, 8443, 9443, 8006, 5001, 10443].includes(p) ? 'https' : 'http');

export default async function dashboardRoutes(app: FastifyInstance) {
  app.get('/api/boards', viewer, async () => (db.prepare('SELECT * FROM boards ORDER BY position, id').all() as unknown as BoardRow[]).map(toApi));

  app.get('/api/boards/:id', viewer, async (req) => {
    const r = db.prepare('SELECT * FROM boards WHERE id = ?').get(Number((req.params as { id: string }).id)) as BoardRow | undefined;
    return r ? toApi(r) : fail(404, 'Board not found');
  });

  app.post('/api/boards', operator, async (req) => {
    const b = parse(z.object({ name: z.string().min(1).max(60), icon: z.string().max(40).optional() }), req.body);
    const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM boards').get() as { p: number }).p;
    const data = { settings: { monochromeIcons: true }, sections: [{ id: id(), title: 'Apps', tiles: [] }] };
    const r = db.prepare('INSERT INTO boards (name, icon, position, data, updated_at) VALUES (?,?,?,?,?)').run(b.name, b.icon ?? null, pos, JSON.stringify(data), Date.now());
    audit({ ...who(req), action: 'board.create', target: b.name });
    return toApi(db.prepare('SELECT * FROM boards WHERE id = ?').get(Number(r.lastInsertRowid)) as unknown as BoardRow);
  });

  app.put('/api/boards/:id', operator, async (req) => {
    const bid = Number((req.params as { id: string }).id);
    const b = parse(z.object({ name: z.string().min(1).max(60), icon: z.string().max(40).nullable().optional(), data: boardData }), req.body);
    const json = JSON.stringify(b.data);
    if (json.length > 1_000_000) fail(400, 'Board is too large');
    const r = db.prepare('UPDATE boards SET name = ?, icon = ?, data = ?, updated_at = ? WHERE id = ?').run(b.name, b.icon ?? null, json, Date.now(), bid);
    if (!r.changes) fail(404, 'Board not found');
    audit({ ...who(req), action: 'board.update', target: b.name });
    return toApi(db.prepare('SELECT * FROM boards WHERE id = ?').get(bid) as unknown as BoardRow);
  });

  app.post('/api/boards/reorder', operator, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.number()) }), req.body);
    const st = db.prepare('UPDATE boards SET position = ? WHERE id = ?');
    ids.forEach((bid, i) => st.run(i, bid));
    return { ok: true };
  });

  app.delete('/api/boards/:id', operator, async (req) => {
    const bid = Number((req.params as { id: string }).id);
    if ((db.prepare('SELECT COUNT(*) n FROM boards').get() as { n: number }).n <= 1) fail(400, 'Keep at least one board');
    db.prepare('DELETE FROM boards WHERE id = ?').run(bid);
    audit({ ...who(req), action: 'board.delete', target: String(bid) });
    return { ok: true };
  });

  /** Reachability of the board's app tiles. Only URLs saved on the board are probed. */
  app.get('/api/boards/:id/status', viewer, async (req) => {
    const r = db.prepare('SELECT data FROM boards WHERE id = ?').get(Number((req.params as { id: string }).id)) as { data: string } | undefined;
    if (!r) fail(404, 'Board not found');
    const data = JSON.parse(r!.data) as { sections: { tiles: { id: string; type: string; url?: string; pingUrl?: string; ping?: boolean }[] }[] };
    const targets = data.sections.flatMap((s) => s.tiles).filter((t) => t.type === 'app' && t.ping !== false && (t.pingUrl || t.url));
    const results = await Promise.all(targets.map(async (t) => [t.id, await ping((t.pingUrl || t.url)!)] as const));
    return Object.fromEntries(results);
  });

  /** Suggest tiles from running containers (published ports and trinity.* labels). */
  app.get('/api/boards/discover', { preHandler: requireAuth({ docker: true }) }, async (req) => {
    const host = req.hostname.replace(/:\d+$/, '');
    const list = (await docker.listContainers({ all: false }).catch(() => [])).map((c) => ({ c: toContainerInfo(c), labels: c.Labels ?? {} }));
    const out = await Promise.all(list.map(async ({ c, labels }) => {
      if (labels['trinity.enable'] === 'false' || labels['trinity.helper']) return null;
      const port = c.ports.find((p) => p.public && p.type === 'tcp');
      let url = labels['trinity.url'] ?? null;
      if (!url && port) url = `${await protocolOf(host, port.public!, port.private)}://${host}:${port.public}`;
      if (!url) return null;
      const base = c.image.split('@')[0].split(':')[0].split('/').pop()!;
      return {
        title: labels['trinity.name'] ?? c.service ?? c.name,
        url, icon: labels['trinity.icon'] ?? `di:${base}`, description: labels['trinity.description'] ?? '',
        group: labels['trinity.group'] ?? c.project ?? 'Apps', container: c.name,
      };
    }));
    return out.filter(Boolean);
  });

}

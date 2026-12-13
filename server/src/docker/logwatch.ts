// Search through the logs of every container, and alert rules that watch the live logs for a pattern.
import type { FastifyInstance } from 'fastify';
import { PassThrough } from 'node:stream';
import { settings, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { notify } from '../notify/notify.ts';
import { docker, bus } from './client.ts';
import { isSelf } from './self.ts';

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const nameOf = (c: { Names?: string[]; Id: string }) => (c.Names?.[0] ?? c.Id).replace(/^\//, '');

/** Docker's non-TTY log format interleaves 8-byte frame headers. */
function demux(buf: Buffer, tty: boolean) {
  if (tty) return buf.toString('utf8');
  let out = '', i = 0;
  while (i + 8 <= buf.length) { const n = buf.readUInt32BE(i + 4); out += buf.subarray(i + 8, i + 8 + n).toString('utf8'); i += 8 + n; }
  return out;
}

function matcher(pattern: string, regex: boolean) {
  if (!regex) { const p = pattern.toLowerCase(); return (l: string) => l.toLowerCase().includes(p); }
  let re: RegExp;
  try { re = new RegExp(pattern, 'i'); } catch (e) { return fail(400, `Invalid pattern: ${(e as Error).message}`); }
  return (l: string) => re.test(l);
}

// ---------- alert rules ----------
export interface LogRule { id: string; name: string; pattern: string; regex: boolean; stacks: string[]; cooldown: number; enabled: boolean }
const rules = () => settings.get<LogRule[]>('log_alerts', []);
const followed = new Map<string, { destroy(): void }>();
const lastHit = new Map<string, number>();

function check(c: { id: string; name: string; project?: string }, line: string) {
  const clean = line.replace(ANSI, '');
  for (const r of rules()) {
    if (!r.enabled || (r.stacks.length && !r.stacks.includes(c.project ?? ''))) continue;
    let hit = false;
    try { hit = matcher(r.pattern, r.regex)(clean); } catch { continue; }
    if (!hit) continue;
    const key = `${r.id}:${c.name}`;
    if (Date.now() - (lastHit.get(key) ?? 0) < r.cooldown * 60_000) continue;
    lastHit.set(key, Date.now());
    notify('containers', { title: `${c.name}: ${r.name}`, body: clean.trim().slice(0, 400), level: 'warning', link: c.project ? `/docker/stacks/${c.project}` : `/docker/containers/${c.id}` });
  }
}

async function follow(id: string) {
  if (followed.has(id) || isSelf(id)) return;
  const ct = docker.getContainer(id);
  const info = await ct.inspect().catch(() => null);
  if (!info?.State.Running) return;
  const meta = { id, name: info.Name.replace(/^\//, ''), project: info.Config.Labels?.['com.docker.compose.project'] };
  const stream = (await ct.logs({ follow: true, stdout: true, stderr: true, since: Math.floor(Date.now() / 1000), tail: 0 }).catch(() => null)) as unknown as (NodeJS.ReadableStream & { destroy(): void }) | null;
  if (!stream) return;
  followed.set(id, stream);
  const text = new PassThrough();
  if (info.Config.Tty) stream.pipe(text); else docker.modem.demuxStream(stream, text, text);
  let rest = '';
  text.on('data', (d: Buffer) => {
    const parts = (rest + d.toString('utf8')).split('\n');
    rest = parts.pop()!.slice(-8000);
    for (const l of parts) if (l) check(meta, l);
  });
  const end = () => { followed.delete(id); };
  stream.on('end', end);
  stream.on('error', end);
}

/** Follows every running container while at least one rule is on; stops following when none is. */
async function sync() {
  const on = rules().some((r) => r.enabled);
  if (!on) { for (const s of followed.values()) s.destroy(); followed.clear(); return; }
  const running = await docker.listContainers().catch(() => []);
  for (const c of running) await follow(c.Id).catch(() => {});
}

export function startLogWatch() {
  bus.on('event', (e: { type: string; action?: string; id?: string }) => {
    if (e.type === 'container' && e.action === 'start' && e.id && rules().some((r) => r.enabled)) follow(e.id).catch(() => {});
  });
  setTimeout(() => sync().catch(() => {}), 5000).unref();
}

export default async function logRoutes(app: FastifyInstance) {
  const viewer = { preHandler: requireAuth({ docker: true }) };
  const admin = { preHandler: requireAuth({ role: 'admin', docker: true }) };

  /** Lines matching `q` in the logs of every container, newest first. */
  app.get('/api/docker/logsearch', viewer, async (req) => {
    const q = parse(z.object({ q: z.string().min(2).max(300), since: z.enum(['15m', '1h', '6h', '24h', '7d']).default('1h'), regex: z.enum(['0', '1']).default('0'), stopped: z.enum(['0', '1']).default('0') }), req.query);
    const test = matcher(q.q, q.regex === '1');
    const since = Math.floor((Date.now() - { '15m': 9e5, '1h': 36e5, '6h': 216e5, '24h': 864e5, '7d': 6048e5 }[q.since]) / 1000);
    const cts = (await docker.listContainers({ all: q.stopped === '1' })).filter((c) => !c.Labels?.['trinity.helper']);
    const hits: { container: string; id: string; stack?: string; ts: string; line: string }[] = [];
    const counts: Record<string, number> = {};
    let i = 0;
    // a few containers at a time: big logs are read whole
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (i < cts.length) {
        const c = cts[i++];
        const info = await docker.getContainer(c.Id).inspect().catch(() => null);
        const buf = await docker.getContainer(c.Id).logs({ stdout: true, stderr: true, timestamps: true, since, tail: 20000, follow: false }).catch(() => null) as unknown as Buffer | null;
        if (!buf) continue;
        for (const raw of demux(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf)), !!info?.Config.Tty).split('\n')) {
          const sp = raw.indexOf(' ');
          const ts = raw.slice(0, sp), line = raw.slice(sp + 1).replace(ANSI, '');
          if (!line || !test(line)) continue;
          counts[nameOf(c)] = (counts[nameOf(c)] ?? 0) + 1;
          hits.push({ container: nameOf(c), id: c.Id, stack: c.Labels?.['com.docker.compose.project'], ts, line: line.slice(0, 2000) });
        }
      }
    }));
    hits.sort((a, b) => b.ts.localeCompare(a.ts));
    return { total: hits.length, counts, hits: hits.slice(0, 500), containers: cts.length };
  });

  app.get('/api/docker/logalerts', viewer, async () => ({ rules: rules(), following: followed.size }));
  app.put('/api/docker/logalerts', admin, async (req) => {
    const b = parse(z.object({ rules: z.array(z.object({
      id: z.string().max(20).optional(), name: z.string().min(1).max(60), pattern: z.string().min(2).max(300), regex: z.boolean().default(false),
      stacks: z.array(z.string().max(100)).max(100).default([]), cooldown: z.number().int().min(1).max(1440).default(15), enabled: z.boolean().default(true),
    })).max(50) }), req.body);
    for (const r of b.rules) matcher(r.pattern, r.regex);
    const next = b.rules.map((r) => ({ ...r, id: r.id ?? Math.random().toString(36).slice(2, 9) }));
    settings.set('log_alerts', next);
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'logs.alerts', detail: { count: next.length } });
    await sync();
    return { rules: next, following: followed.size };
  });
}

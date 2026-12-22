// One message a day or a week: outages, updates, backups and disk space.
import type { FastifyInstance } from 'fastify';
import { config } from '../config.ts';
import { db, settings } from '../db.ts';
import { log } from '../log.ts';
import { parse, z } from '../validate.ts';
import { requireAuth } from '../auth/sessions.ts';
import { nextRun } from '../automation/cron.ts';
import { hasUpdate, listStacks } from '../docker/stacks.ts';
import { disk } from '../system/routes.ts';
import { cmpVersion } from '../system/version.ts';
import { notify } from './notify.ts';

export interface DigestConf { every: 'off' | 'day' | 'week'; hour: number; weekday: number }
const conf = () => settings.get<DigestConf>('digest', { every: 'off', hour: 8, weekday: 1 });
const cron = (c: DigestConf) => `0 ${c.hour} * * ${c.every === 'week' ? c.weekday : '*'}`;

const some = (xs: string[], n = 6) => xs.slice(0, n).join(', ') + (xs.length > n ? ` and ${xs.length - n} more` : '');
const span = (ms: number) => (ms < 5_400_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${(ms / 3_600_000).toFixed(1)} h`);

/** What happened since `from`; `bad` when something needs a look. */
export async function buildDigest(from: number) {
  const lines: string[] = [];
  let bad = false;

  const mons = db.prepare('SELECT id, name FROM monitors WHERE enabled = 1 ORDER BY name').all() as { id: number; name: string }[];
  if (mons.length) {
    const downNow: string[] = [], outages: string[] = [];
    for (const m of mons) {
      const beats = db.prepare('SELECT ts, status FROM monitor_beats WHERE monitor_id = ? AND ts >= ? AND status != 2 ORDER BY ts').all(m.id, from) as { ts: number; status: number }[];
      let times = 0, ms = 0;
      beats.forEach((b, i) => {
        if (b.status !== 0) return;
        if (beats[i - 1]?.status !== 0) times++;
        ms += (beats[i + 1]?.ts ?? Date.now()) - b.ts;
      });
      if (beats.at(-1)?.status === 0) downNow.push(m.name);
      if (times) outages.push(`${m.name} ${times > 1 ? `${times}x, ` : ''}${span(ms)}`);
    }
    lines.push(downNow.length ? `Down right now: ${some(downNow)}` : `Monitors: all ${mons.length} up`);
    if (outages.length) lines.push(`Outages: ${some(outages)}`);
    bad ||= downNow.length > 0;
  }

  const stacks = await listStacks().then((x) => x.stacks, () => null);
  if (!stacks) { lines.push('Docker: not reachable'); bad = true; } else {
    const ups = stacks.filter(hasUpdate).map((s) => s.name);
    lines.push(ups.length ? `Updates: ${some(ups)}` : 'Updates: none waiting');
    const ill = stacks.flatMap((s) => s.containers).filter((c) => c.health === 'unhealthy' || c.state === 'restarting').map((c) => c.name);
    if (ill.length) { lines.push(`Unhealthy containers: ${some(ill)}`); bad = true; }
  }
  const newer = settings.get<{ version: string } | null>('version_latest', null);
  if (newer && cmpVersion(newer.version, config.version) > 0) lines.push(`Trinity ${newer.version} is out, this server runs ${config.version}`);

  const jobs = db.prepare("SELECT name, last_run, last_status FROM schedules WHERE enabled = 1 AND json_extract(action, '$.type') IN ('backup','verify') ORDER BY name").all() as { name: string; last_run: number | null; last_status: string | null }[];
  const wrong = jobs.filter((j) => j.last_run && !['ok', 'running'].includes(j.last_status ?? '')).map((j) => `${j.name} (${j.last_status})`);
  if (wrong.length) { lines.push(`Backups with problems: ${some(wrong)}`); bad = true; } else if (jobs.length) {
    const last = Math.max(...jobs.map((j) => j.last_run ?? 0));
    lines.push(last ? `Backups: fine, last one ${span(Date.now() - last)} ago` : 'Backups: scheduled, none has run yet');
  } else lines.push('Backups: none scheduled');

  const count = (event: string) => (db.prepare("SELECT COUNT(*) n FROM notifications WHERE event = ? AND ts >= ? AND level = 'error'").get(event, from) as { n: number }).n;
  const crashes = count('containers'), failed = count('tasks');
  if (crashes) lines.push(`Container crashes: ${crashes}`);
  if (failed) lines.push(`Failed tasks: ${failed}`);

  const d = await disk(config.stacksDir);
  if (d) {
    const pct = Math.round((d.used / d.total) * 100);
    lines.push(`Disk: ${pct}% used, ${Math.round((d.total - d.used) / 1024 ** 3)} GB free`);
    bad ||= pct >= 90;
  }
  return { body: lines.join('\n'), bad };
}

export async function sendDigest(c = conf()) {
  const { body, bad } = await buildDigest(Date.now() - (c.every === 'week' ? 7 : 1) * 86_400_000);
  notify('digest', { title: `${c.every === 'week' ? 'Weekly' : 'Daily'} summary${bad ? ': needs a look' : ''}`, body, level: bad ? 'warning' : 'info', link: '/' });
}

/** Looks every minute whether it is time; one missed while Trinity was off is sent after the start. */
export function startDigest() {
  setInterval(() => {
    const c = conf();
    if (c.every === 'off') return;
    if (nextRun(cron(c), settings.get('digest_last', Date.now())) > Date.now()) return;
    settings.set('digest_last', Date.now());
    sendDigest(c).catch((e) => log.warn(`Summary: ${(e as Error).message}`));
  }, 60_000).unref();
}

export default async function digestRoutes(app: FastifyInstance) {
  const admin = { preHandler: requireAuth({ role: 'admin' }) };
  app.get('/api/notify/digest', admin, async () => conf());
  app.put('/api/notify/digest', admin, async (req) => {
    const c = parse(z.object({ every: z.enum(['off', 'day', 'week']), hour: z.number().int().min(0).max(23), weekday: z.number().int().min(0).max(6) }), req.body);
    settings.set('digest', c);
    settings.set('digest_last', Date.now());
    return c;
  });
  app.post('/api/notify/digest/send', admin, async () => { await sendDigest(); return { ok: true }; });
}

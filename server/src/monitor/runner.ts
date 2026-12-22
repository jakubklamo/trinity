// Runs every enabled monitor on its own interval, keeps history and raises notifications on changes.
import { db } from '../db.ts';
import { bus } from '../docker/client.ts';
import { notify } from '../notify/notify.ts';
import { quiet } from '../notify/maintenance.ts';
import { runCheck, type MonitorRow, type Config, type Result } from './checks.ts';

const timers = new Map<number, ReturnType<typeof setTimeout>>();
const state = new Map<number, { fails: number; status: number | null }>();
const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);

export const getMonitor = (id: number) => db.prepare('SELECT * FROM monitors WHERE id = ?').get(id) as MonitorRow | undefined;

function record(m: MonitorRow, status: number, r: Partial<Result>) {
  const ts = Date.now();
  db.prepare('INSERT INTO monitor_beats (monitor_id, ts, status, ping, message) VALUES (?,?,?,?,?)').run(m.id, ts, status, r.ping ?? null, r.message ?? null);
  if (status !== 2) {
    db.prepare(`INSERT INTO monitor_daily (monitor_id, day, up, down, ping_sum, ping_n) VALUES (?,?,?,?,?,?)
      ON CONFLICT(monitor_id, day) DO UPDATE SET up = up + excluded.up, down = down + excluded.down, ping_sum = ping_sum + excluded.ping_sum, ping_n = ping_n + excluded.ping_n`)
      .run(m.id, day(ts), status === 0 ? 0 : 1, status === 0 ? 1 : 0, r.ping ?? 0, r.ping != null ? 1 : 0);
  }
  bus.emit('event', { type: 'monitor', id: m.id, status });
}

/** Applies retries, stores the beat and notifies when a monitor goes down or comes back. */
export function apply(m: MonitorRow, r: Result) {
  const s = state.get(m.id) ?? { fails: 0, status: (db.prepare('SELECT status FROM monitor_beats WHERE monitor_id = ? AND status != 2 ORDER BY ts DESC LIMIT 1').get(m.id) as { status: number } | undefined)?.status ?? null };
  let status: number = r.status;
  // work in progress: not an outage, not in the uptime; if it is still down afterwards it counts from then
  if (r.status === 0 && quiet('monitors', `/monitor/${m.id}`)) return record(m, 2, { ...r, message: `Maintenance · ${r.message ?? 'down'}` });
  if (r.status === 0) {
    s.fails++;
    if (s.fails <= m.retries && s.status !== 0) status = 2; // retrying before calling it down
  } else s.fails = 0;
  record(m, status, r);
  if (status !== 2 && status !== s.status) {
    const link = `/monitor/${m.id}`;
    if (status === 0) notify('monitors', { title: `${m.name} is down`, body: r.message ?? '', link, level: 'error' });
    else if (status === 1 && s.status === 0) notify('monitors', { title: `${m.name} is back up`, body: r.message ?? '', link, level: 'success' });
    else if (status === 3 && s.status !== 3) notify('monitors', { title: `${m.name}: warning`, body: r.message ?? '', link, level: 'warning' });
    s.status = status;
  }
  state.set(m.id, s);
}

async function tick(id: number) {
  timers.delete(id);
  const m = getMonitor(id);
  if (!m || !m.enabled) return;
  if (m.type === 'push') {
    const last = db.prepare('SELECT ts FROM monitor_beats WHERE monitor_id = ? AND status = 1 ORDER BY ts DESC LIMIT 1').get(id) as { ts: number } | undefined;
    const lastAny = db.prepare('SELECT ts FROM monitor_beats WHERE monitor_id = ? ORDER BY ts DESC LIMIT 1').get(id) as { ts: number } | undefined;
    const grace = m.interval * 1000 * 1.5;
    // a new push monitor gets one full interval to receive its first heartbeat
    if (!lastAny && Date.now() - m.created_at < grace) { schedule(id, m.interval * 1000); return; }
    if ((!last || Date.now() - last.ts > grace) && (!lastAny || Date.now() - lastAny.ts > m.interval * 1000 * 0.9)) apply(m, { status: 0, message: last ? 'No heartbeat in time' : 'No heartbeat received yet' });
  } else {
    apply(m, await runCheck(m.type, m.target, JSON.parse(m.config) as Config));
  }
  schedule(id, m.interval * 1000);
}

function schedule(id: number, ms: number) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => tick(id).catch(() => schedule(id, 60_000)), ms));
}

/** (Re)start one monitor after it was created, edited, paused or resumed. */
export function reschedule(id: number, now = true) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  state.delete(id);
  const m = getMonitor(id);
  if (m?.enabled) schedule(id, now ? 500 : m.interval * 1000);
}

export function startMonitors() {
  const rows = db.prepare('SELECT id, interval FROM monitors WHERE enabled = 1').all() as { id: number; interval: number }[];
  rows.forEach((r, i) => schedule(r.id, 3000 + (i * 997) % Math.min(r.interval * 1000, 20_000))); // spread the first run
  setInterval(() => {
    db.prepare('DELETE FROM monitor_beats WHERE ts < ?').run(Date.now() - 7 * 86_400_000);
    db.prepare('DELETE FROM monitor_daily WHERE day < ?').run(day(Date.now() - 400 * 86_400_000));
  }, 3_600_000).unref();
}

/** Heartbeat from outside (cron job, backup script…): GET /api/push/<token>?status=up&msg=…&ping=… */
export function pushBeat(token: string, q: { status?: string; msg?: string; ping?: string }) {
  const m = db.prepare("SELECT * FROM monitors WHERE type = 'push' AND push_token = ?").get(token) as MonitorRow | undefined;
  if (!m || !m.enabled) return false;
  apply(m, { status: q.status === 'down' ? 0 : 1, message: (q.msg ?? 'Heartbeat').slice(0, 200), ping: Number(q.ping) || undefined });
  return true;
}

// Metrics history: host every 30 s, containers every 60 s, 10-minute rollups for 35 days.
import { db, settings } from '../db.ts';
import { config } from '../config.ts';
import { docker } from '../docker/client.ts';
import { hostCpu, memory, disk } from '../system/routes.ts';
import { notify } from '../notify/notify.ts';

const RAW_KEEP = 48 * 3_600_000;
const ROLL_KEEP = 35 * 86_400_000;
const insert = db.prepare('INSERT INTO metrics (ts, key, value, res) VALUES (?, ?, ?, 0)');

export interface Limits { cpu: number; mem: number; disk: number; minutes: number }
export const getLimits = () => settings.get<Limits>('metric_limits', { cpu: 90, mem: 90, disk: 90, minutes: 5 });

// how long each host value has been over its limit
const over = new Map<string, { since: number; alerted: boolean }>();
function checkLimit(key: 'cpu' | 'mem' | 'disk', value: number, label: string) {
  const lim = getLimits();
  const limit = lim[key];
  if (!limit || limit >= 100) return;
  const s = over.get(key);
  if (value < limit) {
    if (s?.alerted) notify('system', { title: `${label} back to normal`, body: `${label} is at ${value.toFixed(0)}% (limit ${limit}%).`, level: 'success', link: '/monitor/metrics' });
    over.delete(key);
    return;
  }
  if (!s) { over.set(key, { since: Date.now(), alerted: false }); return; }
  if (!s.alerted && Date.now() - s.since >= lim.minutes * 60_000) {
    s.alerted = true;
    notify('system', { title: `${label} at ${value.toFixed(0)}%`, body: `${label} has been over ${limit}% for ${lim.minutes} minutes.`, link: '/monitor/metrics' });
  }
}

async function sampleHost() {
  const ts = Date.now();
  const mem = await memory();
  const d = await disk(config.stacksDir);
  const cpu = hostCpu();
  const memPct = mem.total ? (mem.used / mem.total) * 100 : 0;
  insert.run(ts, 'host.cpu', cpu);
  insert.run(ts, 'host.mem', memPct);
  insert.run(ts, 'host.mem.bytes', mem.used);
  checkLimit('cpu', cpu, 'CPU');
  checkLimit('mem', memPct, 'Memory');
  if (d) {
    const pct = (d.used / d.total) * 100;
    insert.run(ts, 'host.disk', pct);
    checkLimit('disk', pct, 'Disk');
  }
}

// previous CPU counters per container, to compute usage from one-shot samples
const prev = new Map<string, { total: number; system: number }>();
const prevNet = new Map<string, { bytes: number; ts: number }>();
const memWarned = new Map<string, number>();
async function sampleContainers() {
  let list;
  try { list = await docker.listContainers(); } catch { return; }
  const ts = Date.now();
  const hostTotal = (await memory()).total;
  const queue = [...list];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      try {
        const st = await docker.getContainer(c.Id).stats({ stream: false, 'one-shot': true });
        const name = (c.Names[0] ?? c.Id).replace(/^\//, '');
        const total = st.cpu_stats.cpu_usage.total_usage, system = st.cpu_stats.system_cpu_usage ?? 0;
        const cpus = st.cpu_stats.online_cpus || 1;
        const p = prev.get(c.Id);
        if (p && system > p.system) insert.run(ts, `ct.cpu:${name}`, ((total - p.total) / (system - p.system)) * cpus * 100);
        prev.set(c.Id, { total, system });
        const cache = (st.memory_stats.stats as Record<string, number> | undefined)?.inactive_file ?? 0;
        const used = Math.max(0, (st.memory_stats.usage ?? 0) - cache);
        insert.run(ts, `ct.mem:${name}`, used);
        // close to its own memory limit: the kernel will start killing processes soon
        const limit = st.memory_stats.limit ?? 0;
        if (limit && limit < hostTotal * 0.95 && used / limit > 0.9 && Date.now() - (memWarned.get(name) ?? 0) > 6 * 3_600_000) {
          memWarned.set(name, Date.now());
          const project = c.Labels?.['com.docker.compose.project'];
          notify('containers', { title: `${name} is using ${Math.round((used / limit) * 100)}% of its memory limit`, body: `${(used / 1048576).toFixed(0)} MB of ${(limit / 1048576).toFixed(0)} MB. Raise the limit (Docker → container → Usage) or it may be killed (OOM).`, level: 'warning', link: project ? `/docker/stacks/${project}` : `/docker/containers/${c.Id}` });
        }
        // network traffic in + out, as bytes per second since the last sample
        const net = Object.values((st as { networks?: Record<string, { rx_bytes: number; tx_bytes: number }> }).networks ?? {}).reduce((n, x) => n + x.rx_bytes + x.tx_bytes, 0);
        const pn = prevNet.get(c.Id);
        if (pn && net >= pn.bytes && ts > pn.ts) insert.run(ts, `ct.net:${name}`, ((net - pn.bytes) * 1000) / (ts - pn.ts));
        prevNet.set(c.Id, { bytes: net, ts });
      } catch { /* container went away */ }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

function rollup() {
  const bucket = 600_000;
  const end = Math.floor(Date.now() / bucket) * bucket;
  const last = settings.get<number>('metrics_rolled', end - bucket);
  for (let b = last; b < end; b += bucket) {
    db.prepare('INSERT INTO metrics (ts, key, value, res) SELECT ?, key, AVG(value), 600 FROM metrics WHERE res = 0 AND ts >= ? AND ts < ? GROUP BY key').run(b, b, b + bucket);
  }
  settings.set('metrics_rolled', end);
  db.prepare('DELETE FROM metrics WHERE res = 0 AND ts < ?').run(Date.now() - RAW_KEEP);
  db.prepare('DELETE FROM metrics WHERE res = 600 AND ts < ?').run(Date.now() - ROLL_KEEP);
}

export function startMetrics() {
  setTimeout(() => sampleHost().catch(() => {}), 5000);
  setInterval(() => sampleHost().catch(() => {}), 30_000).unref();
  setInterval(() => sampleContainers().catch(() => {}), 60_000).unref();
  setTimeout(() => sampleContainers().catch(() => {}), 8000);
  setInterval(rollup, 600_000).unref();
}

const RANGES: Record<string, number> = { '1h': 3_600_000, '6h': 6 * 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 };

/** Series for the given keys, averaged into at most ~300 points. */
export function query(keys: string[], range: string) {
  const ms = RANGES[range] ?? RANGES['24h'];
  const from = Date.now() - ms;
  const res = ms > RAW_KEEP / 2 ? 600 : 0;
  const step = Math.max(res ? 600_000 : 30_000, Math.ceil(ms / 300));
  const out: Record<string, [number, number][]> = {};
  for (const k of keys.slice(0, 20)) {
    out[k] = (db.prepare('SELECT (ts / ?) * ? AS t, AVG(value) AS v FROM metrics WHERE key = ? AND res = ? AND ts >= ? GROUP BY ts / ? ORDER BY t')
      .all(step, step, k, res, from, step) as { t: number; v: number }[]).map((r) => [r.t, Math.round(r.v * 100) / 100]);
  }
  return { from, to: Date.now(), step, series: out };
}

/** Latest value and a short history for every container. */
export function containerOverview() {
  const since = Date.now() - 3_600_000;
  const rows = db.prepare("SELECT key, ts, value FROM metrics WHERE res = 0 AND ts >= ? AND key LIKE 'ct.%' ORDER BY ts").all(since) as { key: string; ts: number; value: number }[];
  const map = new Map<string, { name: string; cpu: number[]; mem: number[]; net: number[] }>();
  for (const r of rows) {
    const [kind, name] = r.key.slice(3).split(':');
    if (kind !== 'cpu' && kind !== 'mem' && kind !== 'net') continue;
    if (!map.has(name)) map.set(name, { name, cpu: [], mem: [], net: [] });
    map.get(name)![kind].push(Math.round(r.value * 100) / 100);
  }
  return [...map.values()].map((c) => ({ ...c, cpu: c.cpu.slice(-60), mem: c.mem.slice(-60), net: c.net.slice(-60) }));
}

/** Average and peak CPU, memory and traffic of every container over a period: who uses the most. */
export function topContainers(range: string) {
  const ms = RANGES[range] ?? RANGES['24h'];
  const res = ms > RAW_KEEP / 2 ? 600 : 0;
  const rows = db.prepare("SELECT key, AVG(value) avg, MAX(value) peak FROM metrics WHERE res = ? AND ts >= ? AND key LIKE 'ct.%' GROUP BY key").all(res, Date.now() - ms) as { key: string; avg: number; peak: number }[];
  const map = new Map<string, { name: string; cpu: number; cpuPeak: number; mem: number; memPeak: number; net: number }>();
  for (const r of rows) {
    const [kind, name] = r.key.slice(3).split(':');
    if (!map.has(name)) map.set(name, { name, cpu: 0, cpuPeak: 0, mem: 0, memPeak: 0, net: 0 });
    const m = map.get(name)!;
    if (kind === 'cpu') { m.cpu = r.avg; m.cpuPeak = r.peak; } else if (kind === 'mem') { m.mem = r.avg; m.memPeak = r.peak; } else if (kind === 'net') m.net = r.avg;
  }
  return [...map.values()];
}

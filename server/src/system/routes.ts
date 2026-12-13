import type { FastifyInstance } from 'fastify';
import { readFile, statfs } from 'node:fs/promises';
import os from 'node:os';
import { config } from '../config.ts';
import { requireAuth } from '../auth/sessions.ts';
import { getStacksMount } from '../docker/self.ts';

// CPU usage needs two samples; keep a rolling one.
let prev = sample();
let cpu = 0;
/** Host CPU usage in percent, sampled every 2 s. */
export const hostCpu = () => cpu;
function sample() {
  const t = os.cpus().reduce((a, c) => {
    const total = Object.values(c.times).reduce((x, y) => x + y, 0);
    return { idle: a.idle + c.times.idle, total: a.total + total };
  }, { idle: 0, total: 0 });
  return t;
}
setInterval(() => {
  const now = sample();
  const dt = now.total - prev.total;
  cpu = dt > 0 ? (1 - (now.idle - prev.idle) / dt) * 100 : 0;
  prev = now;
}, 2000).unref();

export async function memory() {
  try {
    const txt = await readFile('/proc/meminfo', 'utf8');
    const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(txt)?.[1] ?? 0) * 1024;
    return { total: kb('MemTotal'), used: kb('MemTotal') - kb('MemAvailable') };
  } catch {
    return { total: os.totalmem(), used: os.totalmem() - os.freemem() };
  }
}

export async function disk(path: string) {
  try {
    const s = await statfs(path);
    return { path, total: s.blocks * s.bsize, used: (s.blocks - s.bfree) * s.bsize };
  } catch { return null; }
}

export default async function systemRoutes(app: FastifyInstance) {
  app.get('/api/system', { preHandler: requireAuth() }, async () => ({
    cpu: Math.round(cpu * 10) / 10,
    cores: os.cpus().length,
    load: os.loadavg(),
    memory: await memory(),
    disks: (await Promise.all([disk(config.stacksDir), disk(config.dataDir)])).filter(Boolean),
    uptime: os.uptime(),
    hostname: process.env.TRINITY_HOSTNAME ?? os.hostname(),
    stacksMount: getStacksMount(),
  }));
  app.get('/api/version', async () => ({ name: 'Trinity', version: config.version }));
}

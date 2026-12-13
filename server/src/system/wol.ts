// Wake-on-LAN for machines on the dashboard, and whether they are up.
import type { FastifyInstance } from 'fastify';
import { createSocket } from 'node:dgram';
import { connect } from 'node:net';
import { audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { runCheck } from '../monitor/checks.ts';
import { docker } from '../docker/client.ts';
import { selfContainerId, runHelper } from '../docker/self.ts';

const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;
const packet = (mac: string) => {
  const m = Buffer.from(mac.replace(/[:-]/g, ''), 'hex');
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => m)]);
};

function sendHere(buf: Buffer, targets: string[]) {
  return new Promise<void>((resolve, reject) => {
    const s = createSocket('udp4');
    s.once('error', (e) => { s.close(); reject(e); });
    s.bind(() => {
      s.setBroadcast(true);
      let left = targets.length * 2;
      for (const a of targets) for (const p of [9, 7]) s.send(buf, p, a, () => { if (--left === 0) { s.close(); resolve(); } });
    });
  });
}

/** Broadcasts leave a bridge network only through the host: from a container, a short helper on the host network sends it. */
async function wake(mac: string, broadcast?: string) {
  const buf = packet(mac);
  const targets = [...new Set(['255.255.255.255', ...(broadcast ? [broadcast] : [])])];
  const id = selfContainerId();
  const hostNet = !id || (await docker.getContainer(id).inspect().catch(() => null))?.HostConfig.NetworkMode === 'host';
  if (hostNet) return sendHere(buf, targets);
  const script = `const d=require('dgram'),s=d.createSocket('udp4'),m=Buffer.from('${buf.toString('hex')}','hex'),t=${JSON.stringify(targets)};let n=t.length*2;s.bind(()=>{s.setBroadcast(true);for(const a of t)for(const p of [9,7])s.send(m,p,a,()=>{if(--n===0)s.close()})})`;
  const r = await runHelper({ cmd: ['node', '-e', script], binds: [], network: 'host' });
  if (r.code !== 0) throw new Error(`The helper could not send the packet (exit ${r.code})`);
}

/** Up if it answers a ping, or else one of the usual ports (ping may be blocked by its firewall). */
const seen = new Map<string, { at: number; v: { online: boolean; ms?: number } }>();
async function status(host: string) {
  const c = seen.get(host);
  if (c && c.at > Date.now() - 20_000) return c.v;
  let v: { online: boolean; ms?: number } = { online: false };
  const p = await runCheck('ping', host, { timeout: 2000 }).catch(() => null);
  if (p?.status === 1) v = { online: true, ms: p.ping };
  else {
    const t0 = Date.now();
    const ok = await Promise.any([22, 80, 443, 445, 3389, 5000].map((port) => new Promise<boolean>((res, rej) => {
      const s = connect({ host, port, timeout: 1500 }, () => { s.destroy(); res(true); });
      s.on('error', () => rej()); s.on('timeout', () => { s.destroy(); rej(); });
    }))).catch(() => false);
    if (ok) v = { online: true, ms: Date.now() - t0 };
  }
  seen.set(host, { at: Date.now(), v });
  return v;
}

export default async function wolRoutes(app: FastifyInstance) {
  app.post('/api/wol/wake', { preHandler: requireAuth({ role: 'operator' }) }, async (req) => {
    const b = parse(z.object({ mac: z.string().regex(MAC, 'MAC address like aa:bb:cc:dd:ee:ff'), broadcast: z.string().regex(/^(\d{1,3}\.){3}\d{1,3}$/).optional(), name: z.string().max(80).optional() }), req.body);
    try { await wake(b.mac, b.broadcast); } catch (e) { fail(502, `Could not send the wake-up packet: ${(e as Error).message}`); }
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'machine.wake', target: b.name ?? b.mac });
    return { ok: true };
  });
  app.get('/api/wol/status', { preHandler: requireAuth() }, async (req) => {
    const { host } = parse(z.object({ host: z.string().regex(/^[\w.:-]{1,253}$/, 'Host name or IP') }), req.query);
    return status(host);
  });
}

// UPS through NUT (Network UPS Tools): battery state, alerts, and stopping stacks before the battery runs out.
import { connect } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { db, settings, audit } from '../db.ts';
import { log } from '../log.ts';
import { fail } from '../util.ts';
import { parse, z } from '../validate.ts';
import { requireAuth } from '../auth/sessions.ts';
import { listStacks, getStack } from '../docker/stacks.ts';
import { queueAction } from '../docker/routes.ts';
import { notify } from '../notify/notify.ts';

export interface UpsConf { enabled: boolean; host: string; port: number; name: string; username: string; password: string; below: number; stacks: string[]; start: boolean }
export interface Ups { name: string; model: string; flags: string[]; charge: number | null; runtime: number | null; load: number | null; voltage: number | null }
/** Survives a restart: after the power cut Trinity must know what it had stopped. */
export interface PowerState { onBattery: boolean; stopped: string[] | null; replace: boolean }

const MASK = '••••••••';
const EMPTY: UpsConf = { enabled: false, host: '', port: 3493, name: '', username: '', password: '', below: 30, stacks: [], start: true };
const conf = () => ({ ...EMPTY, ...settings.get<Partial<UpsConf>>('ups', {}) });
const quote = (s: string) => `"${s.replace(/(["\\])/g, '\\$1')}"`;

/** Reads the variables of one UPS; without a name the first one the server knows. */
export function readUps(c: Pick<UpsConf, 'host' | 'port' | 'name' | 'username' | 'password'>): Promise<Ups> {
  return new Promise((resolve, reject) => {
    const s = connect({ host: c.host, port: c.port });
    const vars: Record<string, string> = {};
    let name = c.name, buf = '';
    const end = (e?: Error) => {
      s.destroy();
      if (e) return reject(e);
      const num = (k: string) => { const v = parseFloat(vars[k]); return Number.isFinite(v) ? v : null; };
      resolve({
        name, model: [vars['ups.mfr'] ?? vars['device.mfr'], vars['ups.model'] ?? vars['device.model']].filter(Boolean).join(' ') || name,
        flags: (vars['ups.status'] ?? '').split(' ').filter(Boolean), charge: num('battery.charge'), runtime: num('battery.runtime'), load: num('ups.load'), voltage: num('input.voltage'),
      });
    };
    s.setTimeout(8000, () => end(new Error('The NUT server does not answer')));
    s.on('error', (e: NodeJS.ErrnoException) => end(new Error(e.code === 'ECONNREFUSED' ? `Nothing listens on ${c.host}:${c.port}. Is upsd running, with a LISTEN line for this address?` : e.message)));
    s.on('close', () => end(new Error('The NUT server closed the connection')));
    s.on('connect', () => {
      if (c.username) s.write(`USERNAME ${quote(c.username)}\nPASSWORD ${quote(c.password)}\n`);
      s.write(name ? `LIST VAR ${quote(name)}\n` : 'LIST UPS\n');
    });
    s.on('data', (d) => {
      buf += d;
      if (buf.length > 200_000) return end(new Error('Unexpected answer from the NUT server'));
      const lines = buf.split('\n');
      buf = lines.pop()!;
      for (const l of lines) {
        const err = /^ERR (\S+)/.exec(l)?.[1];
        if (err) return end(new Error(({ 'UNKNOWN-UPS': `There is no UPS called ${name}`, 'ACCESS-DENIED': 'NUT refused the user name or password', 'DATA-STALE': 'NUT has lost contact with the UPS', 'DRIVER-NOT-CONNECTED': 'The NUT driver is not running' } as Record<string, string>)[err] ?? `NUT: ${err}`));
        const v = /^VAR \S+ (\S+) "(.*)"\s*$/.exec(l);
        if (v) vars[v[1]] = v[2].replace(/\\(.)/g, '$1');
        else if (!name && l.startsWith('UPS ')) name = l.split(' ')[1];
        else if (l.startsWith('END LIST UPS')) { if (!name) return end(new Error('The NUT server has no UPS')); s.write(`LIST VAR ${quote(name)}\n`); }
        else if (l.startsWith('END LIST VAR')) return end();
      }
    });
  });
}

export interface PowerActions { stop(stacks: string[]): Promise<string[]>; start(stacks: string[]): Promise<void>; tell(title: string, body: string, level: 'warning' | 'error' | 'success'): void }

/** One reading: tells about changes, stops the stacks when the battery is low and starts them when it has recovered. */
export async function powerStep(u: Ups, c: Pick<UpsConf, 'below' | 'stacks' | 'start'>, was: PowerState, act: PowerActions): Promise<PowerState> {
  const now: PowerState = { onBattery: u.flags.includes('OB'), stopped: was.stopped, replace: u.flags.includes('RB') };
  const left = [u.charge === null ? '' : `${u.charge}%`, u.runtime === null ? '' : `about ${Math.max(1, Math.round(u.runtime / 60))} min left`].filter(Boolean).join(', ');
  if (now.onBattery && !was.onBattery) act.tell('Power is out', `Running from the battery of ${u.model}${left ? `: ${left}` : ''}.`, 'warning');
  if (was.onBattery && u.flags.includes('OL')) act.tell('Power is back', `${u.model} is on mains again${left ? `, battery ${left}` : ''}.`, 'success');
  // neither on mains nor on battery (off, no answer from the driver): nothing is known, keep what was
  if (!now.onBattery && !u.flags.includes('OL')) now.onBattery = was.onBattery;
  if (now.replace && !was.replace) act.tell('The UPS battery needs replacing', `${u.model} reports a worn battery.`, 'warning');

  const low = now.onBattery && (u.flags.includes('LB') || u.flags.includes('FSD') || (u.charge !== null && u.charge <= c.below));
  if (low && !now.stopped && c.stacks.length) {
    now.stopped = await act.stop(c.stacks);
    if (now.stopped.length) act.tell('Battery is low, stopping stacks', `${left ? `${left}. ` : ''}Stopping ${now.stopped.join(', ')}.`, 'error');
  }
  // wait for some charge, so that a second cut does not hit starting databases
  if (now.stopped && u.flags.includes('OL') && !now.onBattery && (u.charge === null || u.charge >= Math.min(c.below + 10, 95))) {
    if (c.start && now.stopped.length) { await act.start(now.stopped); act.tell('Starting stacks again', `${now.stopped.join(', ')}`, 'success'); }
    now.stopped = null;
  }
  return now;
}

const actions: PowerActions = {
  async stop(names) {
    const run = (await listStacks()).stacks.filter((s) => names.includes(s.name) && !s.self && s.containers.some((x) => x.state === 'running'));
    run.forEach((s) => queueAction(s, 'stop'));
    return run.map((s) => s.name);
  },
  async start(names) { for (const n of names) { const s = await getStack(n).catch(() => null); if (s) queueAction(s, 'start'); } },
  tell: (title, body, level) => notify('system', { title, body, level, link: '/monitor/ups' }),
};

let last: { at: number; ups?: Ups; error?: string } | null = null;
let lost = 0; // when the NUT server stopped answering
let told = false;
let sampled = 0;

async function poll() {
  const c = conf();
  if (!c.enabled || !c.host) { last = null; return; }
  try {
    const ups = await readUps(c);
    last = { at: Date.now(), ups };
    lost = 0; told = false;
    const was = settings.get<PowerState>('ups_state', { onBattery: false, stopped: null, replace: false });
    const now = await powerStep(ups, c, was, actions);
    if (JSON.stringify(now) !== JSON.stringify(was)) settings.set('ups_state', now);
    if (Date.now() - sampled >= 60_000) {
      sampled = Date.now();
      const add = db.prepare('INSERT INTO metrics (ts, key, value, res) VALUES (?, ?, ?, 0)');
      if (ups.charge !== null) add.run(sampled, 'ups.charge', ups.charge);
      if (ups.load !== null) add.run(sampled, 'ups.load', ups.load);
    }
  } catch (e) {
    last = { at: Date.now(), ups: last?.ups, error: (e as Error).message };
    lost ||= Date.now();
    if (!told && Date.now() - lost > 5 * 60_000) { told = true; actions.tell('The UPS cannot be read', `${(e as Error).message}. Stacks are not stopped by a power cut until this works again.`, 'warning'); }
  }
}

export function startUps() {
  const next = () => poll().catch((e) => log.warn(`UPS: ${(e as Error).message}`)).finally(() => setTimeout(next, 15_000).unref());
  setTimeout(next, 5000).unref();
}

export default async function upsRoutes(app: FastifyInstance) {
  const admin = { preHandler: requireAuth({ role: 'admin' }) };
  const word = z.string().max(200).regex(/^[^\r\n\0]*$/);
  const body = z.object({
    enabled: z.boolean(), host: word, port: z.number().int().min(1).max(65535), name: z.string().max(100).regex(/^[\w.-]*$/, 'Letters, numbers, dot and dash only'), username: word, password: word,
    below: z.number().int().min(5).max(95), stacks: z.array(z.string().max(100)).max(500), start: z.boolean(),
  });
  const given = (x: unknown) => { const b = parse(body, x); return b.password === MASK ? { ...b, password: conf().password } : b; };

  app.get('/api/ups', { preHandler: requireAuth() }, async () => {
    const c = conf();
    if (!c.enabled) return { enabled: false };
    return { enabled: true, ...last, below: c.below, stops: c.stacks.length, stopped: settings.get<PowerState | null>('ups_state', null)?.stopped ?? null };
  });
  app.get('/api/ups/config', admin, async () => { const c = conf(); return { ...c, password: c.password ? MASK : '' }; });
  app.post('/api/ups/test', admin, async (req) => { try { return await readUps(given(req.body)); } catch (e) { return fail(400, (e as Error).message); } });
  app.put('/api/ups/config', admin, async (req) => {
    const b = given(req.body);
    if (b.enabled && !b.host) fail(400, 'Address of the NUT server is required');
    settings.set('ups', b);
    if (!b.enabled) settings.set('ups_state', { onBattery: false, stopped: null, replace: false });
    audit({ userId: req.user!.id, username: req.user!.username, action: 'settings.ups', ip: req.ip });
    last = null;
    await poll();
    return { ok: true };
  });
}

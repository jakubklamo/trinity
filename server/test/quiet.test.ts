import { app, user } from './http.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { db, settings } from '../src/db.ts';
import { apply, getMonitor } from '../src/monitor/runner.ts';
import { quiet } from '../src/notify/maintenance.ts';
import { buildDigest } from '../src/notify/digest.ts';
import { powerStep, readUps, type PowerState, type Ups } from '../src/system/ups.ts';

after(() => app.close());
const op = await user('oper', 'operator');
const monitor = (name: string) => Number(db.prepare("INSERT INTO monitors (name, type, target, config, interval, retries, enabled, position, created_at) VALUES (?,'http','http://x','{}',60,0,1,0,0)").run(name).lastInsertRowid);
const feed = () => (db.prepare("SELECT title FROM notifications WHERE event = 'monitors' ORDER BY id").all() as { title: string }[]).map((x) => x.title);

test('maintenance: chosen things are quiet, a monitor that is down is no outage, security is never quiet', async () => {
  const a = monitor('A'), b = monitor('B');
  assert.equal((await op.call('PUT', '/api/maintenance', { minutes: 30, all: false })).status, 400);
  assert.equal((await op.call('PUT', '/api/maintenance', { minutes: 30, all: false, stacks: ['media'], monitors: [a] })).status, 200);
  assert.deepEqual([quiet('containers', '/docker/stacks/media'), quiet('containers', '/docker/stacks/media2'), quiet('monitors', `/monitor/${a}`), quiet('monitors', `/monitor/${b}`)], [true, false, true, false]);
  apply(getMonitor(a)!, { status: 1 }); apply(getMonitor(b)!, { status: 1 });
  apply(getMonitor(a)!, { status: 0 }); apply(getMonitor(b)!, { status: 0 });
  assert.deepEqual(feed(), ['B is down']);
  assert.equal((db.prepare('SELECT SUM(down) d FROM monitor_daily WHERE monitor_id = ?').get(a) as { d: number }).d, 0);
  await op.call('DELETE', '/api/maintenance');
  apply(getMonitor(a)!, { status: 0 });
  assert.deepEqual(feed(), ['B is down', 'A is down'], 'still down afterwards: now it is told');
  await op.call('PUT', '/api/maintenance', { minutes: 30, all: true });
  assert.deepEqual([quiet('system'), quiet('security')], [true, false]);
  settings.set('maintenance', { ...settings.get<object>('maintenance', {}), until: Date.now() - 1 });
  assert.equal(quiet('system'), false, 'it ends by itself');
});

test('the summary names what was down and what is wrong', async () => {
  db.exec('DELETE FROM monitors; DELETE FROM monitor_beats');
  const m = monitor('Films');
  const now = Date.now();
  [[60, 1], [50, 0], [40, 0], [30, 1], [20, 0], [10, 1]].forEach(([min, s]) => db.prepare('INSERT INTO monitor_beats (monitor_id, ts, status) VALUES (?,?,?)').run(m, now - min * 60_000, s));
  db.prepare("INSERT INTO schedules (name, cron, action, enabled, last_run, last_status, created_at) VALUES ('Nightly', '0 3 * * *', '{\"type\":\"backup\"}', 1, ?, '1 of 4 failed', 0)").run(now);
  const { body, bad } = await buildDigest(now - 86_400_000);
  assert.match(body, /Monitors: all 1 up\nOutages: Films 2x, 30 min/);
  assert.match(body, /Backups with problems: Nightly \(1 of 4 failed\)/);
  assert.ok(bad);
});

test('reading a UPS from a NUT server', async () => {
  const srv = createServer((s) => {
    s.on('error', () => undefined);
    s.on('data', (d) => {
      const t = String(d);
      if (t.includes('PASSWORD "bad"')) return s.write('ERR ACCESS-DENIED\n');
      if (t.includes('LIST UPS')) s.write('BEGIN LIST UPS\nUPS rack "Rack"\nEND LIST UPS\n');
      if (t.includes('LIST VAR "rack"')) { s.write('BEGIN LIST VAR rack\nVAR rack battery.charge "87"\nVAR rack ups.mo'); setTimeout(() => s.write('del "Back-UPS \\"700\\""\nVAR rack ups.status "OB DISCHRG"\nVAR rack battery.runtime "1380"\nEND LIST VAR rack\n'), 20); }
      if (t.includes('LIST VAR "other"')) s.write('ERR UNKNOWN-UPS\n');
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const c = { host: '127.0.0.1', port: (srv.address() as { port: number }).port, name: '', username: '', password: '' };
  assert.deepEqual(await readUps(c), { name: 'rack', model: 'Back-UPS "700"', flags: ['OB', 'DISCHRG'], charge: 87, runtime: 1380, load: null, voltage: null });
  await assert.rejects(readUps({ ...c, name: 'other' }), /no UPS called other/);
  await assert.rejects(readUps({ ...c, username: 'x', password: 'bad' }), /refused/);
  srv.close();
});

test('a power cut: tell, stop once when low, start again only when the battery has recovered', async () => {
  const did: string[] = [];
  const act = { stop: async (s: string[]) => { did.push(`stop ${s}`); return s; }, start: async (s: string[]) => { did.push(`start ${s}`); }, tell: (t: string) => { did.push(t); } };
  const c = { below: 30, stacks: ['media', 'cloud'], start: true };
  let s: PowerState = { onBattery: false, stopped: null, replace: false };
  const step = async (flags: string, charge: number | null) => { s = await powerStep({ name: 'u', model: 'U', flags: flags.split(' '), charge, runtime: null, load: null, voltage: null } as Ups, c, s, act); return did.splice(0); };
  assert.deepEqual(await step('OL', 100), []);
  assert.deepEqual(await step('OB', 80), ['Power is out']);
  assert.deepEqual(await step('OB', 31), []);
  assert.deepEqual(await step('OB', 30), ['stop media,cloud', 'Battery is low, stopping stacks']);
  assert.deepEqual(await step('OB LB', 10), []);
  assert.deepEqual(await step('OFF', null), [], 'no information is not "power is back"');
  assert.deepEqual(await step('OL CHRG', 12), ['Power is back']);
  assert.deepEqual(await step('OL CHRG', 40), ['start media,cloud', 'Starting stacks again']);
  assert.deepEqual(s, { onBattery: false, stopped: null, replace: false });
  assert.deepEqual(await step('OB LB', null), ['Power is out', 'stop media,cloud', 'Battery is low, stopping stacks'], 'without a percentage the UPS itself says when');
});

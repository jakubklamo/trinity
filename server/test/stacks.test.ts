import { stacksDir } from './env.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, statSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSnapshot, restoreSnapshot, isConfigFile } from '../src/docker/snapshots.ts';
import { oneShots, pullImages, statusOf, writeAtomic, type ContainerInfo, type StackSummary } from '../src/docker/stacks.ts';
import { missedSchedules, notUp, type ScheduleRow } from '../src/automation/runner.ts';
import { nextJob } from '../src/jobs.ts';

const stack = (dir: string, over: Partial<StackSummary> = {}): StackSummary => ({
  name: 'app', dir, composeFile: 'compose.yaml', files: [join(dir, 'compose.yaml')], builds: [], managed: true, status: 'running', services: ['app'],
  containers: [], hasEnv: false, folder: '', self: false, updates: 0, ...over,
});
const ct = (service: string, state: string, more: Partial<ContainerInfo> = {}): ContainerInfo =>
  ({ id: service, name: service, service, image: 'x', imageId: 'x', state, status: '', created: 0, ports: [], ...more });

test('a rollback puts config back and leaves databases alone', async () => {
  const dir = join(stacksDir, 'app');
  mkdirSync(dir);
  writeFileSync(join(dir, 'compose.yaml'), 'services: { app: { image: "a:1" } }\n');
  writeFileSync(join(dir, '.env'), 'NAME=žltý\r\n');
  const open = () => new DatabaseSync(join(dir, 'app.db'));
  let d = open(); d.exec('CREATE TABLE t (v TEXT); INSERT INTO t VALUES (\'old\')'); d.close();
  const snap = await createSnapshot(stack(dir), 'manual', null, 'test');
  assert.deepEqual([...snap.files].sort(), ['.env', 'compose.yaml']);

  writeFileSync(join(dir, 'compose.yaml'), 'services: { app: { image: "a:2" } }\n');
  writeFileSync(join(dir, '.env'), 'NAME=x\n');
  d = open(); d.exec('INSERT INTO t VALUES (\'new\')'); d.close();
  await restoreSnapshot(stack(dir), snap.id, () => {});
  assert.match(readFileSync(join(dir, 'compose.yaml'), 'utf8'), /a:1/);
  assert.equal(readFileSync(join(dir, '.env'), 'utf8'), 'NAME=žltý\r\n');
  d = open();
  assert.equal((d.prepare('SELECT COUNT(*) n FROM t').get() as { n: number }).n, 2);
  d.close();
});

test('what counts as config', () => {
  assert.ok(isConfigFile('acme.json', Buffer.from('{}')));
  assert.ok(!isConfigFile('app.db', Buffer.from('text')));
  assert.ok(!isConfigFile('app.log', Buffer.from('text')));
  assert.ok(!isConfigFile('logo.png', Buffer.from([0x89, 0, 1])));
});

test('writing a file keeps its mode', { skip: process.platform === 'win32' && 'no file modes on Windows' }, async () => {
  const p = join(stacksDir, 'acme.json');
  writeFileSync(p, '{}'); chmodSync(p, 0o600);
  await writeAtomic(p, '{"a":1}');
  assert.equal(statSync(p).mode & 0o777, 0o600);
  await writeAtomic(join(stacksDir, 'new.env'), 'A=1');
  assert.equal(statSync(join(stacksDir, 'new.env')).mode & 0o777, 0o600);
});

test('a finished one-shot container does not fail an update', () => {
  const up = ct('app', 'running', { health: 'healthy' });
  const done = ct('migrate', 'exited', { exitCode: 0 });
  assert.equal(notUp([up, done], new Set(['app'])).length, 0);
  assert.equal(notUp([up, done], new Set(['app', 'migrate'])).length, 1, 'it was a running service before');
  assert.equal(notUp([up, ct('migrate', 'exited', { exitCode: 1 })], new Set(['app'])).length, 1);
  assert.equal(notUp([ct('app', 'running', { health: 'unhealthy' })], new Set()).length, 1);
});

test('one-shot services and the status of their stack', () => {
  const once = oneShots({ app: { depends_on: { migrate: { condition: 'service_completed_successfully' }, db: { condition: 'service_started' } } }, migrate: {}, db: { restart: 'always' }, init: { restart: 'no' } });
  assert.deepEqual(once.sort(), ['init', 'migrate']);
  const cs = [ct('app', 'running'), ct('migrate', 'exited', { exitCode: 0 })];
  assert.equal(statusOf(cs, once), 'running');
  assert.equal(statusOf(cs, []), 'partial');
  assert.equal(statusOf([cs[1]], once), 'stopped');
});

test('updating builds what is built from source', async () => {
  const calls = async (builds: string[], service?: string) => { const out: string[] = []; await pullImages(stack('/x', { builds }), service, async (a) => { out.push(a.join(' ')); return 0; }); return out; };
  assert.deepEqual(await calls([]), ['pull']);
  assert.deepEqual(await calls(['app']), ['pull --ignore-buildable', 'build --pull']);
  assert.deepEqual(await calls(['app'], 'app'), ['build --pull app']);
  assert.deepEqual(await calls(['app'], 'db'), ['pull db']);
});

test('backups run next to other tasks, never on the same stack, and Trinity restarts alone', () => {
  const j = (state: 'queued' | 'running', o: { stack?: string; background?: boolean; exclusive?: boolean; coordinator?: boolean } = {}) => ({ state, coordinator: o.coordinator, stack: o.stack, background: !!o.background, exclusive: !!o.exclusive });
  const restart = j('queued', { stack: 'b' });
  assert.equal(nextJob([j('running', { stack: 'a', background: true }), restart], 1), restart);
  assert.equal(nextJob([j('running', { stack: 'b', background: true }), restart], 1), undefined);
  assert.equal(nextJob([j('running', { background: true }), j('queued', { background: true })], 1), undefined);
  assert.equal(nextJob([j('running'), restart], 1), undefined);
  const self = j('queued', { stack: 'trinity', exclusive: true });
  assert.equal(nextJob([j('running', { background: true }), self, restart], 1), undefined);
  assert.equal(nextJob([self, restart], 1), self);
  assert.equal(nextJob([j('running', { exclusive: true }), restart], 1), undefined);
  const move = j('running', { coordinator: true });
  assert.equal(nextJob([move, self, restart], 1), restart, 'moving a stack never waits for its own steps');
  assert.equal(nextJob([move, self], 1), undefined);
});

test('schedules missed while Trinity was off', () => {
  const at = (h: number, m = 0) => new Date(2026, 0, 5, h, m).getTime();
  const row = (catch_up: number, cron = '0 4 * * *') => ({ id: 1, name: 'n', cron, action: '{}', enabled: 1, catch_up, last_run: null, last_status: null, created_by: null, created_at: 0 }) as ScheduleRow;
  assert.equal(missedSchedules([row(1)], at(3, 59), at(4, 1)).length, 1);
  assert.equal(missedSchedules([row(1)], at(4, 0), at(4, 5)).length, 0, 'it already ran');
  assert.equal(missedSchedules([row(1)], at(1), at(2)).length, 0);
  assert.equal(missedSchedules([row(0)], at(3), at(5)).length, 0);
  assert.equal(missedSchedules([row(1, 'broken')], at(3), at(5)).length, 0);
});

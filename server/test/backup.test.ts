import { app, user } from './http.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/config.ts';
import { literal, parseLs, restorePlan, saveDatabase, sortMounts } from '../src/backup/restic.ts';
import { applyRestore, checkRestorable, schema } from '../src/backup/self-restore.ts';

const owner = await user('owner', 'admin');
const admin = await user('second', 'admin');
after(() => app.close());

test('what a backup holds: volumes, and folders outside the stack to decide about', () => {
  const m = (type: string, source: string, service = 'a', name?: string) => ({ type, source, service, name });
  assert.deepEqual(sortMounts([
    m('volume', '/var/lib/docker/volumes/app_db/_data', 'db', 'app_db'), m('bind', '/opt/stacks/app/config'), m('bind', '/opt/stacks/app'),
    m('bind', '/opt/stacks/app-data', 'a'), m('bind', '/srv/media', 'a'), m('bind', '/srv/media', 'b'), m('bind', '/var/run/docker.sock'), m('bind', '/run/podman/podman.sock'),
    m('bind', '/'), m('bind', '/proc'), m('bind', '/etc/localtime'), m('bind', '/etc/letsencrypt'), m('tmpfs', ''),
  ], '/opt/stacks/app'), {
    volumes: ['app_db'],
    outside: [{ path: '/etc/letsencrypt', services: ['a'] }, { path: '/opt/stacks/app-data', services: ['a'] }, { path: '/srv/media', services: ['a', 'b'] }],
  });
});

test('a restore writes only to the places it was saved from, also when the folder has moved', () => {
  assert.deepEqual(restorePlan(['/host/srv/shared', '/opt/stacks/app', '/volumes/app_db'], '/srv/stacks/app'), {
    volumes: ['app_db'], outside: ['/srv/shared'],
    binds: ['/srv/stacks/app:/opt/stacks/app', 'app_db:/volumes/app_db', '/srv/shared:/host/srv/shared'],
    include: ['--include', '/host/srv/shared', '--include', '/opt/stacks/app', '--include', '/volumes/app_db'],
  });
  assert.equal(literal('/a/we[i]rd *dir?'), '/a/we\\[i\\]rd \\*dir\\?');
});

test('the listing of a folder in a backup', () => {
  // as restic 0.18.1 prints it
  const text = ['{"time":"2026-12-22T11:46:43Z","paths":["/s"],"message_type":"snapshot","struct_type":"snapshot"}',
    '{"name":"s","type":"dir","path":"/s","message_type":"node"}', '{"name":"b.txt","type":"file","path":"/s/b.txt","size":3,"mtime":"2026-12-22T11:46:39Z"}',
    '{"name":"empty","type":"file","path":"/s/empty"}', '{"name":"z","type":"dir","path":"/s/z"}', '{"name":"deep","type":"file","path":"/s/z/deep","size":1}', ''].join('\n');
  assert.deepEqual(parseLs(text, '/s/').map((e) => [e.name, e.dir, e.size]), [['z', true, undefined], ['b.txt', false, 3], ['empty', false, 0]]);
});

test('Trinity itself: a consistent copy is saved, checked and switched in at the next start', async () => {
  const dir = join(config.dataDir, 'elsewhere');
  const ready = join(dir, 'restore', 'ready');
  mkdirSync(join(ready, 'icons'), { recursive: true });
  await saveDatabase(join(ready, 'trinity.db'));
  writeFileSync(join(ready, 'icons', 'a.png'), 'new');
  writeFileSync(join(dir, 'trinity.db'), 'old database');
  writeFileSync(join(dir, 'trinity.db-wal'), 'old log');
  checkRestorable(join(ready, 'trinity.db'));
  assert.equal(applyRestore(dir), true);
  assert.ok(!existsSync(join(dir, 'trinity.db-wal')), 'the old log must not be replayed into the new database');
  const d = new DatabaseSync(join(dir, 'trinity.db'), { readOnly: true });
  assert.equal((d.prepare("SELECT username FROM users WHERE id = 1").get() as { username: string }).username, 'owner');
  d.close();
  assert.equal(readFileSync(join(dir, 'trinity.db.before-restore'), 'utf8'), 'old database');
  assert.equal(readFileSync(join(dir, 'icons', 'a.png'), 'utf8'), 'new');
  assert.equal(applyRestore(dir), false);
});

test('a file that is no Trinity database, or a newer one, is refused', async () => {
  const f = join(config.dataDir, 'x.db');
  writeFileSync(f, 'hello');
  assert.throws(() => checkRestorable(f), /not a usable/);
  await saveDatabase(f);
  const d = new DatabaseSync(f);
  d.prepare('UPDATE schema_version SET v = ?').run(schema.version + 1);
  d.close();
  assert.throws(() => checkRestorable(f), /newer version/);
});

test("only the owner, with the password, gets Trinity's database", async () => {
  assert.equal((await owner.call('GET', '/api/backup/self/download')).body.code, 'ELEVATION_REQUIRED');
  await admin.elevate(); await owner.elevate();
  assert.equal((await admin.call('GET', '/api/backup/self/download')).status, 403);
  const r = await owner.call('GET', '/api/backup/self/download');
  assert.equal(r.status, 200);
  assert.match(r.body as string, /^SQLite format 3/);
  const up = await app.inject({ method: 'POST', url: '/api/backup/self/restore', payload: Buffer.from('nonsense'), headers: { 'content-type': 'application/octet-stream', 'x-trinity': '1', cookie: `trinity_session=${owner.raw}` } });
  assert.equal(up.statusCode, 400);
  assert.ok(!existsSync(join(config.dataDir, 'restore')), 'nothing is left waiting for the next start');
});

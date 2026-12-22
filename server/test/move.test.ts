import { app, user } from './http.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { db } from '../src/db.ts';
import { getJob } from '../src/jobs.ts';

const admin = await user('boss', 'admin');
const servers: Server[] = [];
after(() => { servers.forEach((s) => s.close()); return app.close(); });

const repo = { snaps: [] as { id: string; time: string }[] };
/** A Trinity on another machine, as far as moving a stack goes. */
async function agent(name: string, o: { version?: string; stacks?: string[]; repo?: typeof repo; fails?: string } = {}) {
  const did: string[] = [];
  const jobs: { id: string; state: string }[] = [];
  const srv = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const path = req.url!.split('?')[0];
    const send = (x: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
    if (req.method === 'POST') {
      const b = JSON.parse(raw);
      const what = path === '/api/backup/run' ? `backup${b.stop ? ' stopped' : ''}` : path === '/api/backup/receive' ? `receive ${b.snapshot}` : path.split('/').pop()!;
      did.push(what);
      const ok = !o.fails || !what.startsWith(o.fails);
      if (ok && what.startsWith('backup')) (o.repo ?? repo).snaps.unshift({ id: `s${(o.repo ?? repo).snaps.length + 1}`, time: new Date().toISOString() });
      jobs.push({ id: String(jobs.length), state: ok ? 'ok' : 'failed' });
      return send({ job: jobs.at(-1) });
    }
    if (path === '/api/version') return send({ version: o.version ?? '1.2.0' });
    if (path === '/api/jobs') return send(jobs);
    if (path === '/api/backup/repos') return send([{ id: 7, name: 'nas', kind: 'local', location: '/mnt/nas' }]);
    if (path === '/api/backup/snapshots') return send((o.repo ?? repo).snaps);
    if (path === '/api/stacks') return send({ stacks: (o.stacks ?? []).map((n) => ({ name: n })) });
    send({ self: false, containers: [{ state: 'running' }] });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const id = db.prepare('INSERT INTO hosts (name, url, token, created_at) VALUES (?,?,?,0)').run(name, `http://127.0.0.1:${(srv.address() as { port: number }).port}`, 'x').lastInsertRowid;
  return { id: String(id), did };
}
async function move(from: string, to: string) {
  const r = await admin.call('POST', '/api/hosts/move', { stack: 'app', from, to, repo: 7 });
  return r.status === 200 ? getJob(r.body.job.id)!.done : `${r.status} ${r.body.error}`;
}

test('moving a stack: copied while it runs, again when stopped, started there, then taken down here', async () => {
  const a = await agent('a', { stacks: ['app'] }), b = await agent('b');
  assert.equal(await move(a.id, b.id), 0);
  assert.deepEqual([a.did, b.did], [['backup', 'backup stopped', 'down'], ['receive s2']]);
});

test('when anything fails the original keeps running', async () => {
  const a = await agent('c', { stacks: ['app'] }), b = await agent('d', { fails: 'receive' });
  assert.equal(await move(a.id, b.id), 1);
  assert.deepEqual(a.did, ['backup', 'backup stopped', 'start']);

  const c = await agent('e', { stacks: ['app'], fails: 'backup stopped' });
  assert.equal(await move(c.id, b.id), 1);
  assert.equal(c.did.at(-1), 'start');

  // the same path on two machines is not the same drive
  const d = await agent('f', { stacks: ['app'] }), e = await agent('g', { repo: { snaps: [] } });
  assert.equal(await move(d.id, e.id), 1);
  assert.deepEqual([d.did, e.did], [['backup'], []]);
});

test('moves that cannot work are refused before anything happens', async () => {
  const a = await agent('h', { stacks: ['app'] }), old = await agent('i', { version: '1.1.0' }), has = await agent('j', { stacks: ['app'] });
  assert.match(String(await move(a.id, old.id)), /needs 1\.2/);
  assert.match(String(await move(a.id, has.id)), /already has a stack/);
  assert.match(String(await move('local', has.id)), /HTTP 404/); // it asks itself for the stack, not for its version
  assert.deepEqual(a.did, []);
});

// Moving a stack to another server: through a backup repository both can reach. The original is only taken down once the copy runs.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { enqueue, summary } from '../jobs.ts';
import { cmpVersion } from '../system/version.ts';
import { getHost, type HostRow } from './proxy.ts';
import { copyRepo, fetchFrom, sendTo } from './call.ts';

type Out = (s: string) => void;
interface Job { id: string; state: string }
interface Snap { id: string; time: string; server?: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default async function moveRoutes(app: FastifyInstance) {
  app.post('/api/hosts/move', { preHandler: requireAuth({ role: 'admin', docker: true }) }, async (req) => {
    const b = parse(z.object({ stack: z.string().min(1).max(200), from: z.string(), to: z.string(), repo: z.number(), folder: z.string().max(200).default('') }), req.body);
    if (b.from === b.to) fail(400, 'Choose another server');
    const host = (id: string): HostRow | null => (id === 'local' ? null : getHost(Number(id)) ?? fail(404, 'Unknown server'));
    const from = host(b.from), to = host(b.to);
    const names = { from: from?.name ?? 'this server', to: to?.name ?? 'this server' };
    const get = <T,>(h: HostRow | null, path: string) => fetchFrom(app, req, h, path, 120_000) as Promise<T>; // reading a remote repository takes a while
    for (const h of [from, to]) {
      if (!h) continue; // this Trinity can do it
      const { version } = await get<{ version: string }>(h, '/api/version').catch((e: Error) => fail(502, `${h.name}: ${e.message}`));
      if (cmpVersion(version, '1.2.0') < 0) fail(400, `Trinity on ${h.name} is ${version}. Moving a stack needs 1.2 or newer, update it first.`);
    }
    const src = await get<{ self: boolean; status: string; containers: { state: string }[] }>(from, `/api/stacks/${encodeURIComponent(b.stack)}`);
    if (src.self) fail(400, 'Trinity cannot move itself. Restore its backup on the new server instead.');
    if ((await get<{ stacks: { name: string }[] }>(to, '/api/stacks')).stacks.some((s) => s.name === b.stack)) fail(409, `${names.to} already has a stack called ${b.stack}`);
    const running = src.containers.some((c) => c.state === 'running');
    const repoThere = await copyRepo(app, req, from, b.repo, to);

    /** Starts a task on a server and waits for it, repeating its output here. */
    const task = async (h: HostRow | null, path: string, body: unknown, out: Out) => {
      const { job } = await sendTo(app, req, h, 'POST', path, body) as { job: Job };
      for (let lost = 0, wait = 250; ; wait = Math.min(wait * 2, 2000)) {
        await sleep(wait);
        const j = await get<Job[]>(h, '/api/jobs').then((l) => { lost = 0; return l.find((x) => x.id === job.id); }, (e: Error) => { if (++lost > 30) throw e; return undefined; });
        if (j && ['ok', 'failed', 'cancelled'].includes(j.state)) { if (j.state !== 'ok') out(`  ${j.state} on ${h?.name ?? 'this server'}, the output is in its task console\n`); return j.state === 'ok'; }
        if (!j && !lost) throw new Error(`The task on ${h?.name ?? 'this server'} is gone (was it restarted?)`);
      }
    };
    const newest = async (h: HostRow | null, repo: number, after: number) => (await get<Snap[]>(h, `/api/backup/snapshots?repo=${repo}&stack=${encodeURIComponent(b.stack)}&all=1`)).find((s) => Date.parse(s.time) >= after);
    const act = (action: string, out: Out) => task(from, `/api/stacks/${encodeURIComponent(b.stack)}/actions/${action}`, {}, out);

    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'stack.move', target: b.stack, detail: { from: names.from, to: names.to } });
    const job = enqueue({
      title: `Move ${b.stack} to ${names.to}`, user: { id: req.user!.id, username: req.user!.username }, coordinator: true,
      run: async (out) => {
        const began = Date.now() - 60_000 * 5; // clocks of two machines differ a little
        out(`1. Copying ${b.stack} while it keeps running\n`);
        if (!(await task(from, '/api/backup/run', { stack: b.stack, repo: b.repo, stop: false, tag: 'move' }, out))) return 1;
        const first = await newest(from, b.repo, began);
        if (!first || !(await get<Snap[]>(to, `/api/backup/snapshots?repo=${repoThere}&all=1`)).some((s) => s.id === first.id)) {
          out(`${names.to} cannot see that backup. Both servers need the same repository: S3, B2, a REST server, or a folder that is one shared drive. Nothing was changed.\n`);
          return 1;
        }
        out(`2. Stopping it on ${names.from} and copying what changed meanwhile\n`);
        const comeBack = async () => { if (running) { out(`Starting it on ${names.from} again\n`); await act('start', out); } };
        try {
          if (!(await task(from, '/api/backup/run', { stack: b.stack, repo: b.repo, stop: true, leaveStopped: true, tag: 'move' }, out))) { await comeBack(); return 1; }
          const last = await newest(to, repoThere, began);
          if (!last || last.id === first.id) throw new Error('The second copy is not in the repository');
          out(`3. Writing it on ${names.to}${running ? ' and starting it' : ''}\n`);
          if (!(await task(to, '/api/backup/receive', { stack: b.stack, repo: repoThere, snapshot: last.id, folder: b.folder, start: running }, out))) {
            out(`It did not come up on ${names.to}. What was copied stays there; delete it before you try again.\n`);
            await comeBack();
            return 1;
          }
        } catch (e) { out(`${(e as Error).message}\n`); await comeBack(); return 1; }
        // "down" and not just stopped: a stopped container with restart: always would come back with the next Docker restart
        if (running) { out(`4. Taking it down on ${names.from}; its folder and volumes stay\n`); await act('down', out); }
        out(`\n${b.stack} is on ${names.to}. Addresses, DNS and proxy records that point to ${names.from} have to be changed. Delete the old copy once everything works.\n`);
        return 0;
      },
    });
    return { job: summary(job) };
  });
}

// Scheduler: runs saved actions on cron schedules through the normal task queue.
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { db, settings } from '../db.ts';
import { log } from '../log.ts';
import { docker, bus } from '../docker/client.ts';
import { enqueue } from '../jobs.ts';
import { notify } from '../notify/notify.ts';
import { hasUpdate, listStacks, getStack, compose, pullImages, type StackSummary } from '../docker/stacks.ts';
import { gitFor, gitPull } from '../docker/git.ts';
import { createSnapshot, restoreSnapshot } from '../docker/snapshots.ts';
import { checkUpdates, refreshLocal } from '../docker/updates.ts';
import { queueAction, type Action } from '../docker/routes.ts';
import { runBackup, verifyRepo, getRepo, type Stopped } from '../backup/restic.ts';
import { nextRun } from './cron.ts';
import { scanAfterUpdate, scanAllJob } from '../docker/scan.ts';

export type ScheduleAction =
  | { type: 'update'; stacks: 'all' | 'with-updates' | string[]; rollback: boolean }
  | { type: 'stack'; stack: string; action: 'start' | 'stop' | 'restart' | 'recreate' | 'pull' }
  | { type: 'prune' }
  | { type: 'scan' }
  | { type: 'check-updates' }
  | { type: 'backup'; stacks: string[] | 'all'; repo: number; stop: boolean; keep: { daily: number; weekly: number; monthly: number } }
  | { type: 'verify'; repo: number; full: boolean }
  | { type: 'exec'; container: string; command: string };

export interface ScheduleRow { id: number; name: string; cron: string; action: string; enabled: number; catch_up: number; last_run: number | null; last_status: string | null; created_by: string | null; created_at: number }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Ct = StackSummary['containers'][number];
/** Containers that did not come up. One that exits with 0 has done its job, unless it was a running service before the update. */
export const notUp = (cs: Ct[], ranBefore: Set<string>) => cs.filter((c) =>
  c.health === 'unhealthy' || (c.state !== 'running' && !(c.state === 'exited' && c.exitCode === 0 && !ranBefore.has(c.service ?? c.name))));

/** Waits until every container of the stack runs (or has finished) and none is unhealthy; false after `timeout`. */
async function healthy(name: string, ranBefore: Set<string>, out: (s: string) => void, timeout = 120_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    await sleep(5000);
    const s = await getStack(name).catch(() => null);
    if (!s) return false;
    const bad = notUp(s.containers, ranBefore);
    const starting = s.containers.some((c) => c.health === 'starting');
    if (!bad.length && !starting && s.containers.length) { out('All containers are running and healthy.\n'); return true; }
    if (bad.some((c) => c.state === 'restarting' || c.state === 'exited' || c.state === 'dead')) {
      out(`Problem: ${bad.map((c) => `${c.service ?? c.name} ${c.state}`).join(', ')}\n`);
      if (Date.now() + 30_000 > until) return false;
    }
  }
  return false;
}

/** Update one stack; with `rollback` the previous files and images come back when it does not start cleanly. */
function autoUpdate(s: StackSummary, rollback: boolean, scheduleName: string) {
  return enqueue({
    title: `Auto-update ${s.name}`, stack: s.name,
    run: async (out) => {
      let cur = await getStack(s.name);
      if (!cur.composeFile) { out('Compose file not reachable, skipped.\n'); return 0; }
      if (cur.self) { out('Trinity\'s own stack is not updated automatically. Update it by hand.\n'); return 0; }
      const before = new Map(cur.containers.map((c) => [c.name, c.imageId]));
      const ranBefore = new Set(cur.containers.filter((c) => c.state === 'running').map((c) => c.service ?? c.name));
      const snap = await createSnapshot(cur, 'auto', `before scheduled update (${scheduleName})`, 'scheduler');
      out(`Snapshot ${snap.id} saved\n`);
      const git = cur.git?.pullOnUpdate ? gitFor(cur.dir) : undefined;
      const pulled = git ? await gitPull(git, out) : { ok: true, changed: false };
      if (!pulled.ok) return 1;
      if (pulled.changed) cur = await getStack(s.name);
      if ((await pullImages(cur, undefined, (args) => { out(`$ docker compose ${args.join(' ')}\n`); return compose(cur, args, out); })) !== 0) return 1;
      out('$ docker compose up -d --remove-orphans\n');
      const code = await compose(cur, ['up', '-d', '--remove-orphans'], out);
      const after = await getStack(s.name);
      const changed = pulled.changed || after.containers.some((c) => before.get(c.name) !== c.imageId);
      refreshLocal();
      if (code === 0 && !changed) { out('Already up to date.\n'); return 0; }
      if (code === 0 && (await healthy(s.name, ranBefore, out))) {
        notify('updates', { title: `${s.name} updated`, body: `Scheduled update “${scheduleName}” finished.`, level: 'success', link: `/docker/stacks/${s.name}` });
        scanAfterUpdate(s.name);
        return 0;
      }
      if (!rollback) return code || 1;
      out(`\nThe update did not start cleanly. Rolling back to ${snap.id}…\n`);
      await restoreSnapshot(await getStack(s.name), snap.id, out);
      const rb = await compose(await getStack(s.name), ['up', '-d', '--remove-orphans'], out);
      notify('updates', { title: `${s.name} rolled back`, body: `The scheduled update did not start cleanly, the previous version is running again${rb === 0 ? '' : ' (rollback had errors, check the stack)'}.`, level: 'error', link: `/docker/stacks/${s.name}` });
      refreshLocal();
      return 1;
    },
  });
}

async function execIn(container: string, command: string, out: (s: string) => void) {
  const c = docker.getContainer(container);
  const ex = await c.exec({ Cmd: ['sh', '-c', command], AttachStdout: true, AttachStderr: true });
  const stream = await ex.start({ hijack: true, stdin: false });
  const sink = new PassThrough();
  sink.on('data', (d: Buffer) => out(d.toString()));
  docker.modem.demuxStream(stream, sink, sink);
  await new Promise((r) => stream.on('end', r));
  return (await ex.inspect()).ExitCode ?? 0;
}

/** Turns a schedule into queued jobs. Returns the number of jobs. */
export async function runSchedule(row: ScheduleRow) {
  const a = JSON.parse(row.action) as ScheduleAction;
  const jobs: Promise<number>[] = [];
  switch (a.type) {
    case 'update': {
      const { stacks } = await listStacks();
      const pick = stacks.filter((s) => s.composeFile && s.status !== 'inactive' && !s.self
        && (a.stacks === 'all' || (a.stacks === 'with-updates' ? hasUpdate(s) : a.stacks.includes(s.name))));
      for (const s of pick) jobs.push(autoUpdate(s, a.rollback, row.name).done);
      break;
    }
    case 'stack': jobs.push(queueAction(await getStack(a.stack), a.action as Action).done); break;
    case 'check-updates': await checkUpdates('scheduled task'); break;
    case 'scan': jobs.push(scanAllJob(`${row.name}: security scan`).done); break;
    case 'prune':
      jobs.push(enqueue({
        title: 'Prune dangling images', run: (out) => new Promise((resolve) => {
          const p = spawn('docker', ['image', 'prune', '-f']);
          p.stdout.on('data', (d: Buffer) => out(d.toString()));
          p.stderr.on('data', (d: Buffer) => out(d.toString()));
          p.on('close', (c) => resolve(c ?? 1));
          p.on('error', (e) => { out(e.message); resolve(1); });
        }),
      }).done);
      break;
    case 'backup':
      // "all" also covers stacks added after the schedule was made
      for (const stack of a.stacks === 'all' ? (await listStacks()).stacks.filter((s) => s.dir).map((s) => s.name) : a.stacks) jobs.push(enqueue({ title: `Back up ${stack}`, stack, background: true, run: (out) => runBackup(stack, a.repo, { stop: a.stop, keep: a.keep }, out) }).done);
      break;
    case 'verify': {
      const repo = getRepo(a.repo);
      jobs.push(enqueue({ title: `Test the backups in ${repo.name}`, background: true, run: (out) => verifyRepo(a.repo, a.full, out) }).done);
      break;
    }
    case 'exec':
      jobs.push(enqueue({ title: `${row.name}: ${a.container}`, run: (out) => { out(`$ ${a.command}\n`); return execIn(a.container, a.command, out); } }).done);
      break;
  }
  const started = Date.now();
  db.prepare('UPDATE schedules SET last_run = ?, last_status = ? WHERE id = ?').run(started, jobs.length ? 'running' : 'ok', row.id);
  bus.emit('event', { type: 'schedules' });
  Promise.all(jobs).then((codes) => {
    const failed = codes.filter((c) => c !== 0).length;
    db.prepare('UPDATE schedules SET last_status = ? WHERE id = ? AND last_run = ?').run(failed ? `${failed} of ${codes.length} failed` : 'ok', row.id, started);
    if (failed) notify(a.type === 'backup' || a.type === 'verify' ? 'backups' : 'tasks', { title: `Scheduled task failed: ${row.name}`, body: `${failed} of ${codes.length} jobs failed. See the task console or the stack for details.`, link: '/automation' });
    bus.emit('event', { type: 'schedules' });
  });
  return jobs.length;
}

const due = new Map<number, number>();
export function forgetSchedule(id: number) { due.delete(id); }

/** Schedules that were due while Trinity was not running and should still happen. */
export function missedSchedules(rows: ScheduleRow[], seen: number, now: number) {
  return rows.filter((r) => { try { return !!r.catch_up && nextRun(r.cron, seen) <= now; } catch { return false; } });
}

/** After a restart: tidy up what was cut off, bring stacks back that a backup had stopped, and catch up on missed schedules. */
async function resume() {
  db.prepare("UPDATE schedules SET last_status = 'interrupted by a restart' WHERE last_status = 'running'").run();
  // helper containers of the previous run: finished ones, and backups nobody listens to any more (a restore or an update of Trinity goes on)
  for (const c of await docker.listContainers({ all: true, filters: { label: ['trinity.helper=true'] } }).catch(() => [])) {
    if (c.Created * 1000 < Date.now() - process.uptime() * 1000 && (c.State !== 'running' || /^restic .* backup --tag /.test(c.Command))) await docker.getContainer(c.Id).remove({ force: true }).catch(() => undefined);
  }
  for (const { stack, services } of settings.get<Stopped[]>('stopped_for_backup', [])) {
    const s = await getStack(stack).catch(() => null);
    if (s) enqueue({ title: `Start ${stack} again`, stack, run: (out) => { out(`Trinity restarted while this stack was stopped for a backup.\n$ docker compose start ${services.join(' ')}\n`); return compose(s, ['start', ...services], out); } });
  }
  settings.set('stopped_for_backup', []);
  const seen = settings.get('scheduler_seen', 0);
  const now = Date.now();
  if (!seen) return;
  for (const r of missedSchedules(db.prepare('SELECT * FROM schedules WHERE enabled = 1').all() as unknown as ScheduleRow[], seen, now)) {
    log.info(`Scheduled task missed while Trinity was off, running it now: ${r.name}`);
    start(r);
  }
}

function start(r: ScheduleRow) {
  runSchedule(r).catch((e) => {
    db.prepare('UPDATE schedules SET last_run = ?, last_status = ? WHERE id = ?').run(Date.now(), `error: ${(e as Error).message}`.slice(0, 200), r.id);
    notify('tasks', { title: `Scheduled task failed: ${r.name}`, body: (e as Error).message, link: '/automation' });
  });
}

export function startScheduler() {
  const tick = async () => {
    settings.set('scheduler_seen', Date.now());
    const rows = db.prepare('SELECT * FROM schedules WHERE enabled = 1').all() as unknown as ScheduleRow[];
    const now = Date.now();
    for (const r of rows) {
      try {
        if (!due.has(r.id)) due.set(r.id, nextRun(r.cron, now - 1000));
        if (due.get(r.id)! <= now) {
          due.set(r.id, nextRun(r.cron, now));
          log.info(`Scheduled task: ${r.name}`);
          start(r);
        }
      } catch (e) { log.warn(`Schedule ${r.name}: ${(e as Error).message}`); }
    }
  };
  setTimeout(() => {
    resume().catch((e) => log.warn(`Could not resume after the restart: ${(e as Error).message}`)).finally(() => { tick(); setInterval(tick, 20_000).unref(); });
  }, 15_000).unref();
}

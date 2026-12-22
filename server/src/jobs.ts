// Server-side task queue. Compose actions are queued and run in order (TRINITY_JOB_CONCURRENCY at a time,
// never two on the same stack), so a user can click "update" on several services and walk away.
import { config } from './config.ts';
import { bus } from './docker/client.ts';
import { log } from './log.ts';
import { token } from './util.ts';

export type JobState = 'queued' | 'running' | 'ok' | 'failed' | 'cancelled';
type Out = (s: string) => void;
type Listener = (e: { t: 'out'; d: string } | { t: 'exit'; code: number; state: JobState }) => void;

interface Job {
  id: string; title: string; stack?: string; userId?: number; username?: string;
  state: JobState; createdAt: number; startedAt?: number; finishedAt?: number; code?: number;
  output: string; run: (out: Out, signal: AbortSignal) => Promise<number>; listeners: Set<Listener>;
  /** long and read-only for the host (backups, scans): runs next to the others in a slot of its own */
  background: boolean;
  /** restarts Trinity itself: runs only when nothing else does */
  exclusive: boolean;
  /** only waits for other tasks (moving a stack): takes no slot, or it would wait for itself */
  coordinator: boolean;
  /** set for tasks that can be stopped while they run */
  abort?: AbortController;
  done: Promise<number>; resolve: (code: number) => void;
}

const MAX_OUTPUT = 300_000;
const KEEP_FINISHED = 60;
const jobs: Job[] = [];
const failureHooks: ((j: ReturnType<typeof summary>) => void)[] = [];
export const onJobFailed = (fn: (j: ReturnType<typeof summary>) => void) => failureHooks.push(fn);

export const summary = (j: Job) => ({
  id: j.id, title: j.title, stack: j.stack, username: j.username, state: j.state, createdAt: j.createdAt,
  startedAt: j.startedAt, finishedAt: j.finishedAt, code: j.code, stoppable: !!j.abort,
  position: j.state === 'queued' ? jobs.filter((x) => x.state === 'queued').indexOf(j) + 1 : undefined,
});

const announce = () => bus.emit('event', { type: 'jobs' });

export function enqueue(o: { title: string; stack?: string; user?: { id: number; username: string }; stoppable?: boolean; background?: boolean; exclusive?: boolean; coordinator?: boolean; run: (out: Out, signal: AbortSignal) => Promise<number> }) {
  let resolve!: (c: number) => void;
  const done = new Promise<number>((r) => { resolve = r; });
  const j: Job = {
    id: token(9), title: o.title, stack: o.stack, userId: o.user?.id, username: o.user?.username, state: 'queued', createdAt: Date.now(),
    output: '', run: o.run, listeners: new Set(), done, resolve, background: !!o.background, exclusive: !!o.exclusive, coordinator: !!o.coordinator, abort: o.stoppable ? new AbortController() : undefined,
  };
  jobs.push(j);
  if (jobs.filter((x) => x.state === 'queued').length > 1 || jobs.some((x) => x.state === 'running')) j.output = 'Waiting in queue…\n';
  announce();
  pump();
  return j;
}

type Slot = Pick<Job, 'state' | 'stack' | 'background' | 'exclusive'> & { coordinator?: boolean };
/** The next job that may start now, in queue order. */
export function nextJob<T extends Slot>(all: T[], concurrency: number): T | undefined {
  const running = all.filter((j) => j.state === 'running');
  if (running.some((j) => j.exclusive)) return;
  const busy = new Set(running.map((j) => j.stack).filter(Boolean));
  const coordinated = running.some((j) => j.coordinator);
  for (const j of all) {
    if (j.state !== 'queued') continue;
    if (j.exclusive && coordinated) continue; // the coordinator still has tasks to come, and they may be behind this one
    if (j.exclusive) return running.length ? undefined : j; // nothing behind it may overtake, or it would wait forever
    if (j.coordinator) return j;
    if (j.stack && busy.has(j.stack)) continue;
    if (running.filter((r) => !r.coordinator && r.background === j.background).length < (j.background ? 1 : concurrency)) return j;
  }
}

function pump() {
  for (let next = nextJob(jobs, config.jobConcurrency); next; next = nextJob(jobs, config.jobConcurrency)) start(next);
}

async function start(j: Job) {
  j.state = 'running';
  j.startedAt = Date.now();
  if (j.output === 'Waiting in queue…\n') j.output = '';
  announce();
  const out: Out = (s) => {
    j.output = (j.output + s).slice(-MAX_OUTPUT);
    j.listeners.forEach((l) => l({ t: 'out', d: s }));
  };
  let code = 1;
  const signal = j.abort?.signal ?? new AbortController().signal;
  try { code = await j.run(out, signal); } catch (e) { out(`\n✕ ${(e as Error).message}\n`); code = 1; }
  j.code = code;
  j.state = signal.aborted ? 'cancelled' : code === 0 ? 'ok' : 'failed';
  j.finishedAt = Date.now();
  j.listeners.forEach((l) => l({ t: 'exit', code, state: j.state }));
  j.listeners.clear();
  j.resolve(code);
  if (code !== 0 && j.state !== 'cancelled') { log.warn(`Task failed: ${j.title}`); failureHooks.forEach((f) => f(summary(j))); }
  const finished = jobs.filter((x) => ['ok', 'failed', 'cancelled'].includes(x.state));
  for (const old of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) jobs.splice(jobs.indexOf(old), 1);
  announce();
  pump();
}

export const listJobs = () => jobs.map(summary).reverse();
export const getJob = (id: string) => jobs.find((j) => j.id === id);

export function cancelJob(id: string) {
  const j = getJob(id);
  if (j?.state === 'running' && j.abort && !j.abort.signal.aborted) {
    j.output += '\n■ Stopping…\n';
    j.listeners.forEach((l) => l({ t: 'out', d: '\n■ Stopping…\n' }));
    j.abort.abort();
    return true;
  }
  if (!j || j.state !== 'queued') return false;
  j.state = 'cancelled';
  j.finishedAt = Date.now();
  j.output += 'Cancelled before it started.\n';
  j.listeners.forEach((l) => l({ t: 'exit', code: -1, state: 'cancelled' }));
  j.listeners.clear();
  j.resolve(-1);
  announce();
  return true;
}

export function clearFinished(userId?: number) {
  for (let i = jobs.length - 1; i >= 0; i--) {
    const j = jobs[i];
    if (['ok', 'failed', 'cancelled'].includes(j.state) && (userId === undefined || j.userId === userId)) jobs.splice(i, 1);
  }
  announce();
}

/** Subscribe to a job: replays what it printed so far, then follows. */
export function follow(j: Job, l: Listener) {
  if (j.output) l({ t: 'out', d: j.output });
  if (['ok', 'failed', 'cancelled'].includes(j.state)) { l({ t: 'exit', code: j.code ?? -1, state: j.state }); return () => {}; }
  j.listeners.add(l);
  return () => j.listeners.delete(l);
}

export const isStackBusy = (stack: string) => jobs.some((j) => j.stack === stack && (j.state === 'running' || j.state === 'queued'));

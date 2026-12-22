// Trinity must not be able to switch itself off, and it cannot recreate its own container from
// inside (the compose process would die with it). Updates of its own stack are handed to a
// short-lived helper container that survives Trinity's restart.
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { dirname } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { docker } from './client.ts';
import { config } from '../config.ts';

let selfId: string | null = null;

export async function detectSelf() {
  try {
    const m = await readFile('/proc/self/mountinfo', 'utf8');
    selfId = /\/containers\/([0-9a-f]{64})\//.exec(m)?.[1] ?? null;
  } catch { /* not linux */ }
  if (!selfId) {
    try { selfId = (await docker.getContainer(os.hostname()).inspect()).Id; } catch { /* not in a container */ }
  }
  return selfId;
}

export const selfContainerId = () => selfId;

/**
 * Where the stacks folder lives on the host. `docker compose` runs inside this container but the daemon
 * resolves relative bind mounts (./config) on the host, so both paths must be identical.
 * Informational only: compose commands are not changed or blocked.
 */
export interface StacksMount { ok: boolean; source: string | null; destination: string; reason?: 'mismatch' | 'not-mounted' }
let stacksMount: StacksMount = { ok: true, source: null, destination: config.stacksDir };
export const getStacksMount = () => stacksMount;

export async function checkStacksMount() {
  const dest = config.stacksDir.replace(/\/+$/, '');
  if (!selfId) return stacksMount; // not running in a container: nothing to compare
  try {
    const me = await docker.getContainer(selfId).inspect();
    // the stacks folder itself, or the closest parent folder that is mounted
    const m = me.Mounts
      .filter((x) => dest === x.Destination || dest.startsWith(x.Destination.replace(/\/+$/, '') + '/'))
      .sort((a, b) => b.Destination.length - a.Destination.length)[0];
    if (!m) stacksMount = { ok: false, source: null, destination: dest, reason: 'not-mounted' };
    else {
      const source = m.Source.replace(/\/+$/, '') + dest.slice(m.Destination.replace(/\/+$/, '').length);
      stacksMount = source === dest ? { ok: true, source, destination: dest } : { ok: false, source, destination: dest, reason: 'mismatch' };
    }
  } catch { /* keep the optimistic default */ }
  return stacksMount;
}
export const isSelf = (id?: string | null) => !!selfId && !!id && (id === selfId || (id.length >= 12 && selfId.startsWith(id)));

/** Runs `docker compose <args>` for a stack in a detached helper container, streaming its output while we are alive. */
export async function runViaHelper(s: { name: string; dir: string | null; files: string[] }, args: string[], out: (s: string) => void) {
  const dir = s.dir!;
  if (!selfId) throw new Error('Cannot find Trinity\'s own container');
  const me = await docker.getContainer(selfId).inspect();
  const sock = me.Mounts.find((m) => m.Destination === '/var/run/docker.sock')?.Source ?? '/var/run/docker.sock';
  const env = me.Config.Env.filter((e) => e.startsWith('DOCKER_HOST=') || e.startsWith('DOCKER_TLS') || e.startsWith('DOCKER_CERT'));
  const helper = await docker.createContainer({
    Image: me.Image,
    name: `trinity-helper-${Date.now()}`,
    Entrypoint: ['docker'],
    Cmd: ['compose', '--project-name', s.name, '--project-directory', dir, ...s.files.flatMap((f) => ['-f', f]), ...args],
    WorkingDir: dir,
    Env: [...env, 'COMPOSE_ANSI=never', 'COMPOSE_PROGRESS=plain'],
    Labels: { 'trinity.helper': 'true' },
    HostConfig: { AutoRemove: true, Binds: [`${sock}:/var/run/docker.sock`, ...new Set([dir, ...s.files.map((f) => dirname(f))].map((d) => `${d}:${d}`))] },
  });
  out(`Trinity is part of this stack. A helper container (${helper.id.slice(0, 12)}) runs:\n$ docker compose ${args.join(' ')}\n`);
  out('Trinity will restart and this page reconnects in a few seconds.\n');
  const logs = (await helper.attach({ stream: true, stdout: true, stderr: true })) as NodeJS.ReadableStream;
  docker.modem.demuxStream(logs, { write: (d: Buffer) => out(d.toString()) } as never, { write: (d: Buffer) => out(d.toString()) } as never);
  await helper.start();
  const r = (await helper.wait()) as { StatusCode: number };
  return r.StatusCode;
}

/**
 * Runs a one-off command in a helper container built from Trinity's own image (it ships docker, compose and restic).
 * Used for backups: the helper can mount host paths and named volumes that Trinity itself cannot see.
 */
export async function runHelper(o: { cmd: string[]; binds: string[]; env?: string[]; workdir?: string; out?: (s: string) => void; capture?: boolean; network?: string; pipe?: NodeJS.WritableStream; signal?: AbortSignal }) {
  if (!selfId) throw new Error('This needs Trinity to run as a Docker container');
  const me = await docker.getContainer(selfId).inspect();
  const helper = await docker.createContainer({
    Image: me.Image, name: `trinity-helper-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    Entrypoint: [o.cmd[0]], Cmd: o.cmd.slice(1), WorkingDir: o.workdir, Env: o.env ?? [],
    Labels: { 'trinity.helper': 'true' }, HostConfig: { AutoRemove: false, Binds: o.binds, ...(o.pipe || o.capture ? { LogConfig: { Type: 'none', Config: {} } } : {}), ...(o.network ? { NetworkMode: o.network } : {}) },
  });
  const captured: Buffer[] = [];
  const stop = () => { helper.remove({ force: true }).catch(() => {}); };
  o.signal?.addEventListener('abort', stop);
  try {
    const stream = (await helper.attach({ stream: true, stdout: true, stderr: true })) as NodeJS.ReadableStream;
    const ended = new Promise<void>((res) => { stream.on('end', res); stream.on('close', res); stream.on('error', () => res()); });
    const text = () => { const dec = new StringDecoder('utf8'); return { write: (d: Buffer) => { o.out?.(dec.write(d)); } }; };
    const stdout = o.pipe ? { write: (d: Buffer) => { if (!o.pipe!.write(d)) { stream.pause(); o.pipe!.once('drain', () => stream.resume()); } } }
      : o.capture ? { write: (d: Buffer) => { captured.push(d); } } : text();
    docker.modem.demuxStream(stream, stdout as never, text() as never);
    await helper.start();
    const r = (await helper.wait()) as { StatusCode: number };
    // the last output can arrive after the exit; a slow download takes as long as it takes
    await (o.pipe ? ended : Promise.race([ended, new Promise((res) => setTimeout(res, 3000))]));
    return { code: r.StatusCode, stdout: Buffer.concat(captured).toString('utf8') };
  } finally {
    o.signal?.removeEventListener('abort', stop);
    await helper.remove({ force: true }).catch(() => {});
  }
}

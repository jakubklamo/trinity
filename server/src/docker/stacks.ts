import { readdir, readFile, stat, writeFile, rename, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, basename, relative, dirname, sep } from 'node:path';
import { spawn } from 'node:child_process';
import YAML from 'yaml';
import type Dockerode from 'dockerode';
import { config } from '../config.ts';
import { docker } from './client.ts';
import { fail, SAFE_NAME } from '../util.ts';
import { isSelf } from './self.ts';
import { updateFor } from './updates.ts';

export const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const L_PROJECT = 'com.docker.compose.project';
const L_SERVICE = 'com.docker.compose.service';
const L_WORKDIR = 'com.docker.compose.project.working_dir';
const L_FILES = 'com.docker.compose.project.config_files';

export const normalizeProject = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]/g, '');

export interface ContainerInfo {
  id: string; name: string; service?: string; project?: string; image: string; imageId: string;
  state: string; status: string; health?: string; created: number;
  ports: { private: number; public?: number; type: string; ip?: string }[];
  /** Trinity's own container */
  self?: boolean;
  /** A newer image exists in the registry */
  update?: boolean;
}
export interface StackSummary {
  name: string; dir: string | null; composeFile: string | null; managed: boolean;
  status: 'running' | 'partial' | 'stopped' | 'inactive';
  services: string[]; containers: ContainerInfo[]; hasEnv: boolean; updatedAt?: number;
  /** Parent folder relative to the stacks dir ('' = top level) */
  folder: string;
  self: boolean; updates: number;
}

export function toContainerInfo(c: Dockerode.ContainerInfo): ContainerInfo {
  const health = /\((healthy|unhealthy|health: starting)\)/.exec(c.Status)?.[1]?.replace('health: ', '');
  const seen = new Set<string>();
  const ports = (c.Ports ?? []).filter((p) => {
    const k = `${p.PrivatePort}/${p.PublicPort}/${p.Type}`;
    if (seen.has(k)) return false; seen.add(k); return true;
  }).map((p) => ({ private: p.PrivatePort, public: p.PublicPort, type: p.Type, ip: p.IP }));
  return {
    id: c.Id, name: (c.Names?.[0] ?? c.Id).replace(/^\//, ''), service: c.Labels?.[L_SERVICE], project: c.Labels?.[L_PROJECT],
    image: c.Image, imageId: c.ImageID, state: c.State, status: c.Status, health, created: c.Created, ports,
    self: isSelf(c.Id) || undefined, update: updateFor(c.Image, c.Id) || undefined,
  };
}

export async function listContainers() {
  return (await docker.listContainers({ all: true })).map(toContainerInfo);
}

async function findComposeFile(dir: string) {
  for (const f of COMPOSE_FILES) if (existsSync(join(dir, f))) return f;
  return null;
}

async function composeMeta(dir: string, file: string) {
  try {
    const doc = YAML.parse(await readFile(join(dir, file), 'utf8')) ?? {};
    return { name: typeof doc.name === 'string' ? doc.name : undefined, services: Object.keys(doc.services ?? {}) };
  } catch {
    return { name: undefined, services: [] as string[] };
  }
}

interface StackLocation { name: string; dir: string | null; composeFile: string | null; managed: boolean; services: string[]; updatedAt?: number; folder: string }

const SKIP_DIRS = new Set(['node_modules', 'data', 'config', 'cache', 'logs', 'backup', 'backups']);
const MAX_DEPTH = 3;

/**
 * Stacks under TRINITY_STACKS_DIR, keyed by compose project name. Folders may be nested
 * (e.g. media/jellyfin); we stop descending at the first folder holding a compose file.
 */
async function managedStacks(): Promise<StackLocation[]> {
  const out: StackLocation[] = [];
  const walk = async (dir: string, depth: number) => {
    let entries: string[] = [];
    try { entries = await readdir(dir); } catch { return; }
    for (const e of entries) {
      if (e.startsWith('.') || SKIP_DIRS.has(e.toLowerCase())) continue;
      const sub = join(dir, e);
      try { if (!(await stat(sub)).isDirectory()) continue; } catch { continue; }
      const file = await findComposeFile(sub);
      if (!file) { if (depth < MAX_DEPTH) await walk(sub, depth + 1); continue; }
      const meta = await composeMeta(sub, file);
      const st = await stat(join(sub, file));
      const folder = relative(config.stacksDir, dirname(sub)).split(sep).join('/');
      out.push({ name: normalizeProject(meta.name ?? e), dir: sub, composeFile: file, managed: true, services: meta.services, updatedAt: st.mtimeMs, folder });
    }
  };
  await walk(config.stacksDir, 1);
  return out;
}

/** Group folders (no compose file of their own) that new stacks can be created in. */
export async function stackFolders() {
  const out: string[] = [];
  const walk = async (dir: string, depth: number) => {
    let entries: string[] = [];
    try { entries = await readdir(dir); } catch { return; }
    for (const e of entries) {
      if (e.startsWith('.') || SKIP_DIRS.has(e.toLowerCase())) continue;
      const sub = join(dir, e);
      try { if (!(await stat(sub)).isDirectory()) continue; } catch { continue; }
      if (await findComposeFile(sub)) continue;
      out.push(relative(config.stacksDir, sub).split(sep).join('/'));
      if (depth < MAX_DEPTH - 1) await walk(sub, depth + 1);
    }
  };
  await walk(config.stacksDir, 1);
  return out.sort();
}

function statusOf(cs: ContainerInfo[]): StackSummary['status'] {
  if (!cs.length) return 'inactive';
  const running = cs.filter((c) => c.state === 'running').length;
  return running === cs.length ? 'running' : running === 0 ? 'stopped' : 'partial';
}

export async function listStacks(): Promise<{ stacks: StackSummary[]; standalone: ContainerInfo[]; docker: string | null }> {
  let dockerError: string | null = null;
  const [locs, containers] = await Promise.all([managedStacks(), listContainers().catch((e: Error) => { dockerError = e.message; return [] as ContainerInfo[]; })]);
  const byProject = new Map<string, ContainerInfo[]>();
  const standalone: ContainerInfo[] = [];
  for (const c of containers) {
    if (!c.project) { standalone.push(c); continue; }
    if (!byProject.has(c.project)) byProject.set(c.project, []);
    byProject.get(c.project)!.push(c);
  }
  const stacks: StackSummary[] = [];
  const known = new Set<string>();
  for (const l of locs) {
    known.add(l.name);
    const cs = byProject.get(l.name) ?? [];
    stacks.push({ ...l, status: statusOf(cs), containers: cs, hasEnv: !!l.dir && existsSync(join(l.dir, '.env')), self: cs.some((c) => c.self), updates: cs.filter((c) => c.update).length });
  }
  // compose projects started from somewhere else
  for (const [project, cs] of byProject) {
    if (known.has(project)) continue;
    const raw = await docker.getContainer(cs[0].id).inspect().catch(() => null);
    const wd = raw?.Config?.Labels?.[L_WORKDIR] ?? null;
    // TODO: only the first config file is used, so overrides such as docker-compose.override.yml
    // (e.g. mailcow) are ignored for stacks started outside Trinity. compose() should pass every file with -f.
    const files = raw?.Config?.Labels?.[L_FILES]?.split(',') ?? [];
    const reachable = wd && existsSync(wd) ? wd : null;
    const file = reachable && files[0] && existsSync(files[0]) ? basename(files[0]) : null;
    stacks.push({
      name: project, dir: reachable, composeFile: file, managed: false, status: statusOf(cs), containers: cs,
      services: [...new Set(cs.map((c) => c.service!).filter(Boolean))], hasEnv: !!reachable && existsSync(join(reachable, '.env')),
      folder: '', self: cs.some((c) => c.self), updates: cs.filter((c) => c.update).length,
    });
  }
  stacks.sort((a, b) => a.name.localeCompare(b.name));
  return { stacks, standalone, docker: dockerError };
}

export async function getStack(name: string) {
  const { stacks } = await listStacks();
  return stacks.find((s) => s.name === name) ?? fail(404, `Stack "${name}" not found`);
}

export function requireFiles(s: StackSummary) {
  if (!s.dir || !s.composeFile) fail(400, 'The compose files of this stack are not reachable from Trinity. Mount its folder (same path) to manage it.');
  return { dir: s.dir!, file: s.composeFile! };
}

export async function writeAtomic(path: string, content: string) {
  const tmp = `${path}.trinity-tmp`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, path);
}

export function validateCompose(content: string) {
  let doc: unknown;
  try { doc = YAML.parse(content); } catch (e) { return fail(400, `YAML error: ${(e as Error).message}`, 'INVALID_YAML'); }
  if (!doc || typeof doc !== 'object' || !('services' in (doc as object))) fail(400, 'A compose file needs a top-level "services" key', 'INVALID_YAML');
}

export const FOLDER_RE = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+){0,2}$/;

export async function createStack(name: string, compose: string, env?: string, folder = '') {
  if (!SAFE_NAME.test(name)) fail(400, 'Use lowercase letters, digits, "-", "_" or "." for the stack name');
  if (folder && !FOLDER_RE.test(folder)) fail(400, 'Folder: up to 3 levels of letters, digits, "-", "_" or "."');
  validateCompose(compose);
  const dir = join(config.stacksDir, ...(folder ? folder.split('/') : []), name);
  if (existsSync(dir)) fail(409, 'A folder with that name already exists');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'compose.yaml'), compose, 'utf8');
  if (env) await writeFile(join(dir, '.env'), env, { encoding: 'utf8', mode: 0o600 });
  return dir;
}

export async function removeStackDir(dir: string) {
  if (!dir.startsWith(config.stacksDir + '/') && !dir.startsWith(config.stacksDir + '\\')) fail(400, 'Refusing to delete outside the stacks folder');
  await rm(dir, { recursive: true, force: true });
}

// ---------- docker compose CLI ----------

export function compose(s: StackSummary, args: string[], onData: (chunk: string) => void, signal?: AbortSignal): Promise<number> {
  const base = ['compose', '--project-name', s.name];
  if (s.dir && s.composeFile) base.push('--project-directory', s.dir, '-f', join(s.dir, s.composeFile));
  return new Promise((resolve) => {
    const p = spawn('docker', [...base, ...args], { env: { ...process.env, COMPOSE_ANSI: 'never', COMPOSE_PROGRESS: 'plain', COMPOSE_STATUS_STDOUT: '1' }, cwd: s.dir ?? undefined, signal });
    p.stdout.on('data', (d: Buffer) => onData(d.toString()));
    p.stderr.on('data', (d: Buffer) => onData(d.toString()));
    p.on('error', (e) => { onData(`\n${e.message}\n`); resolve(127); });
    p.on('close', (code) => resolve(code ?? 1));
  });
}

import { readdir, readFile, stat, writeFile, rename, mkdir, rm, realpath, chmod, chown } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, basename, relative, dirname, isAbsolute, sep } from 'node:path';
import { spawn } from 'node:child_process';
import YAML from 'yaml';
import type Dockerode from 'dockerode';
import { config } from '../config.ts';
import { docker } from './client.ts';
import { fail, SAFE_NAME } from '../util.ts';
import { isSelf } from './self.ts';
import { updateFor } from './updates.ts';
import { allGit, gitFor } from './git.ts';

export const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
/** `docker compose` merges the first of these on its own, but not once a file is passed with -f as Trinity does. */
const OVERRIDE_FILES = ['compose.override.yml', 'compose.override.yaml', 'docker-compose.override.yml', 'docker-compose.override.yaml'];
const L_PROJECT = 'com.docker.compose.project';
const L_SERVICE = 'com.docker.compose.service';
const L_WORKDIR = 'com.docker.compose.project.working_dir';
const L_FILES = 'com.docker.compose.project.config_files';

export const normalizeProject = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]/g, '');

export interface ContainerInfo {
  id: string; name: string; service?: string; project?: string; image: string; imageId: string;
  state: string; status: string; health?: string; exitCode?: number; created: number;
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
  /** Every compose file of the stack (overrides too), absolute, in merge order */
  files: string[];
  /** Services built from source instead of pulled */
  builds: string[];
  /** The Git repository the folder comes from */
  git?: { branch: string; commit: string | null; behind: number; pullOnUpdate: boolean };
}

const exitCode = (status: string) => { const m = /^Exited \((\d+)\)/.exec(status); return m ? Number(m[1]) : undefined; };

export function toContainerInfo(c: Dockerode.ContainerInfo): ContainerInfo {
  const health = /\((healthy|unhealthy|health: starting)\)/.exec(c.Status)?.[1]?.replace('health: ', '');
  const seen = new Set<string>();
  const ports = (c.Ports ?? []).filter((p) => {
    const k = `${p.PrivatePort}/${p.PublicPort}/${p.Type}`;
    if (seen.has(k)) return false; seen.add(k); return true;
  }).map((p) => ({ private: p.PrivatePort, public: p.PublicPort, type: p.Type, ip: p.IP }));
  return {
    id: c.Id, name: (c.Names?.[0] ?? c.Id).replace(/^\//, ''), service: c.Labels?.[L_SERVICE], project: c.Labels?.[L_PROJECT],
    image: c.Image, imageId: c.ImageID, state: c.State, status: c.Status, health, exitCode: exitCode(c.Status), created: c.Created, ports,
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

type Service = { build?: unknown; restart?: unknown; depends_on?: unknown } | null;

/** Services meant to run once and exit (migrations, init jobs): others wait for them to complete, or they say so with `restart`. */
export function oneShots(services: Record<string, Service>) {
  const out = new Set<string>();
  for (const [name, s] of Object.entries(services)) {
    if (s?.restart === 'no' || s?.restart === false || String(s?.restart ?? '').startsWith('on-failure')) out.add(name);
    if (s?.depends_on && !Array.isArray(s.depends_on)) {
      for (const [dep, o] of Object.entries(s.depends_on as Record<string, { condition?: string } | null>)) if (o?.condition === 'service_completed_successfully') out.add(dep);
    }
  }
  return [...out];
}

async function composeMeta(files: string[]) {
  let name: string | undefined;
  const services: Record<string, Service> = {};
  for (const f of files) {
    try {
      const doc = YAML.parse(await readFile(f, 'utf8')) ?? {};
      if (typeof doc.name === 'string') name = doc.name;
      for (const [k, v] of Object.entries((doc.services ?? {}) as Record<string, Service>)) services[k] = { ...services[k], ...v };
    } catch { /* not readable or not YAML: listed without its services */ }
  }
  return { name, services: Object.keys(services), builds: Object.keys(services).filter((k) => services[k]?.build), once: oneShots(services) };
}

interface StackLocation { name: string; dir: string | null; composeFile: string | null; files: string[]; managed: boolean; services: string[]; builds: string[]; once: string[]; updatedAt?: number; folder: string }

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
      const files = [file, OVERRIDE_FILES.find((f) => existsSync(join(sub, f)))].filter(Boolean).map((f) => join(sub, f!));
      const { name, ...meta } = await composeMeta(files);
      const st = await stat(join(sub, file));
      const folder = relative(config.stacksDir, dirname(sub)).split(sep).join('/');
      out.push({ name: normalizeProject(name ?? e), dir: sub, composeFile: file, files, managed: true, ...meta, updatedAt: st.mtimeMs, folder });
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

/** `once`: services that are done when they exit with 0, so they do not make a running stack "partial". */
export function statusOf(cs: ContainerInfo[], once: string[] = []): StackSummary['status'] {
  if (!cs.length) return 'inactive';
  const running = cs.filter((c) => c.state === 'running').length;
  const done = cs.filter((c) => c.exitCode === 0 && c.state === 'exited' && once.includes(c.service ?? '')).length;
  return running === 0 ? 'stopped' : running + done === cs.length ? 'running' : 'partial';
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
  const repos = allGit();
  for (const { once, ...l } of locs) {
    known.add(l.name);
    const cs = byProject.get(l.name) ?? [];
    const g = gitFor(l.dir, repos);
    stacks.push({ ...l, ...(g ? { git: { branch: g.branch, commit: g.head, behind: g.behind, pullOnUpdate: !!g.pull_on_update } } : {}), status: statusOf(cs, once), containers: cs, hasEnv: !!l.dir && existsSync(join(l.dir, '.env')), self: cs.some((c) => c.self), updates: cs.filter((c) => c.update).length });
  }
  // compose projects started from somewhere else
  for (const [project, cs] of byProject) {
    if (known.has(project)) continue;
    const raw = await docker.getContainer(cs[0].id).inspect().catch(() => null);
    const wd = raw?.Config?.Labels?.[L_WORKDIR] ?? null;
    const reachable = wd && existsSync(wd) ? wd : null;
    const listed = (raw?.Config?.Labels?.[L_FILES]?.split(',') ?? []).map((f) => (isAbsolute(f) || !reachable ? f : join(reachable, f)));
    // all of them or none: running with only some of its files would change the stack
    const files = reachable && listed.length && listed.every((f) => existsSync(f)) ? listed : [];
    // the editor shows the first file, and only when it lies in the stack's own folder
    const file = files.length && dirname(files[0]) === reachable!.replace(/\/+$/, '') ? basename(files[0]) : null;
    const { builds, once } = await composeMeta(files);
    stacks.push({
      name: project, dir: reachable, composeFile: file, files, builds, managed: false, status: statusOf(cs, once), containers: cs,
      services: [...new Set(cs.map((c) => c.service!).filter(Boolean))], hasEnv: !!reachable && existsSync(join(reachable, '.env')),
      folder: '', self: cs.some((c) => c.self), updates: cs.filter((c) => c.update).length,
    });
  }
  stacks.sort((a, b) => a.name.localeCompare(b.name));
  return { stacks, standalone, docker: dockerError };
}

/** Newer images, or commits that an update would pull. */
export const hasUpdate = (s: StackSummary) => s.updates > 0 || !!(s.git?.pullOnUpdate && s.git.behind);

export async function getStack(name: string) {
  const { stacks } = await listStacks();
  return stacks.find((s) => s.name === name) ?? fail(404, `Stack "${name}" not found`);
}

export function requireFiles(s: StackSummary) {
  if (!s.dir || !s.composeFile) fail(400, 'The compose files of this stack are not reachable from Trinity. Mount its folder (same path) to manage it.');
  return { dir: s.dir!, file: s.composeFile! };
}

/** Replaces a file in one step, keeping its mode and owner (some apps refuse a secret file others can read). */
export async function writeAtomic(path: string, content: string | Uint8Array) {
  const target = await realpath(path).catch(() => path); // a symlink stays a symlink
  const old = await stat(target).catch(() => null);
  const mode = old ? old.mode & 0o777 : basename(target).endsWith('.env') ? 0o600 : undefined;
  const tmp = `${target}.trinity-tmp`;
  await rm(tmp, { force: true });
  await writeFile(tmp, content, { mode });
  if (mode !== undefined) await chmod(tmp, mode); // past the umask
  if (old) await chown(tmp, old.uid, old.gid).catch(() => undefined);
  await rename(tmp, target);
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
  if (s.dir && s.files.length) base.push('--project-directory', s.dir, ...s.files.flatMap((f) => ['-f', f]));
  return new Promise((resolve) => {
    const p = spawn('docker', [...base, ...args], { env: { ...process.env, COMPOSE_ANSI: 'never', COMPOSE_PROGRESS: 'plain', COMPOSE_STATUS_STDOUT: '1' }, cwd: s.dir ?? undefined, signal });
    p.stdout.on('data', (d: Buffer) => onData(d.toString()));
    p.stderr.on('data', (d: Buffer) => onData(d.toString()));
    p.on('error', (e) => { onData(`\n${e.message}\n`); resolve(127); });
    p.on('close', (code) => resolve(code ?? 1));
  });
}

/** Brings the stack's images up to date: pulls published ones, rebuilds those the compose file builds from source. */
export async function pullImages(s: StackSummary, service: string | undefined, run: (args: string[]) => Promise<number>) {
  const svc = service ? [service] : [];
  const build = service ? s.builds.includes(service) : s.builds.length > 0;
  if (build && service) return run(['build', '--pull', ...svc]);
  const code = await run(['pull', ...(build ? ['--ignore-buildable'] : []), ...svc]);
  return code === 0 && build ? run(['build', '--pull']) : code;
}

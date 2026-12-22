// Stacks that come from a Git repository. Git's own folder lives in Trinity's data, not next to the files: containers
// often mount their stack's folder, and whoever can write a repository's config can make git run commands.
import { spawn } from 'node:child_process';
import { chown, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { db } from '../db.ts';
import { config } from '../config.ts';
import { fail } from '../util.ts';
import { notify } from '../notify/notify.ts';

type Out = (s: string) => void;
export interface GitRow {
  id: number; folder: string; url: string; branch: string; token: string; insecure: number; pull_on_update: number;
  head: string | null; behind: number; checked_at: number | null; error: string | null; told: string | null; created_at: number;
}
export interface Commit { id: string; author: string; at: number; subject: string }

export const URL_RE = /^https?:\/\/[^\s@/]+\/\S+$/;
export const BRANCH_RE = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]{0,199}$/;

const gitDir = (r: Pick<GitRow, 'id'>) => join(config.dataDir, 'git', `${r.id}.git`);
const workDir = (r: Pick<GitRow, 'folder'>) => join(config.stacksDir, ...r.folder.split('/'));
const rows = () => db.prepare('SELECT * FROM git_repos').all() as unknown as GitRow[];
const load = (id: number) => db.prepare('SELECT * FROM git_repos WHERE id = ?').get(id) as unknown as GitRow;

/** The repository a stack's folder belongs to; one repository may hold many stacks. */
export function gitFor(dir: string | null, all = rows()) {
  return dir ? all.find((r) => { const w = workDir(r); return dir === w || dir.startsWith(w + sep); }) : undefined;
}
export const allGit = rows;

const busy = new Map<number, Promise<unknown>>();
/** One git command chain per repository at a time. */
function serial<T>(id: number, fn: () => Promise<T>): Promise<T> {
  const p = (busy.get(id) ?? Promise.resolve()).then(fn, fn);
  busy.set(id, p.catch(() => undefined));
  return p;
}

function git(r: GitRow, args: string[], out?: Out): Promise<{ code: number; text: string }> {
  const conf: [string, string][] = [
    ['core.hooksPath', '/dev/null'], ['core.autocrlf', 'false'], ['core.quotePath', 'false'], ['credential.helper', ''], ['gc.autoDetach', 'false'],
    ['protocol.allow', 'never'], ['protocol.https.allow', 'always'], ['protocol.http.allow', 'always'],
    ...(r.insecure ? [['http.sslVerify', 'false']] as [string, string][] : []),
    // GitHub, GitLab, Forgejo and Gitea take a token as the password, whatever the user name; "user:password" works too
    ...(r.token ? [['http.extraHeader', `Authorization: Basic ${Buffer.from(r.token.includes(':') ? r.token : `trinity:${r.token}`).toString('base64')}`]] as [string, string][] : []),
  ];
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: tmpdir(), LC_ALL: 'C',
    GIT_DIR: gitDir(r), GIT_WORK_TREE: workDir(r), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Trinity', GIT_AUTHOR_EMAIL: 'trinity@localhost', GIT_COMMITTER_NAME: 'Trinity', GIT_COMMITTER_EMAIL: 'trinity@localhost',
    // through the environment: arguments are visible to every process on the machine
    GIT_CONFIG_COUNT: String(conf.length), ...Object.fromEntries(conf.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
  };
  return new Promise((resolve) => {
    const p = spawn('git', args, { cwd: workDir(r), env, timeout: 10 * 60_000 });
    let text = '';
    p.stdout.on('data', (d: Buffer) => { text += d; out?.(d.toString()); });
    p.stderr.on('data', (d: Buffer) => { if (out) out(d.toString()); else text += d; });
    p.on('error', (e) => resolve({ code: 127, text: e.message }));
    p.on('close', (c) => resolve({ code: c ?? 1, text }));
  });
}
async function must(r: GitRow, args: string[], out?: Out) {
  const x = await git(r, args, out);
  if (x.code !== 0) throw new Error(x.text.trim().slice(-600) || `git ${args[0]} failed`);
  return x.text.trim();
}

const remote = (r: GitRow) => `refs/remotes/origin/${r.branch}`;

async function fetch(r: GitRow) {
  try {
    await must(r, ['fetch', '--quiet', '--no-tags', r.url, `+refs/heads/${r.branch}:${remote(r)}`]);
  } catch (e) {
    const m = (e as Error).message;
    const why = /Authentication failed|could not read Username|403|401/i.test(m) ? 'The repository refused access: check the address and the token' : /couldn't find remote ref/i.test(m) ? `The repository has no branch called ${r.branch}` : m;
    db.prepare('UPDATE git_repos SET checked_at = ?, error = ? WHERE id = ?').run(Date.now(), why.slice(0, 300), r.id);
    throw new Error(why);
  }
  await note(r);
}
/** Remembers where the files are and how many commits wait, for the lists. */
async function note(r: GitRow) {
  const head = await must(r, ['rev-parse', 'HEAD']);
  const behind = Number(await must(r, ['rev-list', '--count', `HEAD..${remote(r)}`]));
  db.prepare('UPDATE git_repos SET head = ?, behind = ?, checked_at = ?, error = NULL WHERE id = ?').run(head, behind, Date.now(), r.id);
}

/** Files Trinity writes as root stay with the owner of the folder, so they can still be edited by hand. */
async function giveBack(r: GitRow, files: string[]) {
  const dir = workDir(r);
  const owner = await stat(dir).catch(() => null);
  if (!owner?.uid) return;
  const seen = new Set<string>();
  for (const f of files) for (let p = f; p && p !== '.' && !seen.has(p); p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') { seen.add(p); await chown(join(dir, p), owner.uid, owner.gid).catch(() => undefined); }
}

export interface Source { url: string; branch: string; token: string; insecure: boolean }

/** `clone`: a new folder. Otherwise an existing one is compared with the repository, and none of its files change. */
export async function connect(folder: string, o: Source, clone: boolean) {
  const dir = join(config.stacksDir, ...folder.split('/'));
  if (clone && existsSync(dir)) fail(409, 'A folder with that name already exists');
  const old = rows().find((r) => r.folder === folder);
  if (old) await disconnect(old);
  const { lastInsertRowid } = db.prepare('INSERT INTO git_repos (folder, url, branch, token, insecure, created_at) VALUES (?,?,?,?,?,?)').run(folder, o.url, o.branch || 'HEAD', o.token, o.insecure ? 1 : 0, Date.now());
  let r = load(Number(lastInsertRowid));
  try {
    await mkdir(dir, { recursive: true });
    await mkdir(gitDir(r), { recursive: true });
    await must(r, ['init', '--quiet']);
    if (!o.branch) {
      const name = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(await must(r, ['ls-remote', '--symref', r.url, 'HEAD']))?.[1] ?? fail(400, 'The repository does not say which branch is its main one. Enter the branch.');
      db.prepare('UPDATE git_repos SET branch = ? WHERE id = ?').run(name, r.id);
      r = load(r.id);
    }
    await must(r, ['symbolic-ref', 'HEAD', `refs/heads/${r.branch}`]);
    await must(r, ['fetch', '--quiet', '--no-tags', r.url, `+refs/heads/${r.branch}:${remote(r)}`]);
    await must(r, ['reset', '--quiet', ...(clone ? ['--hard'] : []), remote(r)]);
    await note(r);
  } catch (e) {
    await disconnect(r);
    if (clone) await rm(dir, { recursive: true, force: true });
    const m = (e as Error).message;
    throw /Authentication failed|could not read Username/i.test(m) ? new Error('The repository refused access: check the address and the token') : e;
  }
  return load(r.id);
}

/** Forgets the repository; the stack's files stay. */
export async function disconnect(r: GitRow) {
  db.prepare('DELETE FROM git_repos WHERE id = ?').run(r.id);
  await rm(gitDir(r), { recursive: true, force: true });
}

const LOG = '--format=%H%x1f%an%x1f%at%x1f%s';
const commits = (t: string): Commit[] => t.split('\n').filter(Boolean).map((l) => { const [id, author, at, ...s] = l.split('\x1f'); return { id, author, at: Number(at) * 1000, subject: s.join(' ') }; });

export const gitStatus = (r: GitRow, look: boolean) => serial(r.id, async () => {
  if (look) await fetch(r).catch(() => undefined); // the reason is in the row
  const [log, incoming, changed] = [await must(r, ['log', '-n', '30', LOG, 'HEAD']), await must(r, ['log', '-n', '30', LOG, `HEAD..${remote(r)}`]), await must(r, ['diff', '--no-ext-diff', '--name-only', 'HEAD'])];
  const now = load(r.id);
  return { url: now.url, branch: now.branch, folder: now.folder, hasToken: !!now.token, insecure: !!now.insecure, pullOnUpdate: !!now.pull_on_update, checkedAt: now.checked_at, error: now.error, behind: now.behind, log: commits(log), incoming: commits(incoming), changed: changed.split('\n').filter(Boolean) };
});

/** What a commit changed, or `local`: how the files here differ from the repository. Secrets stay out. */
export const gitDiff = (r: GitRow, what: string) => serial(r.id, async () => {
  if (what !== 'local' && !/^[0-9a-f]{40}$/.test(what)) fail(400, 'Invalid commit');
  const safe = ['--no-ext-diff', '--no-textconv', '--no-color'];
  const paths = ['--', '.', ':(exclude,glob)**/*.env', ':(exclude,glob)**/.env*'];
  return (await must(r, what === 'local' ? ['diff', ...safe, 'HEAD', ...paths] : ['show', ...safe, '--format=', what, ...paths])).slice(0, 300_000);
});

/** Brings the files to the newest commit. Edits made here survive unless the same file changed; `force` throws them away. */
export const gitPull = (r: GitRow, out: Out, force = false) => serial(r.id, async () => {
  out(`Fetching ${r.branch} from ${r.url}\n`);
  await fetch(r);
  const from = await must(r, ['rev-parse', 'HEAD']);
  const to = await must(r, ['rev-parse', remote(r)]);
  if (from === to && !force) { out('Already up to date.\n'); return { ok: true, changed: false }; }
  const x = await git(r, force ? ['reset', '--hard', to] : ['merge', '--ff-only', to], out);
  if (x.code !== 0) {
    out('\nNothing was changed. The files here and in the repository went different ways: open the Git tab of the stack to compare them, and take the version of the repository there if you want it.\n');
    return { ok: false, changed: false };
  }
  await giveBack(r, (await must(r, ['diff', '--no-ext-diff', '--name-only', from, to])).split('\n').filter(Boolean));
  await note(r);
  return { ok: true, changed: true };
});

/** For snapshots: which commit the files are at. */
export const gitHead = (r: GitRow) => serial(r.id, () => must(r, ['rev-parse', 'HEAD'])).catch(() => null);

/** Takes the files of one stack back to a commit. In a repository with several stacks the others stay where they are. */
export const gitRollback = (r: GitRow, dir: string, commit: string, out: Out) => serial(r.id, async () => {
  if ((await must(r, ['rev-parse', 'HEAD'])) === commit) return;
  const sub = relative(workDir(r), dir).split(sep).join('/');
  await must(r, sub ? ['restore', `--source=${commit}`, '--staged', '--worktree', '--', sub] : ['reset', '--hard', '--quiet', commit]);
  await note(r);
  out(`files back at commit ${commit.slice(0, 8)}\n`);
});

/** Looks for new commits everywhere and tells once about each. */
export async function checkGit() {
  for (const r of rows().filter((x) => existsSync(workDir(x)))) {
    await serial(r.id, () => fetch(r)).catch(() => undefined);
    const now = load(r.id);
    if (!now?.behind) continue;
    const tip = await must(now, ['rev-parse', remote(now)]).catch(() => null);
    if (!tip || tip === now.told) continue;
    db.prepare('UPDATE git_repos SET told = ? WHERE id = ?').run(tip, r.id);
    const last = commits(await must(now, ['log', '-n', '5', LOG, `HEAD..${remote(now)}`]).catch(() => ''));
    notify('updates', { title: `${now.folder}: ${now.behind} new commit${now.behind === 1 ? '' : 's'} in Git`, body: last.map((c) => c.subject).join('\n'), level: 'info', link: '/docker' });
  }
}

/** An existing clone in the folder: its address and branch, to offer them. */
export async function gitHint(dir: string) {
  try {
    const conf = await readFile(join(dir, '.git', 'config'), 'utf8');
    const url = /\[remote "origin"\][^[]*?\n\s*url\s*=\s*(\S+)/.exec(conf)?.[1]?.replace(/^git@([^:]+):/, 'https://$1/').replace(/:\/\/[^/@]*@/, '://');
    const branch = /^ref: refs\/heads\/(\S+)/.exec(await readFile(join(dir, '.git', 'HEAD'), 'utf8'))?.[1];
    return url && URL_RE.test(url) ? { url, branch: branch ?? '' } : null;
  } catch { return null; }
}

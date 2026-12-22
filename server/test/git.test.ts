import { app, user } from './http.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { config } from '../src/config.ts';
import { db } from '../src/db.ts';
import { getStack, hasUpdate } from '../src/docker/stacks.ts';
import { compareSnapshot, createSnapshot, restoreSnapshot } from '../src/docker/snapshots.ts';
import { BRANCH_RE, URL_RE, checkGit, connect, gitDiff, gitFor, gitPull, gitStatus } from '../src/docker/git.ts';

const oper = await user('oper', 'operator');
// a repository served as plain files, behind a token
const src = join(config.dataDir, 'src'), bare = join(config.dataDir, 'remote.git');
mkdirSync(src);
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd, stdio: 'pipe' }).toString().trim();
const commit = (msg: string, files: Record<string, string | null>) => {
  for (const [f, c] of Object.entries(files)) { mkdirSync(join(src, f, '..'), { recursive: true }); if (c === null) rmSync(join(src, f)); else writeFileSync(join(src, f), c); }
  git(src, 'add', '-A'); git(src, 'commit', '-qm', msg);
  if (!existsSync(bare)) git(config.dataDir, 'clone', '-q', '--bare', src, bare); else git(src, 'push', '-q', '--force', bare, 'main');
  git(bare, 'update-server-info');
  return git(src, 'rev-parse', 'HEAD');
};
const web = createServer((req, res) => {
  if (req.headers.authorization !== `Basic ${Buffer.from('trinity:t0ken').toString('base64')}`) { res.writeHead(401, { 'www-authenticate': 'Basic' }); return res.end(); }
  const f = join(bare, normalize(new URL(req.url!, 'http://x').pathname.replace('/r.git', '')));
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  res.end(readFileSync(f));
});
await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(web.address() as { port: number }).port}/r.git`;
after(() => { web.close(); return app.close(); });
const from = { url, branch: 'main', token: 't0ken', insecure: false };
const compose = (v: string) => `services:\n  web:\n    image: nginx:${v}\n`;
const read = (...p: string[]) => readFileSync(join(config.stacksDir, ...p), 'utf8');
const quiet = () => {};

git(src, 'init', '-q', '-b', 'main');
const first = commit('first', { 'compose.yaml': compose('1'), 'conf/site.conf': 'one\n' });

test('addresses and branches that would turn into something else are refused', () => {
  for (const u of ['https://git.example.com/me/app.git', 'http://git.lan:3000/a/b']) assert.match(u, URL_RE);
  for (const u of ['file:///etc', 'ext::sh -c id', '--upload-pack=x', 'https://me:pw@host/x', 'ssh://git@host/x', 'https://host/a b']) assert.doesNotMatch(u, URL_RE);
  for (const b of ['-x', '--all', 'a..b', 'a b', '']) assert.doesNotMatch(b, BRANCH_RE);
});

test('clone, pull, keep local edits, compare and roll back', async () => {
  await assert.rejects(connect('web', { ...from, token: 'wrong' }, true), /refused access/);
  assert.ok(!existsSync(join(config.stacksDir, 'web')), 'a failed clone leaves nothing behind');

  const r = await connect('web', from, true);
  assert.equal(read('web', 'compose.yaml'), compose('1'));
  assert.ok(!existsSync(join(config.stacksDir, 'web', '.git')), 'nothing a container could tamper with');
  writeFileSync(join(config.stacksDir, 'web', '.env'), 'SECRET=1\n');
  const before = await createSnapshot(await getStack('web'), 'auto', 'before', null);
  assert.equal(before.commit, first);

  const second = commit('second', { 'compose.yaml': compose('2'), 'conf/site.conf': 'two\n', 'new.conf': 'n\n' });
  await checkGit();
  const s = await getStack('web');
  assert.deepEqual([s.git?.behind, hasUpdate(s)], [1, true]);
  assert.deepEqual(await gitPull(r, quiet), { ok: true, changed: true });
  assert.equal(read('web', 'conf', 'site.conf'), 'two\n');
  assert.equal(read('web', '.env'), 'SECRET=1\n');
  assert.equal((await getStack('web')).git?.commit, second);
  assert.match(await gitDiff(r, second), /-one\n\+two/);

  const cmp = await compareSnapshot(await getStack('web'), before.id);
  assert.deepEqual(cmp.files.map((f) => [f.name, f.before === null, f.after === null]), [['compose.yaml', false, false], ['new.conf', true, false]]);

  await restoreSnapshot(await getStack('web'), before.id, quiet);
  assert.deepEqual([read('web', 'compose.yaml'), read('web', 'conf', 'site.conf'), existsSync(join(config.stacksDir, 'web', 'new.conf'))], [compose('1'), 'one\n', false]);

  // an edit here and a change of the same file there
  writeFileSync(join(config.stacksDir, 'web', 'compose.yaml'), compose('mine'));
  assert.equal((await gitPull(r, quiet)).ok, false);
  assert.equal(read('web', 'compose.yaml'), compose('mine'));
  assert.deepEqual((await gitStatus(r, false)).changed, ['compose.yaml']);
  assert.equal((await gitPull(r, quiet, true)).ok, true);
  assert.equal(read('web', 'compose.yaml'), compose('2'));
});

test('an existing folder is connected without touching its files, and secrets stay out of the comparison', async () => {
  commit('two stacks', { 'compose.yaml': null, 'a/compose.yaml': compose('a'), 'b/compose.yaml': compose('b'), 'b/.env': 'X=repo\n' });
  mkdirSync(join(config.stacksDir, 'lab', 'b'), { recursive: true });
  writeFileSync(join(config.stacksDir, 'lab', 'b', 'compose.yaml'), compose('mine'));
  writeFileSync(join(config.stacksDir, 'lab', 'b', '.env'), 'X=private\n');
  const r = await connect('lab', from, false);
  assert.equal(read('lab', 'b', 'compose.yaml'), compose('mine'));
  assert.ok((await gitStatus(r, false)).changed.includes('b/compose.yaml'));
  const d = await gitDiff(r, 'local');
  assert.match(d, /nginx:mine/);
  assert.doesNotMatch(d, /private/);
  assert.equal(gitFor(join(config.stacksDir, 'lab', 'b'))?.id, r.id);
  assert.equal(gitFor(join(config.stacksDir, 'laboratory')), undefined);

  // rolling one stack back leaves the others of the repository alone
  await gitPull(r, quiet, true);
  const snap = await createSnapshot(await getStack('a'), 'auto', null, null);
  commit('both change', { 'a/compose.yaml': compose('a2'), 'b/compose.yaml': compose('b2') });
  await gitPull(r, quiet);
  await restoreSnapshot(await getStack('a'), snap.id, quiet);
  assert.deepEqual([read('lab', 'a', 'compose.yaml'), read('lab', 'b', 'compose.yaml')], [compose('a'), compose('b2')]);
});

test('the token is never sent back', async () => {
  const g = await oper.call('GET', '/api/stacks/web/git');
  assert.equal(g.body.hasToken, true);
  assert.ok(!JSON.stringify(g.body).includes('t0ken'));
  assert.equal((db.prepare("SELECT token t FROM git_repos WHERE folder = 'web'").get() as { t: string }).t, 't0ken');
});

test('comparing a snapshot hides .env until the password is given', async () => {
  const s = await getStack('web');
  const snap = await createSnapshot(s, 'manual', null, null);
  writeFileSync(join(config.stacksDir, 'web', '.env'), 'SECRET=2\n');
  const path = `/api/stacks/web/snapshots/${snap.id}/compare`;
  assert.deepEqual((await oper.call('GET', path)).body.files, [{ name: '.env', before: null, after: null, secret: true }]);
  assert.equal((await oper.call('GET', `${path}?env=1`)).status, 403);
});

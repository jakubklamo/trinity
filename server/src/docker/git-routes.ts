import type { FastifyInstance, FastifyRequest } from 'fastify';
import { relative, sep } from 'node:path';
import { db, audit } from '../db.ts';
import { config } from '../config.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { enqueue, summary } from '../jobs.ts';
import { bus } from './client.ts';
import { FOLDER_RE, getStack, listStacks } from './stacks.ts';
import { createSnapshot } from './snapshots.ts';
import { BRANCH_RE, URL_RE, connect, disconnect, gitDiff, gitFor, gitHint, gitPull, gitStatus } from './git.ts';

const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
const who = (req: FastifyRequest) => ({ userId: req.user!.id, username: req.user!.username, ip: req.ip });
const changed = (stack?: string) => bus.emit('event', { type: 'stacks', stack });
const me = (req: FastifyRequest) => ({ id: req.user!.id, username: req.user!.username });

const source = z.object({
  url: z.string().max(500).regex(URL_RE, 'Use the https:// address of the repository, without a user name in it'),
  branch: z.union([z.literal(''), z.string().regex(BRANCH_RE, 'That is not a branch name')]).default(''),
  token: z.string().max(500).default(''), insecure: z.boolean().default(false),
});

export default async function gitRoutes(app: FastifyInstance) {
  /** A new folder from a repository, with one stack or many in it. */
  app.post('/api/stacks-bulk/clone', operator, async (req) => {
    const b = parse(source.extend({ folder: z.string().regex(FOLDER_RE, 'Folder: up to 3 levels of letters, digits, "-", "_" or "."') }), req.body);
    if (gitFor(`${config.stacksDir}${sep}${b.folder.split('/').join(sep)}`)) fail(409, 'That folder lies in a repository that is connected already');
    audit({ ...who(req), action: 'git.clone', target: b.folder, detail: { url: b.url, branch: b.branch } });
    return { job: summary(enqueue({
      title: `Clone into ${b.folder}`, user: me(req),
      run: async (out) => {
        out(`Fetching ${b.url}\n`);
        const r = await connect(b.folder, b, true);
        const inside = (await listStacks()).stacks.filter((s) => gitFor(s.dir)?.id === r.id).map((s) => s.name);
        out(inside.length ? `Stacks: ${inside.join(', ')}\n` : 'No compose file found in it, so there is no stack to show yet.\n');
        changed();
        return 0;
      },
    })) };
  });

  const find = async (req: FastifyRequest) => {
    const s = await getStack((req.params as { name: string }).name);
    return { s, r: gitFor(s.dir) };
  };
  const connected = async (req: FastifyRequest) => { const { s, r } = await find(req); return { s, r: r ?? fail(404, 'This stack is not connected to a repository') }; };

  app.get('/api/stacks/:name/git', operator, async (req) => {
    const { s, r } = await find(req);
    if (!r) return { connected: false, possible: s.managed, hint: s.dir ? await gitHint(s.dir) : null };
    const others = (await listStacks()).stacks.filter((x) => x.name !== s.name && gitFor(x.dir)?.id === r.id).map((x) => x.name);
    return { connected: true, others, ...(await gitStatus(r, (req.query as { look?: string }).look === '1')) };
  });

  app.get('/api/stacks/:name/git/diff', operator, async (req) => {
    const { r } = await connected(req);
    return { diff: await gitDiff(r, parse(z.object({ commit: z.string().max(40) }), req.query).commit) };
  });

  /** Connects the folder of an existing stack. Its files stay as they are; the Git tab then shows how they differ. */
  app.post('/api/stacks/:name/git', operator, async (req) => {
    const b = parse(source, req.body);
    const { s, r: old } = await find(req);
    if (old) fail(409, 'This stack is connected already');
    if (!s.managed || !s.dir) fail(400, 'Only stacks in the stacks folder can be connected');
    audit({ ...who(req), action: 'git.connect', target: s.name, detail: { url: b.url, branch: b.branch } });
    return { job: summary(enqueue({
      title: `Connect ${s.name} to Git`, stack: s.name, user: me(req),
      run: async (out) => {
        out(`Fetching ${b.url}\n`);
        const r = await connect(relative(config.stacksDir, s.dir!).split(sep).join('/'), b, false);
        out(`Connected to ${r.branch}. No file was changed.\n`);
        changed(s.name);
        return 0;
      },
    })) };
  });

  app.patch('/api/stacks/:name/git', operator, async (req) => {
    const b = parse(z.object({ token: z.string().max(500).optional(), insecure: z.boolean().optional(), pullOnUpdate: z.boolean().optional() }), req.body);
    const { s, r } = await connected(req);
    db.prepare('UPDATE git_repos SET token = ?, insecure = ?, pull_on_update = ? WHERE id = ?').run(b.token ?? r.token, Number(b.insecure ?? r.insecure), Number(b.pullOnUpdate ?? r.pull_on_update), r.id);
    audit({ ...who(req), action: 'git.settings', target: s.name });
    return { ok: true };
  });

  app.delete('/api/stacks/:name/git', operator, async (req) => {
    const { s, r } = await connected(req);
    await disconnect(r);
    audit({ ...who(req), action: 'git.disconnect', target: s.name });
    changed(s.name);
    return { ok: true };
  });

  app.post('/api/stacks/:name/git/pull', operator, async (req) => {
    const { force } = parse(z.object({ force: z.boolean().default(false) }).default({ force: false }), req.body ?? {});
    const { s, r } = await connected(req);
    audit({ ...who(req), action: 'git.pull', target: s.name, detail: force ? { force } : undefined });
    return { job: summary(enqueue({
      title: `Pull ${s.name} from Git`, stack: s.name, user: me(req),
      run: async (out) => {
        const snap = await createSnapshot(await getStack(s.name), 'auto', 'before git pull', req.user!.username);
        out(`Snapshot ${snap.id} saved\n`);
        try { return (await gitPull(r, out, force)).ok ? 0 : 1; } finally { changed(s.name); }
      },
    })) };
  });
}

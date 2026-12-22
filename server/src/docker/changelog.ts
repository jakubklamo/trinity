// What changed in an image update: release notes from the image's GitHub repository, and a warning for
// major versions (they often need manual steps).
import type { FastifyInstance } from 'fastify';
import { http } from '../http.ts';
import { parse, z } from '../validate.ts';
import { requireAuth } from '../auth/sessions.ts';
import { docker } from './client.ts';

export interface Release { tag: string; name: string; date: string; body: string; url: string; prerelease: boolean }
export interface Changelog { source: string | null; current: string | null; latest: string | null; major: boolean; releases: Release[]; note?: string }

const cache = new Map<string, { at: number; releases: Release[] }>();

/** owner/repo of the image's source code, from its labels or its registry path. */
function repoOf(ref: string, labels: Record<string, string>) {
  const url = labels['org.opencontainers.image.source'] || labels['org.opencontainers.image.url'] || '';
  const gh = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?]|$)/.exec(url);
  if (gh) return `${gh[1]}/${gh[2]}`;
  const ghcr = /^ghcr\.io\/([\w.-]+)\/([\w.-]+)/.exec(ref);
  if (ghcr) return `${ghcr[1]}/${ghcr[2]}`;
  const ls = /^(?:lscr\.io\/)?linuxserver\/([\w.-]+)/.exec(ref);
  if (ls) return `linuxserver/docker-${ls[1]}`;
  return null;
}

const ver = (s: string | null | undefined) => (s ?? '').replace(/^[^\d]*/, '').replace(/^(\d+(?:\.\d+)*).*$/, '$1');
const majorOf = (s: string | null | undefined) => { const m = /^(\d+)/.exec(ver(s)); return m ? Number(m[1]) : null; };

export async function releases(repo: string): Promise<Release[]> {
  const c = cache.get(repo);
  if (c && c.at > Date.now() - 6 * 3_600_000) return c.releases;
  const r = await http(`https://api.github.com/repos/${repo}/releases?per_page=10`, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, timeout: 8000 });
  if (r.status === 403 || r.status === 429) throw new Error('GitHub rate limit reached, try again in an hour');
  if (r.status !== 200) throw new Error(`GitHub answered ${r.status}`);
  const list = r.json<{ tag_name: string; name: string | null; published_at: string; body: string | null; html_url: string; prerelease: boolean; draft: boolean }[]>()
    .filter((x) => !x.draft).map((x) => ({ tag: x.tag_name, name: x.name || x.tag_name, date: x.published_at, body: (x.body ?? '').slice(0, 6000), url: x.html_url, prerelease: x.prerelease }));
  cache.set(repo, { at: Date.now(), releases: list });
  return list;
}

export async function changelogFor(ref: string): Promise<Changelog> {
  const img = await docker.getImage(ref).inspect().catch(() => null);
  const labels = (img?.Config?.Labels ?? {}) as Record<string, string>;
  const repo = repoOf(ref, labels);
  const current = labels['org.opencontainers.image.version'] || null;
  if (!repo) return { source: null, current, latest: null, major: false, releases: [], note: 'The image does not say where its source code lives, so there are no release notes to show.' };
  const all = (await releases(repo)).filter((x) => !x.prerelease);
  // newer than what runs: everything above the release that matches the current version
  const cur = ver(current);
  const at = cur ? all.findIndex((x) => ver(x.tag) === cur || x.tag.includes(cur)) : -1;
  const newer = at > 0 ? all.slice(0, at) : at === 0 ? [] : all.slice(0, 5);
  const latest = all[0]?.tag ?? null;
  const a = majorOf(current), b = majorOf(latest);
  return { source: `https://github.com/${repo}`, current, latest, major: a !== null && b !== null && b > a, releases: newer, note: at < 0 && cur ? `Could not find ${current} among the releases; showing the latest ones.` : undefined };
}

export default async function changelogRoutes(app: FastifyInstance) {
  app.get('/api/updates/changelog', { preHandler: requireAuth({ docker: true }) }, async (req) => {
    const { image } = parse(z.object({ image: z.string().min(1).max(300) }), req.query);
    try { return await changelogFor(image); } catch (e) { return { source: null, current: null, latest: null, major: false, releases: [], note: (e as Error).message }; }
  });
}

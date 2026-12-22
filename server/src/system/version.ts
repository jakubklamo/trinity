// Is there a newer Trinity? Asks GitHub once a day; can be switched off in Settings, System.
import type { FastifyInstance } from 'fastify';
import { settings } from '../db.ts';
import { config } from '../config.ts';
import { requireAuth } from '../auth/sessions.ts';
import { releases } from '../docker/changelog.ts';
import { notify } from '../notify/notify.ts';

const REPO = 'jakubklamo/trinity';

/** < 0 when a is older than b. */
export function cmpVersion(a: string, b: string) {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

interface Latest { version: string; url: string }
export const versionCheckOn = () => settings.get('version_check', true);

async function check() {
  if (!versionCheckOn()) return;
  const r = (await releases(REPO)).find((x) => !x.prerelease);
  if (!r) return;
  const latest: Latest = { version: r.tag.replace(/^v/, ''), url: r.url };
  settings.set('version_latest', latest);
  if (cmpVersion(config.version, latest.version) >= 0 || settings.get('version_told', '') === latest.version) return;
  settings.set('version_told', latest.version);
  notify('updates', { title: `Trinity ${latest.version} is out`, body: `This server runs ${config.version}.`, level: 'info', link: latest.url });
}

export function startVersionCheck() {
  const run = () => check().catch(() => { /* offline or rate limited: tomorrow again */ });
  setTimeout(run, 60_000).unref();
  setInterval(run, 86_400_000).unref();
}

export default async function versionRoutes(app: FastifyInstance) {
  app.get('/api/release', { preHandler: requireAuth() }, async () => {
    const latest = versionCheckOn() ? settings.get<Latest | null>('version_latest', null) : null;
    return { version: config.version, latest: latest && cmpVersion(config.version, latest.version) < 0 ? latest : null };
  });
}

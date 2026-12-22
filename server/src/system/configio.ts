// Export / import of everything you set up in Trinity (boards, monitors, integrations, schedules…) as one JSON
// file: for backups of the config itself, moving to a new server, or keeping it in git.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db, settings, audit, tx } from '../db.ts';
import { config } from '../config.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth, isElevated } from '../auth/sessions.ts';
import { isOwner } from '../auth/users.ts';
import { maskUrl } from '../backup/restic.ts';

const SECRET = /pass|secret|token|apikey|api_key|key$|private/i;
type Row = Record<string, unknown>;
const TABLES: { name: string; cols: string[]; json: string[] }[] = [
  { name: 'boards', cols: ['name', 'icon', 'position', 'data', 'updated_at'], json: ['data'] },
  { name: 'monitors', cols: ['name', 'type', 'target', 'config', 'interval', 'retries', 'enabled', 'group_name', 'push_token', 'position', 'created_at'], json: ['config'] },
  { name: 'status_pages', cols: ['slug', 'title', 'description', 'monitors', 'created_at'], json: ['monitors'] },
  { name: 'integrations', cols: ['type', 'name', 'url', 'config', 'created_at'], json: ['config'] },
  { name: 'notification_channels', cols: ['type', 'name', 'config', 'events', 'enabled', 'created_at'], json: ['config', 'events'] },
  { name: 'backup_repos', cols: ['name', 'kind', 'location', 'password', 'env', 'created_at'], json: ['env'] },
  { name: 'schedules', cols: ['name', 'cron', 'action', 'enabled', 'catch_up', 'created_by', 'created_at'], json: ['action'] },
  { name: 'templates', cols: ['name', 'description', 'icon', 'compose', 'env', 'created_by', 'created_at'], json: [] },
  { name: 'hosts', cols: ['name', 'url', 'token', 'created_at'], json: [] },
];
const SETTINGS = ['metric_limits', 'log_alerts', 'image_scan', 'public_url', 'update_check_hours', 'require_mfa_all', 'dns_servers', 'npm', 'oidc', 'dns_default_answer', 'digest', 'ups'];

/** Blanks every value whose key looks secret, at any depth. */
function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET.test(k) && typeof x === 'string' ? '' : strip(x)]));
  return v;
}

function exportAll(secrets: boolean) {
  const out: Record<string, unknown> = { trinity: config.version, kind: 'trinity-config', version: 1, exportedAt: new Date().toISOString(), secrets };
  for (const t of TABLES) {
    out[t.name] = (db.prepare(`SELECT id, ${t.cols.join(', ')} FROM ${t.name} ORDER BY id`).all() as Row[]).map((r) => {
      const row: Row = { ...r };
      for (const j of t.json) { try { row[j] = JSON.parse(String(row[j] ?? 'null')); } catch { /* keep text */ } }
      if (!secrets) {
        if ('password' in row) row.password = '';
        if ('location' in row) row.location = maskUrl(String(row.location));
        if ('token' in row) row.token = '';
        if ('push_token' in row) row.push_token = null;
        if (t.name === 'templates') row.env = String(row.env ?? '').replace(/=.*$/gm, '=');
        for (const j of t.json) row[j] = strip(row[j]);
      }
      return row;
    });
  }
  out.settings = Object.fromEntries(SETTINGS.map((k) => [k, settings.get(k, null)]).filter(([, v]) => v !== null).map(([k, v]) => [k, secrets ? v : strip(v)]));
  return out;
}

function importAll(data: Record<string, unknown>, only: string[], owner: boolean) {
  const counts: Record<string, number> = {};
  const ids: Record<string, Map<number, number>> = {};
  tx(() => {
    for (const t of TABLES) {
      if (!only.includes(t.name) || !Array.isArray(data[t.name])) continue;
      ids[t.name] = new Map();
      for (const r of data[t.name] as Row[]) {
        // rows that cannot work without their secret are skipped instead of half imported
        if (t.name === 'backup_repos' && !r.password) continue;
        if (t.name === 'hosts' && !r.token) continue;
        // running commands inside containers is the owner's to schedule, also through a file
        if (t.name === 'schedules' && (r.action as { type?: string } | null)?.type === 'exec' && !owner) { counts.skipped = (counts.skipped ?? 0) + 1; continue; }
        const row: Row = { ...r };
        if (t.name === 'status_pages') {
          row.monitors = ((r.monitors as number[]) ?? []).map((m) => ids.monitors?.get(m)).filter(Boolean);
          if (db.prepare('SELECT 1 FROM status_pages WHERE slug = ?').get(String(r.slug))) row.slug = `${r.slug}-${Date.now().toString(36).slice(-4)}`;
        }
        if (t.name === 'schedules') { const a = r.action as { repo?: number } | null; if (a?.repo && ids.backup_repos?.has(a.repo)) row.action = { ...a, repo: ids.backup_repos.get(a.repo) }; }
        if (t.name === 'boards') {
          const d = r.data as { sections?: { tiles?: { integration?: number }[] }[] } | null;
          for (const s of d?.sections ?? []) for (const tile of s.tiles ?? []) if (tile.integration && ids.integrations?.has(tile.integration)) tile.integration = ids.integrations.get(tile.integration);
        }
        // files exported before 1.2 do not have it
        if (t.name === 'schedules') row.catch_up ??= (r.action as { type?: string } | null)?.type === 'backup' ? 1 : 0;
        if (t.name === 'monitors' && row.type === 'push' && !row.push_token) row.push_token = Math.random().toString(36).slice(2, 14) + Math.random().toString(36).slice(2, 14);
        const vals = t.cols.map((c) => {
          const v = row[c];
          if (t.json.includes(c)) return JSON.stringify(v ?? (c === 'events' || c === 'monitors' ? [] : {}));
          if (c.endsWith('_at') && (v === undefined || v === null)) return Date.now();
          return v === undefined ? null : typeof v === 'boolean' ? Number(v) : v as string | number | null;
        });
        const res = db.prepare(`INSERT INTO ${t.name} (${t.cols.join(', ')}) VALUES (${t.cols.map(() => '?').join(', ')})`).run(...(vals as (string | number | null)[]));
        ids[t.name].set(Number(r.id), Number(res.lastInsertRowid));
        counts[t.name] = (counts[t.name] ?? 0) + 1;
      }
    }
    if (only.includes('settings') && data.settings && typeof data.settings === 'object') {
      for (const [k, v] of Object.entries(data.settings as Row)) if (SETTINGS.includes(k) && v !== null) { settings.set(k, v); counts.settings = (counts.settings ?? 0) + 1; }
    }
  });
  return counts;
}

export default async function configRoutes(app: FastifyInstance) {
  const admin = { preHandler: requireAuth({ role: 'admin' }) };
  const needElevation = (req: FastifyRequest) => { if (!isElevated(req)) fail(403, 'Confirm your password first', 'ELEVATION_REQUIRED'); };

  app.get('/api/config/export', admin, async (req, reply) => {
    const secrets = (req.query as { secrets?: string }).secrets === '1';
    if (secrets) needElevation(req);
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'config.export', detail: { secrets } });
    reply.header('content-disposition', `attachment; filename="trinity-config-${new Date().toISOString().slice(0, 10)}${secrets ? '-with-secrets' : ''}.json"`);
    return exportAll(secrets);
  });

  app.post('/api/config/import', { ...admin, bodyLimit: 20 * 1024 * 1024 }, async (req) => {
    needElevation(req);
    const b = parse(z.object({ data: z.record(z.string(), z.unknown()), only: z.array(z.string()).max(20) }), req.body);
    if (b.data.kind !== 'trinity-config') fail(400, 'This is not a Trinity configuration file');
    const counts = importAll(b.data, b.only, isOwner(req.user!));
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'config.import', detail: counts });
    return { counts };
  });
}

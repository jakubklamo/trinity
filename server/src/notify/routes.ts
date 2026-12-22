import type { FastifyInstance, FastifyRequest } from 'fastify';
import { db, settings, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { hasDocker } from '../auth/users.ts';
import { CHANNELS, SECRET_FIELDS, MASK, channelTypes, getSmtp, sendMail } from './channels.ts';
import { EVENTS, sendTo, testMessage } from './notify.ts';
import { checkUpdates, listUpdates, updateStatus } from '../docker/updates.ts';

interface Row { id: number; type: string; name: string; config: string; events: string; enabled: number; user_id: number | null; created_at: number; last_sent_at: number | null; last_error: string | null }

const viewer = { preHandler: requireAuth() };
const operator = { preHandler: requireAuth({ role: 'operator' }) };
const admin = { preHandler: requireAuth({ role: 'admin' }) };
const isAdmin = (req: FastifyRequest) => req.user!.role === 'admin';

function toApi(r: Row) {
  const cfg = JSON.parse(r.config) as Record<string, string>;
  const shown = Object.fromEntries(Object.entries(cfg).map(([k, v]) => [k, SECRET_FIELDS.has(k) && v ? MASK : v]));
  return { id: r.id, type: r.type, name: r.name, config: shown, events: JSON.parse(r.events), enabled: !!r.enabled, mine: r.user_id !== null, createdAt: r.created_at, lastSentAt: r.last_sent_at, lastError: r.last_error };
}

function load(req: FastifyRequest, id: number) {
  const r = db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(id) as Row | undefined;
  if (!r) return fail(404, 'Channel not found');
  if (!isAdmin(req) && r.user_id !== req.user!.id) fail(403, 'Not your channel');
  return r;
}

const body = z.object({
  type: z.string(), name: z.string().min(1).max(60), config: z.record(z.string(), z.any()).default({}),
  events: z.array(z.string()).default(Object.keys(EVENTS)), enabled: z.boolean().default(true),
});

function cleanConfig(type: string, cfg: Record<string, unknown>, old?: Record<string, string>) {
  const t = CHANNELS[type] ?? fail(400, 'Unknown channel type');
  const out: Record<string, string> = {};
  for (const f of t.fields) {
    let v = cfg[f.key];
    if (v === MASK && old) v = old[f.key];
    const s = v === undefined || v === null ? '' : String(v).slice(0, 2000);
    if (f.required && !s) fail(400, `${f.label} is required`);
    if (s) out[f.key] = s;
  }
  return out;
}

export default async function notifyRoutes(app: FastifyInstance) {
  app.get('/api/notify/types', viewer, async () => ({ types: channelTypes(), events: EVENTS }));

  app.get('/api/notify/channels', viewer, async (req) => {
    const rows = isAdmin(req)
      ? db.prepare('SELECT * FROM notification_channels ORDER BY id').all()
      : db.prepare('SELECT * FROM notification_channels WHERE user_id = ? ORDER BY id').all(req.user!.id);
    return (rows as unknown as Row[]).map(toApi);
  });

  app.post('/api/notify/channels', viewer, async (req) => {
    const b = parse(body, req.body);
    if (!isAdmin(req)) fail(403, 'Only admins can add notification channels');
    const events = b.events.filter((e) => e in EVENTS && (isAdmin(req) || e !== 'security'));
    const r = db.prepare('INSERT INTO notification_channels (type, name, config, events, enabled, user_id, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(b.type, b.name, JSON.stringify(cleanConfig(b.type, b.config)), JSON.stringify(events), b.enabled ? 1 : 0, null, Date.now());
    audit({ userId: req.user!.id, username: req.user!.username, action: 'notify.channel_add', target: `${b.type}:${b.name}`, ip: req.ip });
    return toApi(db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(Number(r.lastInsertRowid)) as unknown as Row);
  });

  app.put('/api/notify/channels/:id', viewer, async (req) => {
    const old = load(req, Number((req.params as { id: string }).id));
    const b = parse(body.partial(), req.body);
    const cfg = b.config ? JSON.stringify(cleanConfig(old.type, b.config, JSON.parse(old.config))) : old.config;
    const events = b.events ? b.events.filter((e) => e in EVENTS && (isAdmin(req) || e !== 'security')) : JSON.parse(old.events);
    db.prepare('UPDATE notification_channels SET name = ?, config = ?, events = ?, enabled = ? WHERE id = ?')
      .run(b.name ?? old.name, cfg, JSON.stringify(events), b.enabled === undefined ? old.enabled : b.enabled ? 1 : 0, old.id);
    return toApi(db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(old.id) as unknown as Row);
  });

  app.delete('/api/notify/channels/:id', viewer, async (req) => {
    const old = load(req, Number((req.params as { id: string }).id));
    db.prepare('DELETE FROM notification_channels WHERE id = ?').run(old.id);
    return { ok: true };
  });

  app.post('/api/notify/channels/:id/test', viewer, async (req) => {
    const r = load(req, Number((req.params as { id: string }).id));
    try { await sendTo(r, testMessage()); } catch (e) { fail(400, (e as Error).message); }
    return { ok: true };
  });

  app.get('/api/smtp', admin, async () => {
    const s = getSmtp();
    return s ? { ...s, pass: s.pass ? MASK : '' } : { host: '', port: '587', secure: 'false', user: '', pass: '', from: '' };
  });
  app.put('/api/smtp', admin, async (req) => {
    const b = parse(z.object({ host: z.string().max(200), port: z.string().max(6).default('587'), secure: z.string().default('false'), user: z.string().max(200).default(''), pass: z.string().max(500).default(''), from: z.string().max(200) }), req.body);
    if (b.host && !b.from) fail(400, 'Sender (From) is required');
    const old = getSmtp();
    settings.set('smtp', { ...b, pass: b.pass === MASK ? old?.pass ?? '' : b.pass });
    audit({ userId: req.user!.id, username: req.user!.username, action: 'settings.smtp', ip: req.ip });
    return { ok: true };
  });
  app.post('/api/smtp/test', admin, async (req) => {
    const { to } = parse(z.object({ to: z.string().min(3).max(300) }), req.body);
    try {
      await sendMail({ to, subject: '[Trinity] SMTP test', text: 'Trinity can send email. Nothing else to do.' });
    } catch (e) { fail(400, (e as Error).message); }
    return { ok: true };
  });

  // in-app feed
  app.get('/api/notifications', viewer, async (req) => {
    const q = req.query as { limit?: string; event?: string };
    const limit = Math.min(Number(q.limit) || 40, 300);
    // "Clear" is per user: everything up to the id they cleared at stays hidden for them
    const cleared = Number((JSON.parse(req.user!.prefs || '{}') as { clearedNotifications?: number }).clearedNotifications) || 0;
    const rows = q.event && /^[a-z]+$/.test(q.event)
      ? db.prepare('SELECT id, ts, event, level, title, body, link FROM notifications WHERE event = ? AND id > ? ORDER BY id DESC LIMIT ?').all(q.event, cleared, limit)
      : db.prepare('SELECT id, ts, event, level, title, body, link FROM notifications WHERE id > ? ORDER BY id DESC LIMIT ?').all(cleared, limit);
    return rows
      .filter((n) => {
        const ev = (n as { event: string }).event;
        if (isAdmin(req)) return true;
        if (ev === 'security') return false;
        return hasDocker(req.user!) || !['updates', 'containers', 'tasks', 'digest'].includes(ev);
      });
  });

  app.delete('/api/notifications', viewer, async (req) => {
    const max = (db.prepare('SELECT COALESCE(MAX(id), 0) m FROM notifications').get() as { m: number }).m;
    const prefs = { ...JSON.parse(req.user!.prefs || '{}'), clearedNotifications: max };
    db.prepare('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify(prefs), req.user!.id);
    return { ok: true };
  });

  app.get('/api/notify/settings', admin, async () => ({ publicUrl: settings.get('public_url', ''), updateCheckHours: settings.get('update_check_hours', 6) }));
  app.patch('/api/notify/settings', admin, async (req) => {
    const b = parse(z.object({ publicUrl: z.string().max(200).optional(), updateCheckHours: z.number().min(0).max(168).optional() }), req.body);
    if (b.publicUrl !== undefined) {
      if (b.publicUrl && !/^https?:\/\/[^/]+/.test(b.publicUrl)) fail(400, 'Address must start with http:// or https://');
      settings.set('public_url', b.publicUrl.replace(/\/$/, ''));
    }
    if (b.updateCheckHours !== undefined) settings.set('update_check_hours', b.updateCheckHours);
    return { publicUrl: settings.get('public_url', ''), updateCheckHours: settings.get('update_check_hours', 6) };
  });

  // update watcher
  const dockerViewer = { preHandler: requireAuth({ docker: true }) };
  app.get('/api/updates', dockerViewer, async () => ({ ...updateStatus(), images: listUpdates() }));
  app.post('/api/updates/check', { preHandler: requireAuth({ role: 'operator', docker: true }) }, async () => { checkUpdates('manual'); return { ok: true }; });

}

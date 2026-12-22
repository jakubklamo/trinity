import type { FastifyInstance } from 'fastify';
import { db, audit, auditDays, settings } from '../db.ts';
import { notify } from '../notify/notify.ts';
import { parse, z } from '../validate.ts';
import { fail, hashPassword, tempPassword } from '../util.ts';
import { requireAuth } from './sessions.ts';
import { createUser, getUser, getUserByName, publicUser, isOwner, type UserRow } from './users.ts';

const role = z.enum(['admin', 'operator', 'viewer']);
const adminCount = () => (db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND disabled = 0").get() as { n: number }).n;

export default async function adminRoutes(app: FastifyInstance) {
  const admin = { preHandler: requireAuth({ role: 'admin' }) };
  const who = (req: { user?: UserRow; ip: string }) => ({ userId: req.user?.id, username: req.user?.username, ip: req.ip });

  /** Other admins can manage everyone but the owner: otherwise they could take the account over and become the owner. */
  const notOwner = (req: { user?: UserRow }, u: UserRow) => { if (isOwner(u) && u.id !== req.user!.id) fail(403, 'Only the owner can change the owner account', 'FORBIDDEN'); };

  app.get('/api/users', admin, async () => (db.prepare('SELECT * FROM users ORDER BY id').all() as unknown as UserRow[]).map(publicUser));

  app.post('/api/users', admin, async (req) => {
    const b = parse(z.object({ username: z.string().regex(/^[a-zA-Z0-9_.@-]{3,32}$/), role, envAccess: z.boolean().default(false), dockerAccess: z.boolean().optional() }), req.body);
    // viewers default to the dashboard only
    const dockerAccess = b.dockerAccess ?? b.role !== 'viewer';
    if (getUserByName(b.username)) fail(409, 'That username is taken');
    const { id, password } = await createUser(b.username, b.role, b.envAccess);
    if (!dockerAccess) db.prepare('UPDATE users SET docker_access = 0 WHERE id = ?').run(id);
    audit({ ...who(req), action: 'user.create', target: b.username, detail: { role: b.role } });
    notify('security', { title: `New user: ${b.username}`, body: `Created by ${req.user!.username} with role ${b.role}.`, level: 'info', link: '/settings/users' });
    return { user: publicUser(getUser(id)!), temporaryPassword: password };
  });

  app.patch('/api/users/:id', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = parse(z.object({ role: role.optional(), envAccess: z.boolean().optional(), dockerAccess: z.boolean().optional(), shellAccess: z.boolean().optional(), disabled: z.boolean().optional() }), req.body);
    const u = getUser(id) ?? fail(404, 'User not found');
    if (b.shellAccess !== undefined && !isOwner(req.user!)) fail(403, 'Only the owner (the first admin) gives shell access', 'FORBIDDEN');
    notOwner(req, u);
    const demoting = u.role === 'admin' && ((b.role && b.role !== 'admin') || b.disabled);
    if (demoting && adminCount() <= 1) fail(400, 'At least one active admin must remain');
    if (b.role) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(b.role, id);
    if (b.envAccess !== undefined) db.prepare('UPDATE users SET env_access = ? WHERE id = ?').run(b.envAccess ? 1 : 0, id);
    if (b.dockerAccess !== undefined) db.prepare('UPDATE users SET docker_access = ? WHERE id = ?').run(b.dockerAccess ? 1 : 0, id);
    if (b.shellAccess !== undefined) db.prepare('UPDATE users SET shell_access = ? WHERE id = ?').run(b.shellAccess ? 1 : 0, id);
    if (b.disabled !== undefined) {
      db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(b.disabled ? 1 : 0, id);
      if (b.disabled) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    audit({ ...who(req), action: 'user.update', target: u.username, detail: b });
    return publicUser(getUser(id)!);
  });

  app.post('/api/users/:id/reset-password', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const u = getUser(id) ?? fail(404, 'User not found');
    notOwner(req, u);
    const pw = tempPassword();
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(await hashPassword(pw), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    audit({ ...who(req), action: 'user.reset_password', target: u.username });
    return { temporaryPassword: pw };
  });

  app.post('/api/users/:id/reset-mfa', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const u = getUser(id) ?? fail(404, 'User not found');
    if (id === req.user!.id) fail(400, 'Manage your own two-factor in your account settings');
    notOwner(req, u);
    db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(id);
    db.prepare('DELETE FROM passkeys WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    audit({ ...who(req), action: 'user.reset_mfa', target: u.username });
    notify('security', { title: `Two-factor reset for ${u.username}`, body: `Done by ${req.user!.username}.`, link: '/settings/users' });
    return { ok: true };
  });

  app.delete('/api/users/:id', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const u = getUser(id) ?? fail(404, 'User not found');
    if (id === req.user!.id) fail(400, 'You cannot delete yourself');
    notOwner(req, u);
    if (u.role === 'admin' && adminCount() <= 1) fail(400, 'At least one active admin must remain');
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    audit({ ...who(req), action: 'user.delete', target: u.username });
    notify('security', { title: `User deleted: ${u.username}`, body: `Done by ${req.user!.username}.`, level: 'info', link: '/settings/users' });
    return { ok: true };
  });

  const current = () => ({ requireMfaAll: settings.get('require_mfa_all', false), versionCheck: settings.get('version_check', true), auditDays: auditDays() });
  app.get('/api/settings', admin, async () => current());
  app.patch('/api/settings', admin, async (req) => {
    const b = parse(z.object({ requireMfaAll: z.boolean().optional(), versionCheck: z.boolean().optional(), auditDays: z.union([z.literal(0), z.number().int().min(30).max(3650)]).optional() }), req.body);
    if (b.requireMfaAll !== undefined) settings.set('require_mfa_all', b.requireMfaAll);
    if (b.versionCheck !== undefined) settings.set('version_check', b.versionCheck);
    if (b.auditDays !== undefined) settings.set('audit_days', b.auditDays);
    audit({ ...who(req), action: 'settings.update', detail: b });
    return current();
  });

  app.get('/api/audit', admin, async (req) => {
    const q = req.query as { before?: string; limit?: string };
    const limit = Math.min(Number(q.limit) || 100, 500);
    const before = Number(q.before) || Number.MAX_SAFE_INTEGER;
    return db.prepare('SELECT id, ts, username, action, target, detail, ip FROM audit WHERE id < ? ORDER BY id DESC LIMIT ?').all(before, limit);
  });
}

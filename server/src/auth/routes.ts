import type { FastifyInstance, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { db, audit } from '../db.ts';
import { config } from '../config.ts';
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { notify } from '../notify/notify.ts';
import { parse, z } from '../validate.ts';
import { fail, hashPassword, verifyPassword, passwordProblem } from '../util.ts';
import { verifyTotp, newTotpSecret, otpauthUrl } from './totp.ts';
import {
  getUser, getUserByName, hasMfa, mfaRequired, publicUser, setupState, newRecoveryCodes, useRecoveryCode, passkeyCount,
} from './users.ts';
import {
  startSession, completeMfa, endSession, loadSession, requireAuth, isElevated, requireFresh, ELEVATION_MS,
} from './sessions.ts';
import { registrationOptions, registrationVerify, authenticationOptions, authenticationVerify, listPasskeys } from './webauthn.ts';

// --- naive in-memory brute force protection ---
const attempts = new Map<string, { n: number; until: number }>();
function throttle(key: string) {
  const a = attempts.get(key);
  if (a && a.n >= 8 && a.until > Date.now()) fail(429, 'Too many attempts. Wait a few minutes.', 'RATE_LIMITED');
}
function failed(key: string) {
  const a = attempts.get(key);
  const fresh = !a || a.until < Date.now();
  const n = fresh ? 1 : a!.n + 1;
  attempts.set(key, { n, until: Date.now() + 10 * 60_000 });
  if (n === 8) {
    // "<ip>|<username>" for passwords, "mfa|<user id>" and "elevate|<user id>" for a second factor or password check
    const [kind, name] = key.split('|');
    const user = /^(mfa|elevate)$/.test(kind) ? getUser(Number(name))?.username ?? name : name;
    const what = kind === 'mfa' ? `wrong two-factor codes for "${user}" (the password was right)` : kind === 'elevate' ? `wrong passwords for "${user}" from a signed-in session` : `failed attempts for "${user}" from ${kind}`;
    notify('security', { title: 'Repeated failed sign-ins', body: `${n} ${what}. Further tries are blocked for 10 minutes.`, link: '/settings/system' });
  }
}

const who = (req: FastifyRequest) => ({ userId: req.user?.id, username: req.user?.username, ip: req.ip });

export function me(req: FastifyRequest) {
  return { user: publicUser(req.user!), setup: setupState(req.user!), elevated: isElevated(req) };
}

export default async function authRoutes(app: FastifyInstance) {
  // ---------- sign in ----------
  app.post('/api/auth/login', async (req, reply) => {
    const b = parse(z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(256) }), req.body);
    const key = `${req.ip}|${b.username.toLowerCase()}`;
    throttle(key);
    const u = getUserByName(b.username);
    const ok = u && !u.disabled && (await verifyPassword(b.password, u.password_hash));
    if (!ok) {
      failed(key);
      audit({ action: 'auth.login_failed', target: b.username, ip: req.ip });
      fail(401, 'Wrong username or password', 'BAD_CREDENTIALS');
    }
    attempts.delete(key);
    const needsSecond = hasMfa(u!);
    startSession(req, reply, u!.id, !needsSecond);
    if (!needsSecond) {
      db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), u!.id);
      audit({ userId: u!.id, username: u!.username, action: 'auth.login', ip: req.ip });
      return { state: 'ok' };
    }
    return { state: 'mfa', methods: { totp: !!u!.totp_secret, passkey: passkeyCount(u!.id) > 0, recovery: true } };
  });

  /** Pending session (password ok) -> second factor. */
  const pending = async (req: FastifyRequest) => {
    loadSession(req);
    if (!req.session) fail(401, 'Sign in again', 'UNAUTHENTICATED');
  };
  const finish = (req: FastifyRequest, reply: Parameters<typeof completeMfa>[1], method: string) => {
    completeMfa(req, reply);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), req.user!.id);
    audit({ ...who(req), action: 'auth.login', detail: { method } });
    return { state: 'ok' };
  };

  /** After a single sign-on that still needs Trinity's second factor. */
  app.get('/api/auth/mfa/methods', { preHandler: pending }, async (req) => ({ totp: !!req.user!.totp_secret, passkey: passkeyCount(req.user!.id) > 0, recovery: true }));

  app.post('/api/auth/mfa/totp', { preHandler: pending }, async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().max(32) }), req.body);
    const key = `mfa|${req.user!.id}`;
    throttle(key);
    const u = req.user!;
    const clean = code.replace(/\s/g, '');
    if (u.totp_secret && verifyTotp(u.totp_secret, clean, u.id)) return finish(req, reply, 'totp');
    if (clean.length > 6 && useRecoveryCode(u.id, clean)) return finish(req, reply, 'recovery');
    failed(key);
    fail(401, 'Invalid code', 'BAD_CODE');
  });

  app.post('/api/auth/mfa/passkey/options', { preHandler: pending }, async (req) => authenticationOptions(req, req.user!.id));
  app.post('/api/auth/mfa/passkey/verify', { preHandler: pending }, async (req, reply) => {
    const b = parse(z.object({ flowId: z.string(), response: z.any() }), req.body);
    // the public passkey sign-in hands out flows for any account, so check whose passkey this was
    if (await authenticationVerify(b.flowId, b.response) !== req.user!.id) fail(401, 'That passkey belongs to another account', 'BAD_CREDENTIALS');
    return finish(req, reply, 'passkey');
  });

  // Usernameless passkey sign-in: a passkey is both factors.
  app.post('/api/auth/passkey/options', async (req) => authenticationOptions(req));
  app.post('/api/auth/passkey/verify', async (req, reply) => {
    const b = parse(z.object({ flowId: z.string(), response: z.any() }), req.body);
    const userId = await authenticationVerify(b.flowId, b.response);
    const u = getUser(userId);
    if (!u || u.disabled) fail(401, 'Account disabled');
    startSession(req, reply, userId, true);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), userId);
    audit({ userId, username: u!.username, action: 'auth.login', detail: { method: 'passkey' }, ip: req.ip });
    return { state: 'ok' };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    loadSession(req);
    endSession(req, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireAuth({ setup: true }) }, async (req) => me(req));

  /** Re-enter the password to unlock sensitive things (.env) for a few minutes. */
  app.post('/api/auth/elevate', { preHandler: requireAuth() }, async (req) => {
    const { password } = parse(z.object({ password: z.string().max(256) }), req.body);
    const key = `elevate|${req.user!.id}`;
    throttle(key);
    // single sign-on accounts have no password of their own: their 2FA code works too
    const u = req.user!;
    const ok = (await verifyPassword(password, u.password_hash)) || (!!u.totp_secret && /^\d{6}$/.test(password.trim()) && verifyTotp(u.totp_secret, password.trim(), u.id));
    if (!ok) { failed(key); fail(401, 'Wrong password or code', 'BAD_CREDENTIALS'); }
    const until = Date.now() + ELEVATION_MS;
    db.prepare('UPDATE sessions SET elevated_until = ? WHERE id = ?').run(until, req.session!.id);
    audit({ ...who(req), action: 'auth.elevate' });
    return { elevatedUntil: until };
  });

  // ---------- own account ----------
  const self = { preHandler: requireAuth({ setup: true }) };

  app.post('/api/account/password', self, async (req) => {
    const b = parse(z.object({ current: z.string().max(256), next: z.string().max(256) }), req.body);
    const u = req.user!;
    if (!(await verifyPassword(b.current, u.password_hash))) fail(401, 'Current password is wrong', 'BAD_CREDENTIALS');
    const p = passwordProblem(b.next);
    if (p) fail(400, p);
    if (b.next === b.current) fail(400, 'Choose a password different from the current one.');
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(await hashPassword(b.next), u.id);
    // sign out every other session of this account
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(u.id, req.session!.id);
    audit({ ...who(req), action: 'account.password' });
    return { ok: true };
  });

  app.post('/api/account/username', self, async (req) => {
    const { username } = parse(z.object({ username: z.string().regex(/^[a-zA-Z0-9_.@-]{3,32}$/, '3-32 letters, digits or _ . @ -') }), req.body);
    const other = getUserByName(username);
    if (other && other.id !== req.user!.id) fail(409, 'That username is taken');
    db.prepare('UPDATE users SET username = ? WHERE id = ?').run(username, req.user!.id);
    audit({ ...who(req), action: 'account.username', detail: { from: req.user!.username, to: username } });
    return { ok: true };
  });

  // TOTP enrolment
  app.post('/api/account/totp/setup', self, async (req) => {
    requireFresh(req);
    const secret = newTotpSecret();
    db.prepare('UPDATE users SET totp_pending = ? WHERE id = ?').run(secret, req.user!.id);
    const url = otpauthUrl(secret, req.user!.username);
    const qr = await QRCode.toDataURL(url, { margin: 1, width: 240, color: { dark: '#000000', light: '#ffffff' } });
    return { secret, url, qr };
  });
  app.post('/api/account/totp/enable', self, async (req) => {
    const { code } = parse(z.object({ code: z.string().max(10) }), req.body);
    const u = getUser(req.user!.id)!;
    if (!u.totp_pending) fail(400, 'Start the setup again');
    if (!verifyTotp(u.totp_pending!, code.replace(/\s/g, ''), u.id)) fail(400, 'That code is not valid. Check the clock on your phone.', 'BAD_CODE');
    const hadMfa = hasMfa(u);
    db.prepare('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL WHERE id = ?').run(u.id);
    audit({ ...who(req), action: 'account.totp_enabled' });
    return { recoveryCodes: hadMfa ? undefined : await newRecoveryCodes(u.id) };
  });
  app.delete('/api/account/totp', self, async (req) => {
    requireFresh(req);
    const u = req.user!;
    if (mfaRequired(u) && passkeyCount(u.id) === 0) fail(400, 'Two-factor is mandatory for your account. Add a passkey before removing TOTP.');
    db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(u.id);
    audit({ ...who(req), action: 'account.totp_disabled' });
    return { ok: true };
  });
  app.post('/api/account/recovery-codes', self, async (req) => {
    requireFresh(req);
    if (!hasMfa(req.user!)) fail(400, 'Enable two-factor first');
    audit({ ...who(req), action: 'account.recovery_codes' });
    return { recoveryCodes: await newRecoveryCodes(req.user!.id) };
  });

  // Passkeys
  app.get('/api/account/passkeys', self, async (req) => listPasskeys(req.user!.id));
  app.post('/api/account/passkeys/options', self, async (req) => { requireFresh(req); return registrationOptions(req, req.user!); });
  app.post('/api/account/passkeys/verify', self, async (req) => {
    const b = parse(z.object({ flowId: z.string(), response: z.any(), name: z.string().min(1).max(64).default('Passkey') }), req.body);
    const hadMfa = hasMfa(req.user!);
    await registrationVerify(req.user!.id, b.flowId, b.response, b.name);
    audit({ ...who(req), action: 'account.passkey_added', detail: { name: b.name } });
    return { recoveryCodes: hadMfa ? undefined : await newRecoveryCodes(req.user!.id) };
  });
  app.delete('/api/account/passkeys/:id', self, async (req) => {
    requireFresh(req);
    const { id } = req.params as { id: string };
    const u = req.user!;
    if (mfaRequired(u) && !u.totp_secret && passkeyCount(u.id) <= 1) fail(400, 'Two-factor is mandatory for your account. Keep at least one method.');
    db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(id, u.id);
    audit({ ...who(req), action: 'account.passkey_removed' });
    return { ok: true };
  });

  // Profile picture: the browser crops and resizes, we only store the small image
  app.post('/api/account/avatar', self, async (req) => {
    const { image } = parse(z.object({ image: z.string().max(600_000) }), req.body);
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image);
    if (!m) fail(400, 'Send a PNG, JPEG or WebP image');
    const buf = Buffer.from(m![2], 'base64');
    if (buf.length > 400_000) fail(400, 'Image is too large (max 400 KB)');
    const dir = join(config.dataDir, 'avatars');
    await mkdir(dir, { recursive: true });
    for (const ext of ['png', 'jpeg', 'webp']) await rm(join(dir, `${req.user!.id}.${ext}`), { force: true });
    await writeFile(join(dir, `${req.user!.id}.${m![1]}`), buf);
    db.prepare('UPDATE users SET avatar_at = ? WHERE id = ?').run(Date.now(), req.user!.id);
    return { ok: true };
  });
  app.delete('/api/account/avatar', self, async (req) => {
    for (const ext of ['png', 'jpeg', 'webp']) await rm(join(config.dataDir, 'avatars', `${req.user!.id}.${ext}`), { force: true });
    db.prepare('UPDATE users SET avatar_at = NULL WHERE id = ?').run(req.user!.id);
    return { ok: true };
  });
  app.get('/api/users/:id/avatar', { preHandler: requireAuth({ setup: true }) }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    for (const ext of ['webp', 'png', 'jpeg']) {
      const p = join(config.dataDir, 'avatars', `${id}.${ext}`);
      if (existsSync(p)) return reply.type(`image/${ext}`).header('cache-control', 'private, max-age=31536000, immutable').send(await readFile(p));
    }
    fail(404, 'No avatar');
  });

  // Per-user preferences (theme, hidden / collapsed stacks …), synced across devices
  app.get('/api/account/prefs', self, async (req) => JSON.parse(req.user!.prefs || '{}'));
  app.patch('/api/account/prefs', self, async (req) => {
    const patch = parse(z.record(z.string(), z.any()), req.body);
    const next = { ...JSON.parse(req.user!.prefs || '{}'), ...patch };
    for (const [k, v] of Object.entries(next)) if (v === null) delete next[k];
    const json = JSON.stringify(next);
    if (json.length > 50_000) fail(400, 'Preferences too large');
    db.prepare('UPDATE users SET prefs = ? WHERE id = ?').run(json, req.user!.id);
    return next;
  });

  // Sessions
  app.get('/api/account/sessions', self, async (req) => {
    const rows = db.prepare('SELECT id, created_at, last_seen_at, ip, user_agent FROM sessions WHERE user_id = ? AND mfa_ok = 1 ORDER BY last_seen_at DESC').all(req.user!.id) as { id: string; created_at: number; last_seen_at: number; ip: string; user_agent: string }[];
    return rows.map((s) => ({ id: s.id.slice(0, 16), current: s.id === req.session!.id, createdAt: s.created_at, lastSeenAt: s.last_seen_at, ip: s.ip, userAgent: s.user_agent }));
  });
  app.delete('/api/account/sessions/:id', self, async (req) => {
    const { id } = req.params as { id: string };
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND substr(id, 1, 16) = ? AND id != ?").run(req.user!.id, id, req.session!.id);
    return { ok: true };
  });
}

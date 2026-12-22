import type { FastifyReply, FastifyRequest } from 'fastify';
import { db } from '../db.ts';
import { config } from '../config.ts';
import { sha256, token, fail } from '../util.ts';
import { timingSafeEqual } from 'node:crypto';
import { getUser, setupState, hasDocker, ROLE_RANK, type Role, type UserRow } from './users.ts';

export const COOKIE = 'trinity_session';
const PENDING_MS = 10 * 60_000;
export const ELEVATION_MS = 5 * 60_000;

export interface SessionRow {
  id: string; user_id: number; mfa_ok: number; elevated_until: number;
  created_at: number; last_seen_at: number; expires_at: number; ip: string | null; user_agent: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    session?: SessionRow;
    user?: UserRow;
  }
}

const isSecure = (req: FastifyRequest) => req.protocol === 'https';

export function startSession(req: FastifyRequest, reply: FastifyReply, userId: number, mfaOk: boolean) {
  const raw = token();
  const now = Date.now();
  const ttl = mfaOk ? config.sessionDays * 86_400_000 : PENDING_MS;
  db.prepare('INSERT INTO sessions (id, user_id, mfa_ok, created_at, last_seen_at, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?,?,?)')
    .run(sha256(raw), userId, mfaOk ? 1 : 0, now, now, now + ttl, req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300));
  reply.setCookie(COOKIE, raw, { path: '/', httpOnly: true, sameSite: 'strict', secure: isSecure(req), maxAge: Math.floor(ttl / 1000) });
}

export function completeMfa(req: FastifyRequest, reply: FastifyReply) {
  const s = req.session!;
  const ttl = config.sessionDays * 86_400_000;
  db.prepare('UPDATE sessions SET mfa_ok = 1, expires_at = ? WHERE id = ?').run(Date.now() + ttl, s.id);
  const raw = req.cookies[COOKIE]!;
  reply.setCookie(COOKIE, raw, { path: '/', httpOnly: true, sameSite: 'strict', secure: isSecure(req), maxAge: Math.floor(ttl / 1000) });
}

export function endSession(req: FastifyRequest, reply: FastifyReply) {
  if (req.session) db.prepare('DELETE FROM sessions WHERE id = ?').run(req.session.id);
  reply.clearCookie(COOKIE, { path: '/' });
}

/**
 * A main Trinity managing this server as an agent. It authenticates with TRINITY_AGENT_TOKEN and tells us
 * who the user is and what they may do; the main instance already checked their login.
 */
function loadAgentCaller(req: FastifyRequest) {
  const h = req.headers;
  const role = (['viewer', 'operator', 'admin'].includes(String(h['x-trinity-role'])) ? h['x-trinity-role'] : 'viewer') as Role;
  const now = Date.now();
  req.user = {
    id: 0, username: `${String(h['x-trinity-user'] ?? 'remote').slice(0, 40)} (remote)`, password_hash: '', role, env_access: h['x-trinity-env'] === '1' ? 1 : 0,
    must_change_password: 0, totp_secret: null, totp_pending: null, disabled: 0, created_at: 0, last_login_at: null, avatar_at: null, prefs: '{}', docker_access: 1, oidc_sub: null, shell_access: h['x-trinity-shell'] === '1' ? 1 : 0,
  };
  req.session = { id: 'agent', user_id: 0, mfa_ok: 1, elevated_until: Number(h['x-trinity-elevated']) || 0, created_at: now, last_seen_at: now, expires_at: now + 60_000, ip: req.ip, user_agent: 'trinity-main' };
}

export function loadSession(req: FastifyRequest) {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (config.agentToken && bearer.length === config.agentToken.length && timingSafeEqual(Buffer.from(bearer), Buffer.from(config.agentToken))) return loadAgentCaller(req);
    return;
  }
  const raw = req.cookies[COOKIE];
  if (!raw) return;
  const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sha256(raw)) as SessionRow | undefined;
  if (!s) return;
  const now = Date.now();
  if (s.expires_at < now) { db.prepare('DELETE FROM sessions WHERE id = ?').run(s.id); return; }
  const u = getUser(s.user_id);
  if (!u || u.disabled) return;
  if (now - s.last_seen_at > 60_000) db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now, s.id);
  req.session = s;
  req.user = u;
}

/** Guard: signed in (password + second factor where enrolled). `setup` lets through accounts that still have to finish onboarding. */
export function requireAuth(opts: { role?: Role; setup?: boolean; docker?: boolean } = {}) {
  return async (req: FastifyRequest) => {
    loadSession(req);
    if (!req.session || !req.user) fail(401, 'Not signed in', 'UNAUTHENTICATED');
    if (!req.session!.mfa_ok) fail(401, 'Second factor required', 'MFA_REQUIRED');
    // agent calls: the main Trinity already checked the user's login and setup
    if (!opts.setup && req.session!.id !== 'agent') {
      const st = setupState(req.user!);
      if (st.changePassword || st.enrollMfa) fail(403, 'Finish account setup first', 'SETUP_REQUIRED');
    }
    if (opts.role && ROLE_RANK[req.user!.role] < ROLE_RANK[opts.role]) fail(403, 'Insufficient permissions', 'FORBIDDEN');
    if (opts.docker && !hasDocker(req.user!)) fail(403, 'Your account has no access to Docker management', 'NO_DOCKER');
  };
}

export function isElevated(req: FastifyRequest) {
  return (req.session?.elevated_until ?? 0) > Date.now();
}

export function requireEnvAccess(req: FastifyRequest) {
  const u = req.user!;
  if (u.role !== 'admin' && !u.env_access) fail(403, 'You do not have access to .env files', 'FORBIDDEN');
  if (!isElevated(req)) fail(403, 'Confirm your password to continue', 'ELEVATION_REQUIRED');
}

/** Changing how an account signs in needs the password again, except while the account is being set up. */
export function requireFresh(req: FastifyRequest) {
  const u = req.user!;
  const st = setupState(u);
  if (st.changePassword || st.enrollMfa || isElevated(req)) return;
  // shortcut: an account made by single sign-on without an authenticator app has nothing to type here; let it confirm with a passkey if that is ever needed
  if (u.oidc_sub && !u.totp_secret) return;
  fail(403, 'Confirm your password to continue', 'ELEVATION_REQUIRED');
}

export function pruneSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

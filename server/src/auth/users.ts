import { db, settings } from '../db.ts';
import { hashPassword, tempPassword, sha256, token } from '../util.ts';
import { log, c } from '../log.ts';

export type Role = 'admin' | 'operator' | 'viewer';
export const ROLE_RANK: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: Role;
  env_access: number;
  must_change_password: number;
  totp_secret: string | null;
  totp_pending: string | null;
  disabled: number;
  created_at: number;
  last_login_at: number | null;
  avatar_at: number | null;
  prefs: string;
  docker_access: number;
  shell_access?: number;
  oidc_sub: string | null;
}

export const getUser = (id: number) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
export const getUserByName = (name: string) => db.prepare('SELECT * FROM users WHERE username = ?').get(name) as UserRow | undefined;
export const passkeyCount = (userId: number) => (db.prepare('SELECT COUNT(*) n FROM passkeys WHERE user_id = ?').get(userId) as { n: number }).n;

/** Admins always; others unless an admin limited them to the dashboard. */
/** The first admin (created on first start): always has a shell in containers and decides who else gets one. */
export const isOwner = (u: { id: number; role: string }) => u.role === 'admin' && u.id === (db.prepare("SELECT MIN(id) id FROM users WHERE role = 'admin'").get() as { id: number | null }).id;
export const hasDocker = (u: UserRow) => u.role === 'admin' || !!u.docker_access;
/** A shell inside containers: the owner, and operators or admins the owner allowed. */
export const hasShell = (u: UserRow) => hasDocker(u) && (u.role === 'admin' || u.role === 'operator') && (!!u.shell_access || (u.id > 0 && isOwner(u)));

export const hasMfa = (u: UserRow) => !!u.totp_secret || passkeyCount(u.id) > 0;
export const mfaRequired = (u: UserRow) => u.role === 'admin' || settings.get('require_mfa_all', false);

export function setupState(u: UserRow) {
  return { changePassword: !!u.must_change_password, enrollMfa: mfaRequired(u) && !hasMfa(u) };
}

export function publicUser(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    envAccess: u.role === 'admin' || !!u.env_access,
    dockerAccess: hasDocker(u),
    shellAccess: hasShell(u),
    owner: isOwner(u),
    sso: !!u.oidc_sub,
    avatar: u.avatar_at ? `/api/users/${u.id}/avatar?v=${u.avatar_at}` : null,
    disabled: !!u.disabled,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at,
    mfa: { totp: !!u.totp_secret, passkeys: passkeyCount(u.id), required: mfaRequired(u) },
    mustChangePassword: !!u.must_change_password,
  };
}

export async function createUser(username: string, role: Role, envAccess = false) {
  const pw = tempPassword();
  const r = db.prepare('INSERT INTO users (username, password_hash, role, env_access, must_change_password, created_at) VALUES (?,?,?,?,1,?)')
    .run(username, await hashPassword(pw), role, envAccess ? 1 : 0, Date.now());
  return { id: Number(r.lastInsertRowid), password: pw };
}

/** First start: create the admin account. Returns the temporary password so it can be printed last. */
export async function ensureAdmin(): Promise<string | null> {
  const n = (db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n;
  if (n > 0) return null;
  return (await createUser('admin', 'admin', true)).password;
}

export function printAdmin(password: string) {
  log.banner('TRINITY  -  INITIAL ADMIN ACCOUNT', [
    `${c.dim('username')}   ${c.white('admin')}`,
    `${c.dim('password')}   ${c.bold(c.white(password))}`,
    '',
    c.dim('Temporary. At first sign-in you set a new password'),
    c.dim('and enrol two-factor (authenticator app or passkey).'),
    '',
    c.faint('Find it again:  docker logs trinity 2>&1 | grep -A6 "INITIAL ADMIN"'),
  ]);
}

export async function newRecoveryCodes(userId: number) {
  const codes = Array.from({ length: 10 }, () => token(6).replace(/[-_]/g, 'x').slice(0, 8).toLowerCase());
  const pretty = codes.map((c) => `${c.slice(0, 4)}-${c.slice(4)}`);
  db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
  const ins = db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)');
  for (const c of codes) ins.run(userId, sha256(c));
  return pretty;
}

export function useRecoveryCode(userId: number, code: string) {
  const clean = code.toLowerCase().replace(/[^a-z0-9]/g, '');
  const row = db.prepare('SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').get(userId, sha256(clean)) as { id: number } | undefined;
  if (!row) return false;
  db.prepare('UPDATE recovery_codes SET used_at = ? WHERE id = ?').run(Date.now(), row.id);
  return true;
}

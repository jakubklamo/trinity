// A running copy of the app without a network: signs users in and sends requests as them.
import './env.ts';
import type { FastifyInstance } from 'fastify';
import { build } from '../src/app.ts';
import { db } from '../src/db.ts';
import { sha256, token } from '../src/util.ts';
import { createUser, type Role } from '../src/auth/users.ts';

export const app: FastifyInstance = await build();

/** An account past its setup (password changed, two-factor on) with a live session. */
export async function user(name: string, role: Role) {
  const { id, password } = await createUser(name, role);
  db.prepare("UPDATE users SET must_change_password = 0, totp_secret = 'JBSWY3DPEHPK3PXP' WHERE id = ?").run(id);
  const raw = token();
  const now = Date.now();
  db.prepare('INSERT INTO sessions (id, user_id, mfa_ok, created_at, last_seen_at, expires_at) VALUES (?,?,1,?,?,?)').run(sha256(raw), id, now, now, now + 3_600_000);
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object | string, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, payload, headers: { 'x-trinity': '1', cookie: `trinity_session=${raw}`, ...headers } });
    return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.body, headers: r.headers };
  };
  return { id, name, password, raw, call, elevate: () => call('POST', '/api/auth/elevate', { password }) };
}

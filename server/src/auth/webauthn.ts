import type { FastifyRequest } from 'fastify';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
  type RegistrationResponseJSON, type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import { db } from '../db.ts';
import { config } from '../config.ts';
import { fail, token } from '../util.ts';
import type { UserRow } from './users.ts';

interface PasskeyRow { id: string; user_id: number; public_key: Uint8Array; counter: number; transports: string | null; name: string; created_at: number; last_used_at: number | null }

// Short lived challenges, keyed by a flow id the browser hands back.
const flows = new Map<string, { challenge: string; userId?: number; rpID: string; origin: string; exp: number }>();
const putFlow = (f: { challenge: string; userId?: number; rpID: string; origin: string }) => {
  const id = token(16);
  flows.set(id, { ...f, exp: Date.now() + 5 * 60_000 });
  for (const [k, v] of flows) if (v.exp < Date.now()) flows.delete(k);
  return id;
};
const takeFlow = (id: string) => {
  const f = flows.get(id);
  flows.delete(id);
  if (!f || f.exp < Date.now()) fail(400, 'Passkey request expired, try again');
  return f!;
};

/** The relying party follows the address the browser used unless TRINITY_RP_ID pins it. */
function rp(req: FastifyRequest) {
  const origin = String(req.headers.origin ?? '');
  let host: string;
  try { host = new URL(origin).hostname; } catch { return fail(400, 'Missing Origin header'); }
  const reqHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!config.rpId && host !== reqHost) fail(400, 'Origin does not match host');
  return { rpID: config.rpId ?? host, origin };
}

export const listPasskeys = (userId: number) =>
  (db.prepare('SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at').all(userId) as Pick<PasskeyRow, 'id' | 'name' | 'created_at' | 'last_used_at'>[])
    .map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at }));

export async function registrationOptions(req: FastifyRequest, user: UserRow) {
  const { rpID, origin } = rp(req);
  const existing = db.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').all(user.id) as { id: string; transports: string | null }[];
  const options = await generateRegistrationOptions({
    rpName: 'Trinity', rpID, userName: user.username,
    userID: new TextEncoder().encode(`trinity-user-${user.id}`),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });
  return { flowId: putFlow({ challenge: options.challenge, userId: user.id, rpID, origin }), options };
}

export async function registrationVerify(userId: number, flowId: string, response: RegistrationResponseJSON, name: string) {
  const f = takeFlow(flowId);
  if (f.userId !== userId) fail(400, 'Passkey request does not belong to you');
  const v = await verifyRegistrationResponse({ response, expectedChallenge: f.challenge, expectedOrigin: f.origin, expectedRPID: f.rpID, requireUserVerification: false });
  if (!v.verified) fail(400, 'Passkey could not be verified');
  const c = v.registrationInfo!.credential;
  db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(c.id, userId, Buffer.from(c.publicKey), c.counter, JSON.stringify(c.transports ?? []), name, Date.now());
}

/** userId given: second factor for that user. Omitted: usernameless passkey sign-in. */
export async function authenticationOptions(req: FastifyRequest, userId?: number) {
  const { rpID, origin } = rp(req);
  const allow = userId
    ? (db.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').all(userId) as { id: string; transports: string | null }[])
        .map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined }))
    : undefined;
  const options = await generateAuthenticationOptions({ rpID, allowCredentials: allow, userVerification: 'preferred' });
  return { flowId: putFlow({ challenge: options.challenge, userId, rpID, origin }), options };
}

export async function authenticationVerify(flowId: string, response: AuthenticationResponseJSON) {
  const f = takeFlow(flowId);
  const pk = db.prepare('SELECT * FROM passkeys WHERE id = ?').get(response.id) as PasskeyRow | undefined;
  if (!pk) return fail(400, 'Unknown passkey');
  if (f.userId && pk.user_id !== f.userId) fail(400, 'Passkey belongs to another account');
  const v = await verifyAuthenticationResponse({
    response, expectedChallenge: f.challenge, expectedOrigin: f.origin, expectedRPID: f.rpID,
    credential: { id: pk.id, publicKey: new Uint8Array(pk.public_key), counter: pk.counter, transports: pk.transports ? JSON.parse(pk.transports) : undefined },
    requireUserVerification: false,
  });
  if (!v.verified) fail(400, 'Passkey could not be verified');
  db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?').run(v.authenticationInfo.newCounter, Date.now(), pk.id);
  return pk.user_id;
}

// Single sign-on with OpenID Connect (Authentik, Authelia, Pocket ID, Keycloak, Zitadel, Google…).
// Authorization code flow with PKCE; the id_token signature is checked against the provider's JWKS.
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from 'node:crypto';

type Jwk = Record<string, unknown> & { kid?: string };
import { db, settings, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail, sha256 } from '../util.ts';
import { http } from '../http.ts';
import { COOKIE, requireAuth, startSession, loadSession, requireFresh } from './sessions.ts';
import { createUser, getUser, getUserByName, hasMfa, isOwner, type Role, type UserRow } from './users.ts';

export interface OidcConf {
  enabled: boolean; issuer: string; clientId: string; clientSecret: string; label: string;
  autoCreate: boolean; defaultRole: Role; dockerAccess: boolean; groupsClaim: string; adminGroup: string; operatorGroup: string;
}
const MASK = '••••••••';
const conf = () => settings.get<OidcConf | null>('oidc', null);
const b64u = (b: Buffer) => b.toString('base64url');

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; end_session_endpoint?: string }
let disc: { issuer: string; at: number; d: Discovery } | null = null;
async function discover(issuer: string): Promise<Discovery> {
  if (disc && disc.issuer === issuer && disc.at > Date.now() - 3_600_000) return disc.d;
  const r = await http(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { timeout: 8000 }).catch((e: Error) => fail(502, `Identity provider not reachable: ${e.message}`));
  if (r.status !== 200) fail(502, `No OpenID configuration at that issuer (HTTP ${r.status})`);
  const d = r.json<Discovery>();
  if (!d.authorization_endpoint || !d.token_endpoint || !d.jwks_uri) fail(502, 'The OpenID configuration is incomplete');
  disc = { issuer, at: Date.now(), d };
  return d;
}

let jwks: { uri: string; at: number; keys: Jwk[] } | null = null;
async function keys(uri: string, force = false) {
  if (!force && jwks?.uri === uri && jwks.at > Date.now() - 3_600_000) return jwks.keys;
  const r = await http(uri, { timeout: 8000 });
  if (r.status !== 200) fail(502, 'Could not load the provider signing keys');
  jwks = { uri, at: Date.now(), keys: r.json<{ keys: Jwk[] }>().keys };
  return jwks.keys;
}

/** Checks signature, issuer, audience, expiry and nonce of an id_token; returns its claims. */
async function verifyIdToken(token: string, d: Discovery, c: OidcConf, nonce: string) {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) fail(400, 'Malformed id_token');
  const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as { alg: string; kid?: string };
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as Record<string, unknown>;
  const algs: Record<string, { hash: string; ec?: boolean; pss?: boolean }> = {
    RS256: { hash: 'sha256' }, RS384: { hash: 'sha384' }, RS512: { hash: 'sha512' },
    PS256: { hash: 'sha256', pss: true }, ES256: { hash: 'sha256', ec: true }, ES384: { hash: 'sha384', ec: true },
  };
  const alg = algs[header.alg] ?? fail(400, `Unsupported id_token algorithm ${header.alg} (use RS256 or ES256)`);
  let list = await keys(d.jwks_uri);
  let jwk = list.find((k) => !header.kid || k.kid === header.kid);
  if (!jwk) { list = await keys(d.jwks_uri, true); jwk = list.find((k) => !header.kid || k.kid === header.kid); }
  if (!jwk) fail(400, 'The id_token was signed with an unknown key');
  const key = createPublicKey({ key: jwk, format: 'jwk' } as never);
  const ok = cryptoVerify(alg.hash, Buffer.from(`${h}.${p}`), { key, ...(alg.ec ? { dsaEncoding: 'ieee-p1363' as const } : {}), ...(alg.pss ? { padding: 6, saltLength: 32 } : {}) }, Buffer.from(s, 'base64url'));
  if (!ok) fail(400, 'The id_token signature is not valid');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== d.issuer) fail(400, 'The id_token comes from another issuer');
  if (!aud.includes(c.clientId)) fail(400, 'The id_token is meant for another client');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now() - 60_000) fail(400, 'The id_token has expired');
  if (claims.nonce !== nonce) fail(400, 'The id_token nonce does not match');
  return claims;
}

const STATE_COOKIE = `${COOKIE}_sso`;
const flows = new Map<string, { verifier: string; nonce: string; at: number; link?: number }>();
const redirectUri = (req: FastifyRequest) => {
  const pub = settings.get<string>('public_url', '');
  const base = pub || `${req.protocol}://${req.headers['x-forwarded-host'] ?? req.headers.host}`;
  return `${base.replace(/\/$/, '')}/api/auth/oidc/callback`;
};

function roleFor(claims: Record<string, unknown>, c: OidcConf): Role {
  const raw = claims[c.groupsClaim || 'groups'];
  const groups = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split(/[\s,]+/) : [];
  if (c.adminGroup && groups.includes(c.adminGroup)) return 'admin';
  if (c.operatorGroup && groups.includes(c.operatorGroup)) return 'operator';
  return c.defaultRole;
}

/** The account for this identity: linked, or (if allowed) a new one. Existing local accounts are only linked from Account settings. */
async function accountFor(claims: Record<string, unknown>, c: OidcConf): Promise<UserRow> {
  const sub = `${c.issuer}|${String(claims.sub)}`;
  const linked = db.prepare('SELECT * FROM users WHERE oidc_sub = ?').get(sub) as UserRow | undefined;
  const role = roleFor(claims, c);
  if (linked) {
    // group mapping keeps roles in sync, but never touches the owner
    if ((c.adminGroup || c.operatorGroup) && linked.role !== role && !isOwner(linked)) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, linked.id);
    return getUser(linked.id)!;
  }
  if (!c.autoCreate) fail(403, 'No Trinity account is linked to this login. Sign in with your password and connect single sign-on in Account settings, or ask an admin.');
  let name = String(claims.preferred_username ?? claims.email ?? claims.name ?? `sso-${String(claims.sub).slice(0, 8)}`).replace(/@.*$/, '').replace(/[^a-zA-Z0-9_.@-]/g, '').slice(0, 28) || 'sso-user';
  if (name.length < 3) name = `${name}-sso`;
  while (getUserByName(name)) name = `${name.slice(0, 24)}-${randomBytes(2).toString('hex')}`;
  const { id } = await createUser(name, role, false);
  db.prepare('UPDATE users SET oidc_sub = ?, must_change_password = 0, docker_access = ? WHERE id = ?').run(sub, role === 'viewer' && !c.dockerAccess ? 0 : 1, id);
  return getUser(id)!;
}

export default async function oidcRoutes(app: FastifyInstance) {
  const admin = { preHandler: requireAuth({ role: 'admin' }) };

  app.get('/api/auth/oidc', async () => { const c = conf(); return { enabled: !!c?.enabled, label: c?.label || 'Single sign-on' }; });

  app.get('/api/auth/oidc/settings', admin, async () => { const c = conf(); return c ? { ...c, clientSecret: c.clientSecret ? MASK : '' } : null; });
  app.put('/api/auth/oidc/settings', admin, async (req) => {
    const b = parse(z.object({
      enabled: z.boolean(), issuer: z.string().regex(/^https?:\/\/\S+$/, 'Issuer URL, e.g. https://auth.example.com/application/o/trinity/'), clientId: z.string().min(1).max(300),
      clientSecret: z.string().max(500), label: z.string().max(40).default('Single sign-on'), autoCreate: z.boolean().default(false),
      defaultRole: z.enum(['viewer', 'operator', 'admin']).default('viewer'), dockerAccess: z.boolean().default(false),
      groupsClaim: z.string().max(60).default('groups'), adminGroup: z.string().max(100).default(''), operatorGroup: z.string().max(100).default(''),
    }), req.body);
    const issuer = b.issuer.replace(/\/$/, '');
    const d = await discover(issuer);
    const next: OidcConf = { ...b, issuer: d.issuer.replace(/\/$/, '') === issuer ? d.issuer : issuer, clientSecret: b.clientSecret === MASK ? conf()?.clientSecret ?? '' : b.clientSecret };
    settings.set('oidc', next);
    audit({ userId: req.user!.id, username: req.user!.username, ip: req.ip, action: 'settings.oidc', detail: { enabled: b.enabled, issuer } });
    return { ok: true, redirectUri: redirectUri(req) };
  });
  app.get('/api/auth/oidc/redirect-uri', admin, async (req) => ({ redirectUri: redirectUri(req) }));

  /** Starts a sign-in, or (signed in, ?link=1) connects the current account. */
  app.get('/api/auth/oidc/start', async (req, reply: FastifyReply) => {
    const c = conf();
    if (!c?.enabled) return fail(404, 'Single sign-on is off');
    const q = req.query as { link?: string; home?: string };
    const isLink = q.link === '1';
    // the provider sends the browser back to the public address, so start there: the cookie below has to be there too
    const home = new URL(redirectUri(req));
    // (once: a proxy that rewrites Host would never match)
    if (q.home !== '1' && home.host !== String(req.headers['x-forwarded-host'] ?? req.headers.host)) return reply.redirect(`${home.origin}/api/auth/oidc/start?home=1${isLink ? '&link=1' : ''}`);
    const d = await discover(c.issuer);
    let link: number | undefined;
    if (isLink) {
      loadSession(req);
      if (!req.user || !req.session?.mfa_ok) return reply.redirect(`/?sso_error=${encodeURIComponent(`Sign in at ${home.origin} first, then connect single sign-on there`)}`);
      requireFresh(req);
      link = req.user.id;
    }
    const state = b64u(randomBytes(18)), verifier = b64u(randomBytes(32)), nonce = b64u(randomBytes(18));
    for (const [k, f] of flows) if (f.at < Date.now() - 600_000) flows.delete(k);
    flows.set(state, { verifier, nonce, at: Date.now(), link });
    // ties the answer to this browser, so nobody can be signed in to somebody else's account with a prepared link; lax: it comes back from another site
    reply.setCookie(STATE_COOKIE, sha256(state), { path: '/api/auth/oidc', httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https', maxAge: 600 });
    const u = new URL(d.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: c.clientId, redirect_uri: redirectUri(req), scope: 'openid profile email groups', state, nonce,
      code_challenge: b64u(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    }).toString();
    return reply.redirect(u.toString());
  });

  app.get('/api/auth/oidc/callback', async (req, reply: FastifyReply) => {
    const q = req.query as { code?: string; state?: string; error?: string; error_description?: string };
    const back = (err: string) => reply.redirect(`/?sso_error=${encodeURIComponent(err)}`);
    const flow = q.state && req.cookies[STATE_COOKIE] === sha256(q.state) ? flows.get(q.state) : undefined;
    if (flow) flows.delete(q.state!);
    reply.clearCookie(STATE_COOKIE, { path: '/api/auth/oidc' });
    if (q.error) return back(q.error_description || q.error);
    if (!flow || !q.code || flow.at < Date.now() - 600_000) return back('The sign-in took too long or was started elsewhere. Try again.');
    const c = conf();
    if (!c?.enabled) return back('Single sign-on is off');
    try {
      const d = await discover(c.issuer);
      const tr = await http(d.token_endpoint, {
        method: 'POST', timeout: 10_000,
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64')}` },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: q.code, redirect_uri: redirectUri(req), code_verifier: flow.verifier, client_id: c.clientId, client_secret: c.clientSecret }).toString(),
      });
      if (tr.status !== 200) return back(`The identity provider refused the login (${tr.status})`);
      const idToken = tr.json<{ id_token?: string }>().id_token;
      if (!idToken) return back('The identity provider sent no id_token');
      const claims = await verifyIdToken(idToken, d, c, flow.nonce);
      const sub = `${c.issuer}|${String(claims.sub)}`;
      if (flow.link) {
        const other = db.prepare('SELECT id FROM users WHERE oidc_sub = ?').get(sub) as { id: number } | undefined;
        if (other && other.id !== flow.link) return reply.redirect(`/settings/account?sso_error=${encodeURIComponent('That login is already connected to another account')}`);
        db.prepare('UPDATE users SET oidc_sub = ? WHERE id = ?').run(sub, flow.link);
        audit({ userId: flow.link, action: 'auth.sso_link', ip: req.ip });
        return reply.redirect('/settings/account?sso=linked');
      }
      const u = await accountFor(claims, c);
      if (u.disabled) return back('This account is disabled');
      // the provider handled the password; Trinity's own second factor still applies where it is set up
      const needsSecond = hasMfa(u);
      startSession(req, reply, u.id, !needsSecond);
      if (!needsSecond) db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), u.id);
      audit({ userId: u.id, username: u.username, action: 'auth.login', detail: { method: 'sso' }, ip: req.ip });
      return reply.redirect(needsSecond ? '/?sso=mfa' : '/');
    } catch (e) { return back((e as Error).message); }
  });

  app.delete('/api/auth/oidc/link', { preHandler: requireAuth() }, async (req) => {
    db.prepare('UPDATE users SET oidc_sub = NULL WHERE id = ?').run(req.user!.id);
    audit({ userId: req.user!.id, username: req.user!.username, action: 'auth.sso_unlink', ip: req.ip });
    return { ok: true };
  });
}

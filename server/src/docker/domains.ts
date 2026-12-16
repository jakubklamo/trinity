// Domains: which public names lead to which containers, through Nginx Proxy Manager, Traefik or Caddy labels,
// and when their certificates run out. New NPM proxy hosts can be added from here.
import type { FastifyInstance } from 'fastify';
import { connect as tlsConnect, type PeerCertificate } from 'node:tls';
import type Dockerode from 'dockerode';
import { settings, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { http } from '../http.ts';
import { requireAuth } from '../auth/sessions.ts';
import { notify } from '../notify/notify.ts';
import { docker } from './client.ts';
import { totpNow } from '../auth/totp.ts';
import { addEverywhere, recordSchema } from './dns.ts';

interface NpmConf { url: string; email: string; password: string; totpSecret?: string }
interface NpmHost {
  id: number; domain_names: string[]; forward_scheme: string; forward_host: string; forward_port: number; certificate_id: number;
  ssl_forced: boolean | number; enabled: boolean | number; allow_websocket_upgrade?: boolean | number; certificate?: { id: number; nice_name: string; provider: string; expires_on: string } | null;
}
interface NpmCert { id: number; nice_name: string; domain_names: string[]; provider: string; expires_on: string }
export interface Domain {
  key: string; domains: string[]; source: 'npm' | 'traefik' | 'caddy'; npmId?: number; enabled: boolean;
  npm?: { scheme: string; host: string; port: number; certificateId: number; websockets: boolean };
  target: string; container?: { id: string; name: string; stack?: string; state: string };
  ssl: { on: boolean; forced?: boolean; issuer?: string; expires?: number; error?: string };
}

/** NPM stores times as "2025-03-01 12:00:00" in UTC. */
const npmDate = (s: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
const getConf = () => settings.get<NpmConf | null>('npm', null);
interface NpmToken { url: string; token: string; expires: number }
const NEEDS_CODE = 'Nginx Proxy Manager asks for a 2FA code again. Reconnect it in Domains (or save its 2FA secret there).';
const saveToken = (url: string, r: { token: string; expires: string }) => {
  const t = { url, token: r.token, expires: Date.parse(r.expires) || Date.now() + 86_400_000 };
  settings.set('npm_token', t);
  return t;
};

/**
 * Signs in to NPM. Its tokens live one day; with 2FA the first sign-in needs a code, after that the token is
 * renewed before it runs out (every few hours in the background), or a saved TOTP secret makes the code.
 */
async function login(conf: NpmConf, code?: string): Promise<NpmToken | { needs2fa: true }> {
  const base = conf.url.replace(/\/$/, '');
  const r = await http(`${base}/api/tokens`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identity: conf.email, secret: conf.password }), timeout: 8000 })
    .catch((e: Error) => fail(502, `Nginx Proxy Manager not reachable: ${e.message}`));
  if (r.status !== 200) fail(502, r.status === 401 || r.status === 400 ? 'Nginx Proxy Manager refused the email or password' : `Nginx Proxy Manager answered ${r.status}`);
  const j = r.json<{ token?: string; expires?: string; requires_2fa?: boolean; challenge_token?: string }>();
  if (!j.requires_2fa) return saveToken(base, j as { token: string; expires: string });
  const c = code?.trim() || (conf.totpSecret ? totpNow(conf.totpSecret) : '');
  if (!c) return { needs2fa: true };
  const v = await http(`${base}/api/tokens/2fa`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ challenge_token: j.challenge_token, code: c }), timeout: 8000 });
  if (v.status !== 200) {
    let m = `HTTP ${v.status}`;
    try { m = v.json<{ error?: { message?: string } }>().error?.message ?? m; } catch { /* text */ }
    fail(400, `Nginx Proxy Manager 2FA: ${m}`);
  }
  return saveToken(base, v.json<{ token: string; expires: string }>());
}

async function token(conf: NpmConf) {
  const base = conf.url.replace(/\/$/, '');
  const cur = settings.get<NpmToken | null>('npm_token', null);
  if (cur?.url === base && cur.expires > Date.now() + 60_000) {
    if (cur.expires > Date.now() + 12 * 3_600_000) return cur.token;
    // renew while it is still valid; this is what keeps a 2FA login alive
    const r = await http(`${base}/api/tokens`, { headers: { authorization: `Bearer ${cur.token}` }, timeout: 8000 }).catch(() => null);
    if (r?.status === 200) return saveToken(base, r.json<{ token: string; expires: string }>()).token;
  }
  const t = await login(conf);
  if ('needs2fa' in t) fail(409, NEEDS_CODE, 'NPM_2FA');
  return (t as NpmToken).token;
}

async function npm<T>(path: string, o: { method?: string; body?: unknown } = {}, conf = getConf()): Promise<T> {
  if (!conf) fail(400, 'Nginx Proxy Manager is not connected');
  const base = conf!.url.replace(/\/$/, '');
  const tok = await token(conf!);
  const r = await http(`${base}/api${path}`, {
    method: o.method ?? 'GET', timeout: o.method === 'POST' || o.method === 'PUT' ? 120_000 : 10_000,
    headers: { authorization: `Bearer ${tok}`, ...(o.body ? { 'content-type': 'application/json' } : {}) },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  if (r.status >= 400) {
    let m = r.text.slice(0, 300);
    try { m = r.json<{ error?: { message?: string } }>().error?.message ?? m; } catch { /* text */ }
    fail(502, `Nginx Proxy Manager: ${m}`);
  }
  return r.json<T>();
}

/** Certificate expiry seen from outside, cached for 6 hours. */
const certCache = new Map<string, { at: number; v: Domain['ssl'] }>();
function probeCert(host: string): Promise<Domain['ssl']> {
  const c = certCache.get(host);
  if (c && c.at > Date.now() - 6 * 3_600_000) return Promise.resolve(c.v);
  return new Promise((resolve) => {
    const done = (v: Domain['ssl']) => { certCache.set(host, { at: Date.now(), v }); resolve(v); };
    const s = tlsConnect({ host, port: 443, servername: host, rejectUnauthorized: false, timeout: 5000 }, () => {
      const cert = s.getPeerCertificate() as PeerCertificate;
      s.end();
      if (!cert?.valid_to) return done({ on: false, error: 'No certificate' });
      done({ on: true, expires: Date.parse(cert.valid_to), issuer: [cert.issuer?.O ?? cert.issuer?.CN ?? ''].flat()[0] || undefined });
    });
    s.on('error', (e) => done({ on: false, error: e.message }));
    s.on('timeout', () => { s.destroy(); done({ on: false, error: 'Timed out' }); });
  });
}

type Ct = Dockerode.ContainerInfo;
const nameOf = (c: Ct) => (c.Names?.[0] ?? c.Id).replace(/^\//, '');
const short = (c: Ct) => ({ id: c.Id, name: nameOf(c), stack: c.Labels?.['com.docker.compose.project'], state: c.State });
const isNpm = (c: Ct) => /nginx-proxy-manager/.test(c.Image);

/** Which container an NPM forward host/port points at: by name, alias, IP or published port. */
function matchTarget(cts: Ct[], host: string, port: number) {
  const h = host.toLowerCase();
  return cts.find((c) => !isNpm(c) && (
    nameOf(c).toLowerCase() === h || c.Labels?.['com.docker.compose.service']?.toLowerCase() === h
    || Object.values(c.NetworkSettings?.Networks ?? {}).some((n) => n.IPAddress === host || (n.Aliases ?? []).includes(host))
  )) ?? cts.find((c) => !isNpm(c) && (c.Ports ?? []).some((p) => p.PublicPort === port));
}

async function list(): Promise<{ domains: Domain[]; npm: { connected: boolean; error?: string; url?: string } }> {
  const cts = await docker.listContainers({ all: true }).catch(() => [] as Ct[]);
  const out: Domain[] = [];
  const conf = getConf();
  let npmState: { connected: boolean; error?: string; url?: string } = { connected: false };
  if (conf) {
    try {
      const hosts = await npm<NpmHost[]>('/nginx/proxy-hosts?expand=certificate', {}, conf);
      npmState = { connected: true, url: conf.url };
      for (const h of hosts) {
        const ct = matchTarget(cts, h.forward_host, h.forward_port);
        out.push({
          key: `npm-${h.id}`, domains: h.domain_names, source: 'npm', npmId: h.id, enabled: !!h.enabled,
          npm: { scheme: h.forward_scheme, host: h.forward_host, port: h.forward_port, certificateId: h.certificate_id, websockets: !!h.allow_websocket_upgrade },
          target: `${h.forward_scheme}://${h.forward_host}:${h.forward_port}`, container: ct ? short(ct) : undefined,
          ssl: h.certificate ? { on: true, forced: !!h.ssl_forced, issuer: h.certificate.provider === 'letsencrypt' ? "Let's Encrypt" : h.certificate.nice_name, expires: npmDate(h.certificate.expires_on) } : { on: false },
        });
      }
    } catch (e) { npmState = { connected: false, error: (e as Error).message, url: conf.url }; }
  }
  // Traefik and Caddy (caddy-docker-proxy) read their routes from container labels
  for (const c of cts) {
    const L = c.Labels ?? {};
    for (const [k, v] of Object.entries(L)) {
      const m = /^traefik\.http\.routers\.([^.]+)\.rule$/.exec(k);
      if (m) {
        const domains = [...v.matchAll(/Host\(([^)]*)\)/g)].flatMap((x) => x[1].split(',').map((d) => d.trim().replace(/[`'"]/g, ''))).filter(Boolean);
        if (domains.length) out.push({ key: `traefik-${c.Id}-${m[1]}`, domains, source: 'traefik', enabled: c.State === 'running', target: `router ${m[1]}`, container: short(c), ssl: { on: !!L[`traefik.http.routers.${m[1]}.tls`] || !!L[`traefik.http.routers.${m[1]}.tls.certresolver`] } });
      }
      if (/^caddy(_\d+)?$/.test(k) && v) {
        const domains = v.split(/[\s,]+/).map((d) => d.replace(/^https?:\/\//, '')).filter((d) => d.includes('.'));
        if (domains.length) out.push({ key: `caddy-${c.Id}-${k}`, domains, source: 'caddy', enabled: c.State === 'running', target: L[`${k}.reverse_proxy`] ?? 'caddy', container: short(c), ssl: { on: true } });
      }
    }
  }
  // certificates of label-based routes are read from the live site
  await Promise.all(out.filter((d) => d.source !== 'npm' && d.ssl.on).map(async (d) => { d.ssl = { ...d.ssl, ...(await probeCert(d.domains[0])) }; }));
  return { domains: out, npm: npmState };
}

/** Running containers with ports, and how NPM can reach each one. */
async function targets() {
  const cts = await docker.listContainers();
  const proxy = cts.find(isNpm);
  const proxyNets = new Map(Object.entries(proxy?.NetworkSettings?.Networks ?? {}).map(([name, n]) => [n.NetworkID, name]));
  let gateway: string | null = null;
  const firstNet = Object.values(proxy?.NetworkSettings?.Networks ?? {})[0];
  if (firstNet?.NetworkID) gateway = ((await docker.getNetwork(firstNet.NetworkID).inspect().catch(() => null)) as { IPAM?: { Config?: { Gateway?: string }[] } } | null)?.IPAM?.Config?.[0]?.Gateway ?? null;
  return {
    npmContainer: proxy ? nameOf(proxy) : null, gateway,
    containers: cts.filter((c) => !isNpm(c) && (c.Ports?.length || c.NetworkSettings?.Networks)).map((c) => {
      const shared = Object.values(c.NetworkSettings?.Networks ?? {}).map((n) => proxyNets.get(n.NetworkID)).find(Boolean) ?? null;
      const seen = new Set<string>();
      const ports = (c.Ports ?? []).filter((p) => p.Type === 'tcp').filter((p) => { const k = `${p.PrivatePort}/${p.PublicPort}`; if (seen.has(k)) return false; seen.add(k); return true; })
        .map((p) => ({ private: p.PrivatePort, public: p.PublicPort ?? null }));
      return { ...short(c), ports, sharedNetwork: shared };
    }).filter((c) => c.ports.length || c.sharedNetwork).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

let warned = new Map<string, number>();
async function checkExpiry() {
  const { domains } = await list().catch(() => ({ domains: [] as Domain[] }));
  for (const d of domains) {
    if (!d.ssl.expires || !d.enabled) continue;
    const days = Math.floor((d.ssl.expires - Date.now()) / 86_400_000);
    if (days > 10) continue;
    const k = d.domains[0];
    if ((warned.get(k) ?? 0) > Date.now() - 23 * 3_600_000) continue;
    warned.set(k, Date.now());
    notify('system', { title: days < 0 ? `Certificate for ${k} expired` : `Certificate for ${k} expires in ${days} day${days === 1 ? '' : 's'}`, body: d.source === 'npm' ? 'Nginx Proxy Manager did not renew it. Check its logs and that port 80 reaches it.' : undefined, level: days < 3 ? 'error' : 'warning', link: '/domains' });
  }
  if (warned.size > 500) warned = new Map();
}

export default async function domainRoutes(app: FastifyInstance) {
  const viewer = { preHandler: requireAuth({ docker: true }) };
  const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
  const admin = { preHandler: requireAuth({ role: 'admin' }) };
  const who = (req: { user?: { id: number; username: string } | null; ip: string }) => ({ userId: req.user!.id, username: req.user!.username, ip: req.ip });

  app.get('/api/domains', viewer, async () => list());
  app.get('/api/domains/targets', operator, async () => targets());
  app.get('/api/domains/certificates', operator, async () => (await npm<NpmCert[]>('/nginx/certificates')).map((c) => ({ id: c.id, name: c.nice_name, domains: c.domain_names, provider: c.provider, expires: npmDate(c.expires_on) })));

  app.get('/api/domains/npm', admin, async () => { const c = getConf(); return c ? { url: c.url, email: c.email, hasTotpSecret: !!c.totpSecret } : null; });
  const conf = z.object({
    url: z.string().regex(/^https?:\/\/[^/]+\/?$/, 'The admin address, e.g. http://192.168.1.10:81'), email: z.string().min(3).max(200), password: z.string().max(200),
    code: z.string().regex(/^(\d{6}|[0-9a-fA-F]{8})$/, '6 digit code or 8 character backup code').optional(),
    totpSecret: z.string().regex(/^([A-Za-z2-7=\s]{16,128})?$/, 'The 2FA secret is the base32 text behind the QR code').optional(),
  });
  app.put('/api/domains/npm', admin, async (req) => {
    const b = parse(conf, req.body);
    const old = getConf();
    const next: NpmConf = { url: b.url, email: b.email, password: b.password || old?.password || '', totpSecret: b.totpSecret?.replace(/\s+/g, '').toUpperCase() || (b.totpSecret === undefined ? old?.totpSecret : undefined) };
    const t = await login(next, b.code);
    if ('needs2fa' in t) return { needs2fa: true };
    settings.set('npm', next);
    await npm('/nginx/proxy-hosts', {}, next);
    audit({ ...who(req), action: 'domains.npm.connect', target: b.url });
    return { ok: true };
  });
  app.delete('/api/domains/npm', admin, async (req) => { settings.set('npm', null); settings.set('npm_token', null); audit({ ...who(req), action: 'domains.npm.disconnect' }); return { ok: true }; });

  const hostBody = z.object({
    domains: z.array(z.string().regex(/^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/i, 'Not a domain name')).min(1).max(10),
    scheme: z.enum(['http', 'https']).default('http'), host: z.string().min(1).max(200), port: z.number().int().min(1).max(65535),
    certificate: z.union([z.literal('new'), z.literal('none'), z.number()]), email: z.string().email().optional(),
    force: z.boolean().default(true), websockets: z.boolean().default(true),
    localDns: recordSchema.shape.answer.optional(),
  });
  /** The proxy-host fields NPM takes, for adding and for editing. */
  const npmFields = (b: z.infer<typeof hostBody>) => {
    if (b.certificate === 'new' && !b.email) fail(400, "Let's Encrypt needs an email address");
    const ssl = b.certificate !== 'none';
    return {
      domain_names: b.domains.map((d) => d.toLowerCase()), forward_scheme: b.scheme, forward_host: b.host, forward_port: b.port,
      certificate_id: b.certificate === 'none' ? 0 : b.certificate, ssl_forced: ssl && b.force, http2_support: ssl, allow_websocket_upgrade: b.websockets,
      meta: b.certificate === 'new' ? { letsencrypt_agree: true, letsencrypt_email: b.email, dns_challenge: false } : {},
    };
  };
  app.post('/api/domains', operator, async (req) => {
    const b = parse(hostBody, req.body);
    const r = await npm<{ id: number }>('/nginx/proxy-hosts', { method: 'POST', body: {
      ...npmFields(b), access_list_id: 0, hsts_enabled: false, hsts_subdomains: false, block_exploits: true, caching_enabled: false, advanced_config: '', locations: [],
    } });
    audit({ ...who(req), action: 'domains.add', target: b.domains.join(', '), detail: { host: b.host, port: b.port, localDns: b.localDns } });
    // the proxy host exists now; a DNS problem is reported, not thrown
    const dns = b.localDns ? await addEverywhere(b.domains.map((d) => ({ domain: d.toLowerCase(), answer: b.localDns! }))) : [];
    if (b.localDns) settings.set('dns_default_answer', b.localDns);
    return { id: r.id, dns };
  });

  // editing keeps what Trinity does not show (access lists, advanced config, locations) as it is in NPM
  app.put('/api/domains/npm/:id', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = parse(hostBody, req.body);
    await npm(`/nginx/proxy-hosts/${id}`, { method: 'PUT', body: npmFields(b) });
    audit({ ...who(req), action: 'domains.edit', target: b.domains.join(', '), detail: { host: b.host, port: b.port, certificate: b.certificate } });
    return { ok: true };
  });
  app.post('/api/domains/npm/:id/enabled', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    await npm(`/nginx/proxy-hosts/${id}/${enabled ? 'enable' : 'disable'}`, { method: 'POST' });
    audit({ ...who(req), action: enabled ? 'domains.enable' : 'domains.disable', target: String(id) });
    return { ok: true };
  });

  app.delete('/api/domains/npm/:id', admin, async (req) => {
    const id = Number((req.params as { id: string }).id);
    await npm(`/nginx/proxy-hosts/${id}`, { method: 'DELETE' });
    audit({ ...who(req), action: 'domains.remove', target: String(id) });
    return { ok: true };
  });

  setTimeout(() => { checkExpiry().catch(() => {}); setInterval(() => checkExpiry().catch(() => {}), 4 * 3_600_000).unref(); }, 60_000).unref();
}

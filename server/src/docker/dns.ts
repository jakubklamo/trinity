// Local DNS records in AdGuard Home (DNS rewrites) and Pi-hole v6 (local DNS records), so new domains resolve
// to this network inside the LAN without going out to the internet.
import type { FastifyInstance } from 'fastify';
import { settings, audit } from '../db.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { http } from '../http.ts';
import { requireAuth } from '../auth/sessions.ts';
import { totpNow } from '../auth/totp.ts';
import { docker } from './client.ts';

export interface DnsServer { id: string; kind: 'adguard' | 'pihole'; name: string; url: string; username?: string; password: string; totpSecret?: string }
export interface DnsRecord { domain: string; answer: string }
const MASK = '••••••••';
const servers = () => settings.get<DnsServer[]>('dns_servers', []);
const base = (s: DnsServer) => s.url.replace(/\/$/, '');
const errText = (r: { status: number; text: string }) => {
  try { const j = JSON.parse(r.text) as { error?: { message?: string } | string; message?: string }; return (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? `HTTP ${r.status}`; } catch { return r.text.slice(0, 200) || `HTTP ${r.status}`; }
};

// ---------- AdGuard Home ----------
function agHeaders(s: DnsServer, json = false): Record<string, string> {
  return { authorization: `Basic ${Buffer.from(`${s.username ?? ''}:${s.password}`).toString('base64')}`, ...(json ? { 'content-type': 'application/json' } : {}) };
}
async function agCall(s: DnsServer, path: string, body?: unknown) {
  const r = await http(`${base(s)}/control${path}`, { method: body ? 'POST' : 'GET', headers: agHeaders(s, !!body), body: body ? JSON.stringify(body) : undefined, timeout: 8000 })
    .catch((e: Error) => fail(502, `${s.name}: not reachable (${e.message})`));
  if (r.status === 401 || r.status === 403) fail(502, `${s.name}: AdGuard Home refused the username or password`);
  if (r.status >= 400) fail(502, `${s.name}: ${errText(r)}`);
  return r;
}

// ---------- Pi-hole v6 ----------
/** One short session per batch of calls, closed afterwards: Pi-hole only allows a few sessions at once. */
async function piSession<T>(s: DnsServer, fn: (call: (method: string, path: string) => Promise<{ status: number; text: string; json: <J>() => J }>) => Promise<T>) {
  const login = await http(`${base(s)}/api/auth`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 8000,
    body: JSON.stringify({ password: s.password, ...(s.totpSecret ? { totp: Number(totpNow(s.totpSecret)) } : {}) }),
  }).catch((e: Error) => fail(502, `${s.name}: not reachable (${e.message})`));
  if (login.status === 404) fail(502, `${s.name}: no Pi-hole v6 API at this address (Pi-hole 5 is not supported)`);
  if (login.status !== 200) fail(502, `${s.name}: ${login.status === 401 ? 'Pi-hole refused the password (with 2FA on, use an app password)' : errText(login)}`);
  const sid = login.json<{ session: { sid: string } }>().session.sid;
  const call = (method: string, path: string) => http(`${base(s)}/api${path}`, { method, headers: { 'x-ftl-sid': sid }, timeout: 15000 });
  try { return await fn(call); } finally { await call('DELETE', '/auth').catch(() => {}); }
}
const piEntry = (r: DnsRecord) => encodeURIComponent(`${r.answer} ${r.domain}`);

// ---------- both ----------
export async function listRecords(s: DnsServer): Promise<DnsRecord[]> {
  if (s.kind === 'adguard') return ((await agCall(s, '/rewrite/list')).json<{ domain: string; answer: string; enabled?: boolean }[]>() ?? []).filter((x) => x.enabled !== false).map((x) => ({ domain: x.domain, answer: x.answer }));
  return piSession(s, async (call) => {
    const r = await call('GET', '/config/dns/hosts');
    if (r.status !== 200) fail(502, `${s.name}: ${errText(r)}`);
    return (r.json<{ config: { dns: { hosts: string[] } } }>().config.dns.hosts ?? []).map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 2)
      .flatMap(([ip, ...names]) => names.map((domain) => ({ domain, answer: ip })));
  });
}

async function addRecord(s: DnsServer, r: DnsRecord) {
  if (s.kind === 'adguard') {
    const have = await listRecords(s);
    if (have.some((x) => x.domain === r.domain && x.answer === r.answer)) return;
    await agCall(s, '/rewrite/add', { domain: r.domain, answer: r.answer, enabled: true });
    return;
  }
  if (r.domain.includes('*')) fail(400, `${s.name}: Pi-hole local DNS records cannot be wildcards; add each name`);
  await piSession(s, async (call) => {
    const res = await call('PUT', `/config/dns/hosts/${piEntry(r)}`);
    if (res.status !== 201 && !(res.status === 400 && /already/i.test(res.text))) fail(502, `${s.name}: ${errText(res)}`);
  });
}

async function removeRecord(s: DnsServer, r: DnsRecord) {
  if (s.kind === 'adguard') { await agCall(s, '/rewrite/delete', { domain: r.domain, answer: r.answer }); return; }
  await piSession(s, async (call) => {
    const res = await call('DELETE', `/config/dns/hosts/${piEntry(r)}`);
    if (res.status !== 204 && res.status !== 404) fail(502, `${s.name}: ${errText(res)}`);
  });
}

/** Adds the records on every connected DNS server; returns what failed instead of stopping at the first error. */
export async function addEverywhere(records: DnsRecord[]) {
  const out: { server: string; ok: boolean; error?: string }[] = [];
  for (const s of servers()) {
    try { for (const r of records) await addRecord(s, r); out.push({ server: s.name, ok: true }); } catch (e) { out.push({ server: s.name, ok: false, error: (e as Error).message }); }
  }
  return out;
}

const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const domainRe = /^(\*\.)?([a-z0-9-]+\.)+[a-z0-9-]{2,}$/i;
export const recordSchema = z.object({ domain: z.string().regex(domainRe, 'Not a domain name'), answer: z.string().refine((v) => ipv4.test(v) || v.includes(':') || domainRe.test(v), 'An IP address (or a name for a CNAME)') });

export default async function dnsRoutes(app: FastifyInstance) {
  const viewer = { preHandler: requireAuth({ docker: true }) };
  const operator = { preHandler: requireAuth({ role: 'operator', docker: true }) };
  const admin = { preHandler: requireAuth({ role: 'admin' }) };
  const who = (req: { user?: { id: number; username: string } | null; ip: string }) => ({ userId: req.user!.id, username: req.user!.username, ip: req.ip });

  app.get('/api/dns/servers', viewer, async (req) => servers().map((s) => ({ id: s.id, kind: s.kind, name: s.name, ...(req.user!.role === 'admin' ? { url: s.url, username: s.username, password: s.password ? MASK : '', totpSecret: s.totpSecret ? MASK : '' } : {}) })));

  /** AdGuard Home / Pi-hole containers on this server, to prefill the address. */
  app.get('/api/dns/detect', admin, async () => {
    const cts = await docker.listContainers().catch(() => []);
    return cts.filter((c) => /adguard|pihole/i.test(c.Image)).map((c) => {
      const kind = /adguard/i.test(c.Image) ? 'adguard' : 'pihole';
      const web = (c.Ports ?? []).find((p) => p.PublicPort && [80, 443, 3000].includes(p.PrivatePort) && p.PrivatePort !== 53);
      return { kind, name: (c.Names[0] ?? '').replace(/^\//, ''), port: web?.PublicPort ?? null, hostNetwork: c.HostConfig?.NetworkMode === 'host' };
    });
  });

  const body = z.object({
    id: z.string().max(40).optional(), kind: z.enum(['adguard', 'pihole']), name: z.string().min(1).max(60),
    url: z.string().regex(/^https?:\/\/[^/]+\/?$/, 'The web address, e.g. http://192.168.1.2:8053'), username: z.string().max(100).optional(),
    password: z.string().max(300), totpSecret: z.string().max(200).optional(),
  });
  const merge = (b: z.infer<typeof body>): DnsServer => {
    const old = servers().find((s) => s.id === b.id);
    return {
      id: b.id ?? Math.random().toString(36).slice(2, 10), kind: b.kind, name: b.name, url: b.url, username: b.username || undefined,
      password: b.password === MASK ? old?.password ?? '' : b.password,
      totpSecret: b.totpSecret === MASK ? old?.totpSecret : b.totpSecret?.replace(/\s+/g, '').toUpperCase() || undefined,
    };
  };
  app.post('/api/dns/servers/test', admin, async (req) => ({ records: (await listRecords(merge(parse(body, req.body)))).length }));
  app.put('/api/dns/servers', admin, async (req) => {
    const s = merge(parse(body, req.body));
    await listRecords(s);
    settings.set('dns_servers', [...servers().filter((x) => x.id !== s.id), s]);
    audit({ ...who(req), action: 'dns.server.save', target: s.name });
    return { id: s.id };
  });
  app.delete('/api/dns/servers/:id', admin, async (req) => {
    const id = (req.params as { id: string }).id;
    settings.set('dns_servers', servers().filter((x) => x.id !== id));
    audit({ ...who(req), action: 'dns.server.remove', target: id });
    return { ok: true };
  });

  /** Records of every DNS server, merged by name. */
  app.get('/api/dns/records', viewer, async () => {
    const res = await Promise.all(servers().map(async (s) => { try { return { s, records: await listRecords(s) }; } catch (e) { return { s, error: (e as Error).message, records: [] as DnsRecord[] }; } }));
    return {
      servers: res.map((r) => ({ id: r.s.id, name: r.s.name, kind: r.s.kind, ok: !r.error, error: r.error, count: r.records.length })),
      records: res.flatMap((r) => r.records.map((x) => ({ ...x, server: r.s.name }))),
    };
  });
  app.post('/api/dns/records', operator, async (req) => {
    const b = parse(z.object({ records: z.array(recordSchema).min(1).max(20) }), req.body);
    if (!servers().length) fail(400, 'No DNS server connected');
    audit({ ...who(req), action: 'dns.record.add', target: b.records.map((r) => `${r.domain} → ${r.answer}`).join(', ') });
    settings.set('dns_default_answer', b.records[0].answer);
    return addEverywhere(b.records);
  });
  app.post('/api/dns/records/delete', admin, async (req) => {
    const r = parse(recordSchema, req.body);
    const out: { server: string; ok: boolean; error?: string }[] = [];
    for (const s of servers()) { try { await removeRecord(s, r); out.push({ server: s.name, ok: true }); } catch (e) { out.push({ server: s.name, ok: false, error: (e as Error).message }); } }
    audit({ ...who(req), action: 'dns.record.remove', target: `${r.domain} → ${r.answer}` });
    return out;
  });
  /** Changes a record where it exists: removed, then added with the new name or answer. */
  app.post('/api/dns/records/update', admin, async (req) => {
    const b = parse(z.object({ from: recordSchema, to: recordSchema }), req.body);
    const out: { server: string; ok: boolean; error?: string }[] = [];
    for (const s of servers()) {
      try {
        if (!(await listRecords(s)).some((x) => x.domain === b.from.domain && x.answer === b.from.answer)) continue;
        await removeRecord(s, b.from); await addRecord(s, b.to); out.push({ server: s.name, ok: true });
      } catch (e) { out.push({ server: s.name, ok: false, error: (e as Error).message }); }
    }
    audit({ ...who(req), action: 'dns.record.edit', target: `${b.from.domain} → ${b.from.answer}`, detail: b.to });
    return out;
  });
  app.get('/api/dns/default-answer', operator, async () => {
    // last used, else the host part of the NPM address (usually this machine's LAN IP)
    const last = settings.get<string | null>('dns_default_answer', null);
    const npmHost = (() => { try { return new URL(settings.get<{ url: string } | null>('npm', null)?.url ?? '').hostname; } catch { return ''; } })();
    return { answer: last ?? (ipv4.test(npmHost) ? npmHost : '') };
  });
}

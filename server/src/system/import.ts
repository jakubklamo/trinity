// Reads the files of other tools (dashboards such as Homarr or Dashy, monitors such as Uptime Kuma) and turns them into boards, integrations and monitors.
// It only reads: the page then creates what was picked through the normal API.
import type { FastifyInstance } from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import { createWriteStream } from 'node:fs';
import { mkdtemp, open, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { parse as parseYaml } from 'yaml';
import { config } from '../config.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';
import { ADAPTERS } from '../integrations/adapters.ts';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Link { title: string; url: string }
export interface ImportTile { type: 'app' | 'links' | 'clock' | 'integration'; w: number; h: number; title?: string; url?: string; icon?: string; description?: string; ping?: boolean; pingUrl?: string; links?: Link[]; /** index into `integrations` */ use?: number }
export interface Found {
  source: string;
  boards: { name: string; sections: { title: string; tiles: ImportTile[] }[] }[];
  integrations: { type: string; name: string; url: string; config: Record<string, string> }[];
  monitors: { name: string; type: string; target: string; config: Any; interval: number; retries: number; group: string | null; enabled: boolean }[];
  notes: string[];
}
const nothing = (source: string): Found => ({ source, boards: [], integrations: [], monitors: [], notes: [] });

const web = (u: unknown) => { const s = String(u ?? '').trim(); return /^https?:\/\/[^\s]+$/i.test(s) ? s.slice(0, 500) : undefined; };
const text = (v: unknown, n = 80) => (v === null || v === undefined || typeof v === 'object' ? undefined : String(v).slice(0, n) || undefined);

function icon(v: unknown) {
  const s = text(v, 300);
  if (!s || /^(mdi|si)-/.test(s)) return undefined;
  const di = /(?:dashboard-icons|selfhst\/icons)[@/].*\/([\w.-]+)\.(?:png|svg|webp)$/i.exec(s);
  if (di) return `di:${di[1].toLowerCase()}`;
  if (web(s)) return s;
  const name = s.replace(/^(sh|hl)-/, '').replace(/\.(png|svg|webp)$/i, '').toLowerCase();
  return /^[a-z0-9][\w.-]*$/.test(name) && !/^(favicon|generative)\b/.test(name) ? `di:${name}` : undefined; // no icon fonts, emoji and local files
}

const ALIAS: Record<string, string> = { adguardhome: 'adguard', paperlessngx: 'paperless', gitea: 'forgejo', changedetectionio: 'changedetection', proxmoxbackupserver: 'pbs', diskstation: 'synology', hoarder: 'karakeep' };
/** Settings of a widget as an integration here, or why it cannot be one. */
function integration(out: Found, name: string, w: Any): number | undefined {
  const kind = String(w.type ?? '').toLowerCase();
  const type = ALIAS[kind] ?? kind;
  const a = type === 'custom' ? undefined : ADAPTERS[type];
  if (!a) return void (kind && out.notes.push(`${name}: there is no integration for ${kind}`));
  const url = a.url ?? web(w.url);
  const cfg: Record<string, string> = {};
  for (const f of a.fields) {
    const v = w[f.key] ?? ({ apiKey: w.key, token: w.key ?? w.apiKey, tokenId: w.username, secret: w.password, account: w.accountid } as Any)[f.key];
    if (v !== undefined && v !== null && typeof v !== 'object' && !String(v).includes('{{')) cfg[f.key] = String(v).slice(0, 1000);
  }
  if (!url || a.fields.some((f) => f.required && !cfg[f.key])) return void out.notes.push(`${name}: add the ${a.label} integration by hand, its ${url ? 'key or password' : 'address'} is not in the file`);
  return out.integrations.push({ type, name: name.slice(0, 60), url: url.replace(/\/+$/, ''), config: cfg }) - 1;
}

// ---------- Homepage ----------
const entries = (list: unknown): [string, unknown][] => (Array.isArray(list) ? list.flatMap((x) => (x && typeof x === 'object' ? Object.entries(x as object) : [])) : list && typeof list === 'object' ? Object.entries(list as object) : []);

export function fromHomepage(yaml: unknown): Found | null {
  const groups = entries(yaml);
  // a bookmark is a name with a list of one map, a service is a name with a map
  const isBookmarks = groups.some(([, list]) => entries(list).some(([, v]) => Array.isArray(v) && v.some((x) => x && typeof x === 'object' && 'href' in x)));
  const isServices = groups.some(([, list]) => Array.isArray(list) && entries(list).some(([, v]) => v && typeof v === 'object' && !Array.isArray(v) && ['href', 'icon', 'widget', 'widgets', 'description', 'siteMonitor'].some((k) => k in v)));
  if (!isBookmarks && !isServices) return null;
  const out = nothing(isServices ? 'Homepage services' : 'Homepage bookmarks');
  const sections: Found['boards'][number]['sections'] = [];
  if (isBookmarks && !isServices) {
    for (const [group, list] of groups) {
      const links = entries(list).flatMap(([title, v]) => { const url = web((Array.isArray(v) ? Object.assign({}, ...v) as Any : v as Any)?.href); return url ? [{ title: title.slice(0, 80), url }] : []; });
      if (links.length) sections.push({ title: '', tiles: [{ type: 'links', w: 1, h: Math.min(3, Math.max(1, Math.ceil(links.length / 4))), title: group.slice(0, 80), links }] });
    }
    // all groups next to each other in one section
    out.boards.push({ name: 'Homepage', sections: [{ title: 'Bookmarks', tiles: sections.flatMap((s) => s.tiles) }] });
    return out;
  }
  const widgets: ImportTile[] = [];
  const walk = (title: string, list: unknown) => {
    const tiles: ImportTile[] = [];
    const nested: [string, unknown][] = [];
    for (const [name, v] of entries(list)) {
      if (Array.isArray(v)) { nested.push([`${title} / ${name}`, v]); continue; }
      const s = (v ?? {}) as Any;
      const ws = [s.widget, ...(Array.isArray(s.widgets) ? s.widgets : [])].filter((x) => x && typeof x === 'object') as Any[];
      const url = web(s.href) ?? web(s.siteMonitor) ?? web(ws[0]?.url);
      if (url) {
        const check = web(s.siteMonitor) ?? web(s.ping);
        tiles.push({ type: 'app', w: 1, h: 1, title: name.slice(0, 80), url, icon: icon(s.icon), description: text(s.description), ping: true, pingUrl: check !== url ? check : undefined });
      } else out.notes.push(`${name}: has no http address, skipped`);
      for (const w of ws) { const use = integration(out, name, w); if (use !== undefined) widgets.push({ type: 'integration', w: 2, h: 2, title: name.slice(0, 80), use }); }
    }
    if (tiles.length) sections.push({ title: title.slice(0, 80), tiles });
    nested.forEach(([t, l]) => walk(t, l));
  };
  groups.forEach(([g, l]) => walk(g, l));
  if (widgets.length) sections.push({ title: 'Widgets', tiles: widgets });
  out.boards.push({ name: 'Homepage', sections });
  return out;
}

// ---------- Homarr ----------
/** The JSON board files of Homarr before 1.0. */
export function fromHomarrJson(d: Any): Found | null {
  if (!Array.isArray(d?.apps) || !d.configProperties) return null;
  const out = nothing('Homarr');
  const place = (x: Any) => { const l = (x.shape?.lg ?? x.shape?.md ?? x.shape?.sm)?.location ?? {}; return (Number(l.y) || 0) * 100 + (Number(l.x) || 0); };
  const areas = [...(d.categories ?? []).map((c: Any) => ({ id: c.id, title: text(c.name) ?? 'Apps', at: Number(c.position) || 0 })), ...(d.wrappers ?? []).map((w: Any) => ({ id: w.id, title: 'Apps', at: Number(w.position) || 0 }))].sort((a, b) => a.at - b.at);
  const sections = [...areas.map((a) => ({ id: a.id as string, title: a.title as string, tiles: [] as ImportTile[] })), { id: '', title: 'More', tiles: [] as ImportTile[] }];
  const into = (x: Any) => sections.find((s) => s.id === x.area?.properties?.id) ?? sections.at(-1)!;
  const widgets: ImportTile[] = [];
  for (const a of [...d.apps].sort((x: Any, y: Any) => place(x) - place(y)) as Any[]) {
    const url = web(a.behaviour?.externalUrl) ?? web(a.url);
    const name = text(a.name) ?? url ?? 'App';
    if (!url) { out.notes.push(`${name}: has no http address, skipped`); continue; }
    into(a).tiles.push({ type: 'app', w: 1, h: 1, title: name, url, icon: icon(a.appearance?.iconUrl), ping: a.network?.enabledStatusChecker !== false, pingUrl: web(a.url) !== url ? web(a.url) : undefined });
    if (a.integration?.type) {
      const use = integration(out, name, { type: a.integration.type, url: web(a.url), ...Object.fromEntries((a.integration.properties ?? []).filter((p: Any) => p?.value).map((p: Any) => [p.field, p.value])) });
      if (use !== undefined) widgets.push({ type: 'integration', w: 2, h: 2, title: name, use });
    }
  }
  for (const w of [...(d.widgets ?? [])].sort((x: Any, y: Any) => place(x) - place(y)) as Any[]) {
    if (w.type === 'date') into(w).tiles.unshift({ type: 'clock', w: 1, h: 1 });
    else if (w.type === 'bookmark') { const links = links0(w.properties?.items); if (links.length) into(w).tiles.push({ type: 'links', w: 1, h: 2, title: text(w.properties?.name), links }); } else if (w.type) out.notes.push(`Widget ${w.type}: add it again on the board`);
  }
  if (widgets.length) sections.push({ id: 'widgets', title: 'Widgets', tiles: widgets });
  out.boards.push({ name: text(d.configProperties.name, 60) ?? 'Homarr', sections: sections.filter((s) => s.tiles.length).map(({ title, tiles }) => ({ title, tiles })) });
  return out;
}
const links0 = (items: unknown): Link[] => (Array.isArray(items) ? items : []).flatMap((x: Any) => { const url = web(x?.href); return url ? [{ title: text(x.name) ?? url, url }] : []; });

/** Rows with their column names in camelCase, whichever way the tool writes them. */
function rows(db: DatabaseSync, table: string): Any[] {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return [];
  return (db.prepare(`SELECT * FROM "${table}"`).all() as Any[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), v])));
}

/** The database of Homarr 1.0 and later. */
function fromHomarrDb(db: DatabaseSync): Found {
  const out = nothing('Homarr');
  const apps = new Map(rows(db, 'app').map((a) => [a.id, a]));
  const items = rows(db, 'item'), sections = rows(db, 'section'), layouts = rows(db, 'layout');
  const itemAt = rows(db, 'item_layout'), sectionAt = rows(db, 'section_layout');
  for (const b of rows(db, 'board')) {
    // of the layouts for different screens the widest one
    const layout = layouts.filter((l) => l.boardId === b.id).sort((x, y) => y.columnCount - x.columnCount)[0]?.id;
    const where = (i: Any) => itemAt.find((p) => p.itemId === i.id && p.layoutId === layout) ?? i;
    const parent = (s: Any) => sectionAt.find((p) => p.sectionId === s.id && p.layoutId === layout) ?? {};
    const rank = (s: Any): number => { const p = parent(s); const up = sections.find((x) => x.id === p.parentSectionId); return up ? rank(up) + 0.001 * ((p.yOffset ?? 0) + 1) : Number(s.yOffset) || 0; };
    const list = sections.filter((s) => s.boardId === b.id).sort((x, y) => rank(x) - rank(y)).map((s) => {
      const tiles: ImportTile[] = [];
      for (const i of items.filter((x) => x.boardId === b.id && where(x).sectionId === s.id).sort((x, y) => where(x).yOffset - where(y).yOffset || where(x).xOffset - where(y).xOffset)) {
        let o: Any = {};
        try { const p = JSON.parse(i.options || '{}') as Any; o = p.json ?? p; } catch { /* no options */ }
        if (i.kind === 'app') {
          const a = apps.get(o.appId);
          const url = web(a?.href);
          if (!a) continue;
          if (!url) { out.notes.push(`${a.name}: has no http address, skipped`); continue; }
          tiles.push({ type: 'app', w: 1, h: 1, title: text(a.name), url, icon: icon(a.iconUrl), description: text(a.description), ping: o.pingEnabled !== false, pingUrl: web(a.pingUrl) });
        } else if (i.kind === 'bookmarks') {
          const links = (Array.isArray(o.items) ? o.items : []).flatMap((x: unknown) => { const a = apps.get(x); const url = web(a?.href); return url ? [{ title: text(a!.name) ?? url, url }] : []; });
          if (links.length) tiles.push({ type: 'links', w: 1, h: 2, title: text(o.title), links });
        } else if (i.kind === 'clock') tiles.push({ type: 'clock', w: 1, h: 1 });
        else out.notes.push(`Widget ${i.kind}: add it again on the board`);
      }
      return { title: text(s.name) ?? 'Apps', tiles };
    }).filter((s) => s.tiles.length);
    if (list.length) out.boards.push({ name: text(b.name, 60) ?? 'Homarr', sections: list });
  }
  const keys = rows(db, 'integration').map((i) => i.name);
  if (keys.length) out.notes.push(`Homarr encrypts the keys of its integrations, add them again: ${keys.join(', ')}`);
  return out;
}

// ---------- Dashy, Homer, Heimdall, Flame ----------
type Section = Found['boards'][number]['sections'][number];
const list = (v: unknown): Any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const linksTile = (title: string | undefined, links: Link[]): ImportTile => ({ type: 'links', w: 1, h: Math.min(3, Math.max(1, Math.ceil(links.length / 4))), title, links });
function appTile(out: Found, name: string, url: string | undefined, more: Partial<ImportTile>): ImportTile[] {
  if (!url) { out.notes.push(`${name}: has no http address, skipped`); return []; }
  return [{ type: 'app', w: 1, h: 1, title: name, url, ping: true, ...more }];
}
function board(out: Found, name: string, sections: Section[]) {
  const full = sections.filter((s) => s.tiles.length);
  if (full.length) out.boards.push({ name, sections: full });
  return out;
}

export function fromDashy(d: Any): Found | null {
  if (!list(d?.sections).some((s) => Array.isArray(s.items) || Array.isArray(s.widgets))) return null;
  const out = nothing('Dashy');
  const sections = list(d.sections).map((s) => {
    for (const w of list(s.widgets)) out.notes.push(`Widget ${text(w.type)}: add it again on the board`);
    return { title: text(s.name) ?? 'Apps', tiles: list(s.items).flatMap((i): ImportTile[] => {
      const name = text(i.title) ?? 'App', url = web(i.url), check = web(i.statusCheckUrl);
      const links = list(i.subItems).flatMap((x): Link[] => { const u = web(x.url); return u ? [{ title: text(x.title) ?? u, url: u }] : []; });
      if (links.length) return [linksTile(name, url ? [{ title: name, url }, ...links] : links)];
      return appTile(out, name, url, { icon: icon(i.icon), description: text(i.description), pingUrl: check !== url ? check : undefined });
    }) };
  });
  for (const p of list(d.pages)) out.notes.push(`Page ${text(p.name)}: is in its own file, import ${text(p.path, 200)} too`);
  return board(out, text(d.pageInfo?.title, 60) ?? 'Dashy', sections);
}

export function fromHomer(d: Any): Found | null {
  if (!list(d?.services).some((g) => Array.isArray(g.items))) return null;
  const out = nothing('Homer');
  const widgets: ImportTile[] = [];
  const sections = list(d.services).map((g) => ({ title: text(g.name) ?? 'Apps', tiles: list(g.items).flatMap((i): ImportTile[] => {
    const name = text(i.name) ?? 'App', logo = i.logo?.dark ?? i.logo?.light ?? i.logo;
    if (i.type) { const use = integration(out, name, { ...i, url: web(i.endpoint) ?? i.url, key: i.apikey }); if (use !== undefined) widgets.push({ type: 'integration', w: 2, h: 2, title: name, use }); }
    if (list(i.quick).length) out.notes.push(`${name}: its shortcut links are not taken over`);
    return appTile(out, name, web(i.url), { icon: icon(logo) ?? icon(i.icon), description: text(i.subtitle) });
  }) }));
  const links = list(d.links).flatMap((x): Link[] => { const url = web(x.url); return url ? [{ title: text(x.name) ?? url, url }] : []; });
  return board(out, text(d.title, 60) ?? 'Homer', [...sections, { title: 'Links', tiles: links.length ? [linksTile(undefined, links)] : [] }, { title: 'Widgets', tiles: widgets }]);
}

/** Its JSON export, or the same rows from its database. The first tag of an app becomes its section. */
export function fromHeimdall(items: Any[]): Found {
  const out = nothing('Heimdall');
  const sections: Section[] = [{ title: 'Apps', tiles: [] }];
  for (const i of items) {
    const title = text(Array.isArray(i.tags) ? i.tags[0] : undefined) ?? 'Apps';
    let s = sections.find((x) => x.title === title);
    if (!s) sections.push(s = { title, tiles: [] });
    s.tiles.push(...appTile(out, text(i.title) ?? 'App', web(i.url), { description: text(i.appdescription) }));
  }
  if (items.length) out.notes.push('Heimdall keeps icons as its own files, pick them again where a letter is shown');
  return board(out, 'Heimdall', sections);
}
function fromHeimdallDb(db: DatabaseSync): Found {
  const all = rows(db, 'items'), tagged = rows(db, 'item_tag');
  const tags = (id: unknown) => tagged.filter((t) => t.itemId === id && Number(t.tagId) !== 0).flatMap((t) => all.find((x) => x.id === t.tagId)?.title ?? []);
  return fromHeimdall(all.filter((x) => !x.type && !x.deletedAt).sort((x, y) => x.order - y.order).map((x) => ({ ...x, tags: tags(x.id) })));
}

function fromFlameDb(db: DatabaseSync): Found {
  const out = nothing('Flame');
  const sorted = (table: string) => rows(db, table).sort((x, y) => (x.orderId ?? 1e9) - (y.orderId ?? 1e9));
  const url = (u: unknown) => web(u) ?? (/^[\w.-]+(:\d+)?(\/\S*)?$/.test(String(u)) ? web(`http://${u}`) : undefined); // Flame adds http:// itself
  const marks = sorted('bookmarks');
  return board(out, 'Flame', [
    { title: 'Apps', tiles: sorted('apps').flatMap((a) => appTile(out, text(a.name) ?? 'App', url(a.url), { icon: web(a.icon), description: text(a.description) })) },
    { title: 'Bookmarks', tiles: sorted('categories').flatMap((c) => {
      const links = marks.filter((b) => b.categoryId === c.id).flatMap((b): Link[] => { const u = url(b.url); return u ? [{ title: text(b.name) ?? u, url: u }] : []; });
      return links.length ? [linksTile(text(c.name), links)] : [];
    }) },
  ]);
}

// ---------- Gatus ----------
const seconds = (v: unknown) => [...String(v ?? '').matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)].reduce((a, [, n, u]) => a + Number(n) * { ms: 0.001, s: 1, m: 60, h: 3600 }[u as 's'], 0);

export function fromGatus(d: Any): Found | null {
  if (![...list(d?.endpoints), ...list(d?.['external-endpoints'])].some((e) => e.name && (e.url || e.token))) return null;
  const out = nothing('Gatus');
  for (const e of list(d.endpoints)) {
    const name = text(e.name) ?? 'Monitor', url = String(e.url ?? '').trim();
    if (JSON.stringify([e.url, e.headers]).includes('${')) { out.notes.push(`${name}: uses a variable from the environment, add it by hand`); continue; }
    const row = { name, config: {} as Any, interval: Math.min(86_400, Math.max(20, Math.round(seconds(e.interval)) || 60)), retries: Math.min(10, Math.max(0, (Number(list(e.alerts)[0]?.['failure-threshold']) || 3) - 1)), group: text(e.group, 60) ?? null, enabled: e.enabled !== false };
    const at = url.replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
    const scheme = /^(\w+):\/\//.exec(url)?.[1].toLowerCase() ?? '';
    if (e.dns) { out.monitors.push({ ...row, type: 'dns', target: String(e.dns['query-name'] ?? ''), config: { dnsType: text(e.dns['query-type']), dnsServer: at || undefined } }); continue; }
    if (scheme === 'icmp') { out.monitors.push({ ...row, type: 'ping', target: at }); continue; }
    if (['tcp', 'tls', 'starttls', 'ssh'].includes(scheme)) {
      if (scheme !== 'tcp') out.notes.push(`${name}: ${scheme} is checked as an open port`);
      out.monitors.push({ ...row, type: 'tcp', target: scheme === 'ssh' && !/:\d+$/.test(at) ? `${at}:22` : at });
      continue;
    }
    if (!web(url)) { out.notes.push(`${name}: ${scheme || 'its address'} cannot be checked, skipped`); continue; }
    let expect: string | undefined, keyword: string | undefined;
    for (const c of (Array.isArray(e.conditions) ? e.conditions : []).map(String)) {
      const st = /^\[STATUS\]\s*(==|<=|>=|<|>)\s*(?:any\(([\d,\s]+)\)|(\d+))$/.exec(c), body = /^\[BODY\]\s*==\s*pat\(\*([^*]+)\*\)$/.exec(c);
      if (st) { const n = Number(st[3]); expect = st[2] ?? { '==': `${n}`, '<=': `100-${n}`, '<': `100-${n - 1}`, '>=': `${n}-599`, '>': `${n + 1}-599` }[st[1]]; } else if (body) keyword = body[1];
      else if (!/^\[CONNECTED\]\s*==\s*true$/.test(c)) out.notes.push(`${name}: the condition ${c} is not checked here`);
    }
    if (e.body || e.graphql) out.notes.push(`${name}: the request body is not taken over`);
    out.monitors.push({ ...row, type: 'http', target: url, config: {
      method: e.method && e.method !== 'GET' ? String(e.method) : undefined, expect: expect ?? '100-599', keyword,
      headers: Object.entries(e.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n') || undefined, verifyTls: e.client?.insecure ? undefined : true,
    } });
  }
  for (const e of list(d['external-endpoints'])) {
    const name = text(e.name) ?? 'Monitor';
    out.monitors.push({ name, type: 'push', target: '', config: {}, interval: Math.min(86_400, Math.max(20, Math.round(seconds(e.heartbeat?.interval)) || 3600)), retries: 0, group: text(e.group, 60) ?? null, enabled: e.enabled !== false });
    out.notes.push(`${name}: gets a new push address, change it in the script that calls it`);
  }
  out.monitors = out.monitors.filter((m) => m.type === 'push' || m.target.length > 0);
  return out;
}

// ---------- Uptime Kuma ----------
const listOf = (v: unknown): string[] => { try { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x.map(String) : []; } catch { return []; } };

/** Monitors from the database, or from the JSON backup of version 1. */
export function fromKuma(list: Any[]): Found {
  const out = nothing('Uptime Kuma');
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of list) {
    const name = text(m.name) ?? 'Monitor';
    const interval = Math.min(86_400, Math.max(20, Number(m.interval) || 60));
    const parent = byId.get(m.parent);
    const row = { name, config: {} as Any, interval, retries: Math.min(10, Math.max(0, Number(m.maxretries) || 0)), group: text(parent?.name, 60) ?? null, enabled: !!(m.active ?? true) };
    const at = `${m.hostname ?? ''}${m.port ? `:${m.port}` : ''}`;
    if (m.type === 'group') continue;
    if (['http', 'keyword', 'json-query', 'real-browser'].includes(m.type)) {
      const url = web(m.url);
      if (!url) { out.notes.push(`${name}: has no http address, skipped`); continue; }
      let head: string[] = [];
      try { head = Object.entries((typeof m.headers === 'string' ? JSON.parse(m.headers) : m.headers) ?? {}).map(([k, v]) => `${k}: ${v}`); } catch { /* not JSON */ }
      const user = m.basicAuthUser;
      if (user && (m.authMethod ?? 'basic') === 'basic') head.push(`Authorization: Basic ${Buffer.from(`${user}:${m.basicAuthPass ?? ''}`).toString('base64')}`);
      const codes = listOf(m.acceptedStatuscodesJson ?? m.acceptedStatuscodes);
      row.config = {
        method: m.method && m.method !== 'GET' ? m.method : undefined, expect: codes.length && codes.join() !== '200-299' ? codes.join(', ') : undefined,
        keyword: m.type === 'keyword' ? text(m.keyword, 300) : undefined, invert: m.invertKeyword ? true : undefined, headers: head.join('\n') || undefined, verifyTls: m.ignoreTls ? undefined : true,
      };
      if (!row.config.expect) row.config.expect = '200-299';
      if (m.type === 'json-query' || m.type === 'real-browser') out.notes.push(`${name}: only the answer of the page is checked, not ${m.type === 'json-query' ? 'the JSON value' : 'in a real browser'}`);
      if (m.body) out.notes.push(`${name}: the request body is not taken over`);
      if (m.upsideDown) out.notes.push(`${name}: "upside down" mode does not exist here`);
      out.monitors.push({ ...row, type: 'http', target: url });
    } else if (m.type === 'port') out.monitors.push({ ...row, type: 'tcp', target: at });
    else if (m.type === 'ping' || m.type === 'tailscale-ping') out.monitors.push({ ...row, type: 'ping', target: String(m.hostname ?? '') });
    else if (m.type === 'dns') out.monitors.push({ ...row, type: 'dns', target: String(m.hostname ?? ''), config: { dnsType: text(m.dnsResolveType), dnsServer: text(m.dnsResolveServer)?.split(',')[0] } });
    else if (m.type === 'docker') out.monitors.push({ ...row, type: 'docker', target: String(m.dockerContainer ?? '') });
    else if (m.type === 'push') { out.monitors.push({ ...row, type: 'push', target: '' }); out.notes.push(`${name}: gets a new push address, change it in the script that calls it`); } else if (m.hostname && m.port) { out.monitors.push({ ...row, type: 'tcp', target: at }); out.notes.push(`${name}: ${m.type} is checked as an open port`); } else out.notes.push(`${name}: ${m.type} cannot be checked, skipped`);
  }
  out.monitors = out.monitors.filter((m) => m.type === 'push' || m.target.length > 0);
  return out;
}
/** JSON keys of the old backup: ignoreTls and accepted_statuscodes next to each other. */
const camel = (o: Any): Any => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), v]));

export async function readForeign(file: string): Promise<Found> {
  const f = await open(file);
  const { buffer } = await f.read(Buffer.alloc(16), 0, 16, 0).finally(() => f.close());
  if (buffer.toString('latin1').startsWith('SQLite format 3')) {
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA trusted_schema = OFF');
      if (rows(db, 'monitor').length) return fromKuma(rows(db, 'monitor'));
      if (rows(db, 'board').length) return fromHomarrDb(db);
      if (rows(db, 'items').length) return fromHeimdallDb(db);
      if (rows(db, 'apps').length || rows(db, 'bookmarks').length) return fromFlameDb(db);
    } finally { db.close(); }
    return fail(400, 'This database is not from Uptime Kuma, Homarr, Heimdall or Flame, or it is empty');
  }
  if ((await stat(file)).size > 20 * 1024 * 1024) fail(400, 'The file is too large');
  let d: unknown;
  try { d = parseYaml(await readFile(file, 'utf8')); } catch { return fail(400, 'The file is neither JSON, YAML nor a database'); } // JSON is YAML too
  if (Array.isArray((d as Any)?.monitorList)) return fromKuma((d as Any).monitorList.map(camel));
  if (list(d).some((x) => 'title' in x && 'url' in x)) return fromHeimdall(list(d));
  const o = d as Any;
  return fromHomarrJson(o) ?? fromDashy(o) ?? fromHomer(o) ?? fromGatus(o) ?? fromHomepage(d) ?? fail(400, 'Nothing known in this file. The list says which file of each tool to choose');
}

export default async function importRoutes(app: FastifyInstance) {
  await app.register(async (up) => {
    up.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));
    up.post('/api/import/read', { preHandler: requireAuth({ role: 'admin' }), bodyLimit: 2 * 1024 ** 3 }, async (req) => {
      const dir = await mkdtemp(join(config.dataDir, 'import-'));
      try {
        await pipeline(req.body as Readable, createWriteStream(join(dir, 'file')));
        return await readForeign(join(dir, 'file'));
      } catch (e) {
        if ((e as { statusCode?: number }).statusCode) throw e;
        return fail(400, `The file cannot be read: ${(e as Error).message}`);
      } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
    });
  });
}

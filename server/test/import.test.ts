import { app, user } from './http.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Found } from '../src/system/import.ts';

const boss = await user('boss', 'admin'), op = await user('oper', 'operator');
const dir = mkdtempSync(join(tmpdir(), 'trinity-import-'));
after(() => { rmSync(dir, { recursive: true, force: true }); return app.close(); });
const read = async (body: string | Buffer, as = boss) => as.call('POST', '/api/import/read', body, { 'content-type': 'application/octet-stream' }) as Promise<{ status: number; body: Found & { error?: string } }>;
const sqlite = (name: string, sql: string) => { const f = join(dir, name); const db = new DatabaseSync(f); db.exec(sql); db.close(); return readFileSync(f); };

test('Homepage: groups, nested groups, icons, status address, widgets as integrations', async () => {
  const { body } = await read(`---
- Media:
    - Jellyfin:
        icon: jellyfin.png
        href: https://jellyfin.example.com
        siteMonitor: http://10.0.0.5:8096
        widget: { type: jellyfin, url: "http://10.0.0.5:8096", key: abc }
    - Bad:
        href: "javascript:alert(1)"
    - Downloads:
        - Sonarr:
            icon: mdi-television
            href: http://sonarr.lan
            widget: { type: sonarr, url: http://sonarr.lan, key: "{{HOMEPAGE_VAR_KEY}}" }
`);
  assert.deepEqual(body.boards[0].sections.map((s) => [s.title, s.tiles.map((t) => t.title)]), [['Media', ['Jellyfin']], ['Media / Downloads', ['Sonarr']], ['Widgets', ['Jellyfin']]]);
  const j = body.boards[0].sections[0].tiles[0];
  assert.deepEqual([j.icon, j.pingUrl], ['di:jellyfin', 'http://10.0.0.5:8096']);
  assert.deepEqual(body.integrations, [{ type: 'jellyfin', name: 'Jellyfin', url: 'http://10.0.0.5:8096', config: { apiKey: 'abc' } }]);
  assert.equal(body.notes.length, 2, 'the javascript address and the key that is a variable');

  const marks = await read('- Developer:\n    - Github:\n        - abbr: GH\n          href: https://github.com/\n');
  assert.deepEqual(marks.body.boards[0].sections[0].tiles[0].links, [{ title: 'Github', url: 'https://github.com/' }]);
});

test('Homarr: the old JSON file and the new database', async () => {
  const old = await read(JSON.stringify({
    configProperties: { name: 'default' }, categories: [{ id: 'c1', name: 'Media', position: 1 }], wrappers: [{ id: 'default', position: 0 }],
    apps: [
      { name: 'Plex', url: 'http://10.0.0.2:32400', appearance: { iconUrl: 'https://cdn.jsdelivr.net/gh/walkxcode/dashboard-icons/png/plex.png' }, behaviour: { externalUrl: 'https://plex.example.com' }, area: { type: 'category', properties: { id: 'c1' } } },
      { name: 'Radarr', url: 'http://radarr.lan', area: { type: 'wrapper', properties: { id: 'default' } }, integration: { type: 'radarr', properties: [{ field: 'apiKey', value: 'k' }] } },
    ],
  }));
  assert.deepEqual(old.body.boards[0].sections.map((s) => [s.title, s.tiles[0].title]), [['Apps', 'Radarr'], ['Media', 'Plex'], ['Widgets', 'Radarr']]);
  assert.deepEqual([old.body.boards[0].sections[1].tiles[0].icon, old.body.boards[0].sections[1].tiles[0].pingUrl], ['di:plex', 'http://10.0.0.2:32400']);

  const now = await read(sqlite('homarr.db', `
    CREATE TABLE app (id TEXT, name TEXT, description TEXT, icon_url TEXT, href TEXT, ping_url TEXT);
    CREATE TABLE board (id TEXT, name TEXT); CREATE TABLE layout (id TEXT, board_id TEXT, column_count INT);
    CREATE TABLE section (id TEXT, board_id TEXT, kind TEXT, y_offset INT, name TEXT);
    CREATE TABLE item (id TEXT, board_id TEXT, kind TEXT, options TEXT);
    CREATE TABLE item_layout (item_id TEXT, section_id TEXT, layout_id TEXT, x_offset INT, y_offset INT);
    INSERT INTO app VALUES ('a', 'Immich', NULL, 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/immich.svg', 'https://immich.lan', NULL), ('b', 'Vault', NULL, NULL, 'https://vault.lan', NULL);
    INSERT INTO board VALUES ('b1', 'home'); INSERT INTO layout VALUES ('small', 'b1', 3), ('wide', 'b1', 10);
    INSERT INTO section VALUES ('s2', 'b1', 'category', 1, 'Photos'), ('s1', 'b1', 'empty', 0, NULL);
    INSERT INTO item VALUES ('i1', 'b1', 'app', '{"json":{"appId":"a"}}'), ('i2', 'b1', 'app', '{"json":{"appId":"b"}}'), ('i3', 'b1', 'weather', '{}');
    INSERT INTO item_layout VALUES ('i1', 's2', 'wide', 0, 0), ('i2', 's1', 'wide', 0, 0), ('i1', 's1', 'small', 0, 0), ('i3', 's1', 'wide', 1, 0);`));
  assert.deepEqual(now.body.boards.map((b) => [b.name, b.sections.map((s) => [s.title, s.tiles.map((t) => t.icon ?? t.title)])]), [['home', [['Apps', ['Vault']], ['Photos', ['di:immich']]]]]);
});

test('Dashy and Homer: sections, icons, nested links, widgets as integrations', async () => {
  const dashy = await read(`
pageInfo: { title: My lab }
appConfig: { theme: colorful }
pages: [{ name: Work, path: work.yml }]
sections:
  - name: Media
    icon: fas fa-film
    items:
      - { title: Jellyfin, url: "https://jellyfin.lan", icon: hl-jellyfin, description: Films, statusCheckUrl: "http://10.0.0.5:8096" }
      - { title: Font, url: "https://font.lan", icon: fas fa-rocket }
      - { title: Auto, url: "https://auto.lan", icon: favicon }
      - { title: Bad, url: "javascript:alert(1)" }
      - { title: Docs, subItems: [{ title: Wiki, url: "https://wiki.lan" }] }
  - name: Only widgets
    widgets: [{ type: clock }]
`);
  assert.equal(dashy.body.source, 'Dashy');
  assert.equal(dashy.body.boards[0].name, 'My lab');
  assert.deepEqual(dashy.body.boards[0].sections.map((s) => [s.title, s.tiles.map((t) => [t.type, t.title, t.icon ?? null])]), [['Media', [['app', 'Jellyfin', 'di:jellyfin'], ['app', 'Font', null], ['app', 'Auto', null], ['links', 'Docs', null]]]]);
  assert.equal(dashy.body.boards[0].sections[0].tiles[0].pingUrl, 'http://10.0.0.5:8096');
  assert.equal(dashy.body.notes.length, 3, 'the javascript address, the widget and the other page');

  const homer = await read(`
title: Demo
links: [{ name: Github, url: "https://github.com" }, { name: Second, url: "#page2" }]
services:
  - name: Films
    items:
      - { name: Radarr, logo: "https://cdn.jsdelivr.net/gh/walkxcode/dashboard-icons/png/radarr.png", url: "http://radarr.lan", type: Radarr, apikey: k }
      - { name: Local, logo: assets/tools/x.png, icon: fab fa-jenkins, url: "http://x.lan" }
`);
  assert.deepEqual(homer.body.boards[0].sections.map((s) => [s.title, s.tiles.map((t) => t.icon ?? t.title ?? t.links?.length)]), [['Films', ['di:radarr', 'Local']], ['Links', [1]], ['Widgets', ['Radarr']]]);
  assert.deepEqual(homer.body.integrations, [{ type: 'radarr', name: 'Radarr', url: 'http://radarr.lan', config: { apiKey: 'k' } }]);
});

test('Heimdall and Flame: tags and categories become sections', async () => {
  const want = [['Apps', ['Plain']], ['Media', ['Plex']]];
  const names = (r: { body: Found }) => r.body.boards[0].sections.map((s) => [s.title, s.tiles.map((t) => t.title)]);
  assert.deepEqual(names(await read(JSON.stringify([{ title: 'Plex', url: 'http://plex.lan', tags: ['Media'] }, { title: 'Plain', url: 'http://plain.lan', tags: [] }]))), want);
  assert.deepEqual(names(await read(sqlite('app.sqlite', `
    CREATE TABLE items (id INT, title TEXT, url TEXT, "order" INT, type INT, deleted_at TEXT); CREATE TABLE item_tag (item_id INT, tag_id INT);
    INSERT INTO items VALUES (0, 'app.dashboard', '', 0, 1, NULL), (1, 'Media', 'media', 0, 1, NULL), (2, 'Plex', 'http://plex.lan', 1, 0, NULL), (3, 'Plain', 'http://plain.lan', 2, 0, NULL), (4, 'Gone', 'http://gone.lan', 3, 0, '2024-01-01');
    INSERT INTO item_tag VALUES (2, 0), (2, 1), (3, 0);`))), want);
  const flame = await read(sqlite('flame.sqlite', `
    CREATE TABLE apps (id INT, name TEXT, url TEXT, icon TEXT, orderId INT, description TEXT); CREATE TABLE categories (id INT, name TEXT, orderId INT); CREATE TABLE bookmarks (id INT, name TEXT, url TEXT, categoryId INT, orderId INT);
    INSERT INTO apps VALUES (1, 'Second', 'https://b.lan', 'cancel', 2, ''), (2, 'First', 'a.lan:81/x', 'cancel', 1, '');
    INSERT INTO categories VALUES (1, 'Dev', 1); INSERT INTO bookmarks VALUES (1, 'Github', 'github.com', 1, 1), (2, 'Bad', 'javascript:alert(1)', 1, 2);`));
  assert.deepEqual(flame.body.boards[0].sections.map((s) => s.tiles.map((t) => t.url ?? t.links)), [['http://a.lan:81/x', 'https://b.lan'], [[{ title: 'Github', url: 'http://github.com' }]]]);
});

test('Gatus: conditions become what the monitor accepts', async () => {
  const { body } = await read(`
endpoints:
  - { name: web, group: core, url: "https://web.lan/health", interval: 1m30s, headers: { X-A: b }, conditions: ["[STATUS] < 300", "[BODY] == pat(*ok*)", "[RESPONSE_TIME] < 150"] }
  - { name: some, url: "https://some.lan", conditions: ["[STATUS] == any(200, 429)"], client: { insecure: true }, alerts: [{ type: ntfy, failure-threshold: 5 }] }
  - { name: dns, url: "8.8.8.8", dns: { query-name: example.com, query-type: MX }, conditions: ["[DNS_RCODE] == NOERROR"] }
  - { name: ping, url: "icmp://nas.lan", enabled: false }
  - { name: ssh, url: "ssh://nas.lan" }
  - { name: secret, url: "https://\${HOST}/" }
external-endpoints:
  - { name: cron, token: abc, heartbeat: { interval: 24h } }
`);
  assert.deepEqual(body.monitors.map((m) => [m.name, m.type, m.target, m.interval, m.retries, m.enabled]), [
    ['web', 'http', 'https://web.lan/health', 90, 2, true], ['some', 'http', 'https://some.lan', 60, 4, true], ['dns', 'dns', 'example.com', 60, 2, true],
    ['ping', 'ping', 'nas.lan', 60, 2, false], ['ssh', 'tcp', 'nas.lan:22', 60, 2, true], ['cron', 'push', '', 86_400, 0, true],
  ]);
  assert.deepEqual(body.monitors[0].config, { expect: '100-299', keyword: 'ok', headers: 'X-A: b', verifyTls: true });
  assert.deepEqual(body.monitors[1].config, { expect: '200, 429' });
  assert.deepEqual(body.monitors[2].config, { dnsType: 'MX', dnsServer: '8.8.8.8' });
  assert.equal(body.notes.length, 4, 'response time, ssh, the variable, the push address');
});

test('Uptime Kuma: monitors keep what they check', async () => {
  const { body } = await read(sqlite('kuma.db', `
    CREATE TABLE monitor (id INT, name TEXT, active INT, interval INT, url TEXT, type TEXT, hostname TEXT, port INT, keyword TEXT, invert_keyword INT, maxretries INT, ignore_tls INT, accepted_statuscodes_json TEXT, basic_auth_user TEXT, basic_auth_pass TEXT, dns_resolve_type TEXT, dns_resolve_server TEXT, docker_container TEXT, parent INT, headers TEXT, method TEXT);
    INSERT INTO monitor (id, name, type) VALUES (1, 'Media', 'group');
    INSERT INTO monitor (id, name, type, url, keyword, active, interval, maxretries, accepted_statuscodes_json, parent, basic_auth_user, basic_auth_pass) VALUES (2, 'Films', 'keyword', 'https://films.lan', 'Welcome', 0, 10, 2, '["200-299","401"]', 1, 'u', 'p');
    INSERT INTO monitor (id, name, type, hostname, port) VALUES (3, 'SSH', 'port', '10.0.0.1', 22), (4, 'DB', 'postgres', NULL, NULL);
    INSERT INTO monitor (id, name, type, hostname, dns_resolve_type, dns_resolve_server) VALUES (5, 'Name', 'dns', 'example.com', 'MX', '1.1.1.1');`));
  assert.deepEqual(body.monitors[0], { name: 'Films', type: 'http', target: 'https://films.lan', group: 'Media', enabled: false, interval: 20, retries: 2, config: { keyword: 'Welcome', expect: '200-299, 401', headers: 'Authorization: Basic dTpw', verifyTls: true } });
  assert.deepEqual(body.monitors.slice(1).map((m) => [m.type, m.target]), [['tcp', '10.0.0.1:22'], ['dns', 'example.com']]);
  assert.deepEqual(body.notes, ['DB: postgres cannot be checked, skipped']);
  const made = await boss.call('POST', '/api/monitors/bulk', { monitors: [...body.monitors, { name: 'Cron', type: 'push', interval: 60, retries: 0 }] });
  assert.equal(made.body.created, 4);
  const all = (await boss.call('GET', '/api/monitors')).body as { id: number; name: string; enabled: boolean; pushToken: string | null }[];
  for (const m of all) await boss.call('DELETE', `/api/monitors/${m.id}`); // before their first check
  assert.equal(all.find((m) => m.name === 'Films')!.enabled, false, 'a paused monitor stays paused');
  assert.ok(all.find((m) => m.name === 'Cron')!.pushToken);

  const json = await read(JSON.stringify({ version: '1.23', monitorList: [{ id: 1, name: 'Web', type: 'http', url: 'http://x.lan', ignoreTls: true, accepted_statuscodes: ['200-299'], active: true }] }));
  assert.deepEqual(json.body.monitors[0].config, { expect: '200-299' });
});

test('other files are refused with a reason, and only admins may import', async () => {
  assert.match((await read('hello: world')).body.error!, /Nothing known/);
  assert.match((await read(sqlite('x.db', 'CREATE TABLE t (a INT)'))).body.error!, /not from Uptime Kuma/);
  assert.equal((await read('{}', op)).status, 403);
});

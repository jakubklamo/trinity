import { app, user } from './http.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { request } from 'node:http';
import { db, settings } from '../src/db.ts';
import { maskUrl } from '../src/backup/restic.ts';

const owner = await user('owner', 'admin');
const admin = await user('second', 'admin');
const operator = await user('oper', 'operator');
const viewer = await user('looker', 'viewer');
after(() => app.close());

test('other admins cannot take over the owner account', async () => {
  for (const [method, path, body] of [
    ['PATCH', `/api/users/${owner.id}`, { role: 'viewer' }], ['PATCH', `/api/users/${owner.id}`, { disabled: true }],
    ['POST', `/api/users/${owner.id}/reset-password`, {}], ['POST', `/api/users/${owner.id}/reset-mfa`, {}], ['DELETE', `/api/users/${owner.id}`, undefined],
  ] as const) assert.equal((await admin.call(method, path, body)).status, 403, `${method} ${path}`);
  assert.equal((await owner.call('PATCH', `/api/users/${viewer.id}`, { envAccess: false })).status, 200);
});

test('state changes need the request header, however the path is written', async () => {
  for (const url of ['/api/monitors/reorder', '/%61pi/monitors/reorder', '/api/%6Donitors/reorder']) {
    const r = await app.inject({ method: 'POST', url, payload: { ids: [] }, headers: { cookie: `trinity_session=${operator.raw}` } });
    assert.equal(r.statusCode, 403, url);
  }
  assert.equal((await operator.call('POST', '/api/monitors/reorder', { ids: [] })).status, 200);
});

test('a container id cannot point at another part of the Docker API', async () => {
  assert.equal((await viewer.call('GET', '/api/containers/..%2Fimages%2Fjson/logs')).status, 400);
  assert.equal((await viewer.call('GET', '/api/containers/..%2Fsecrets')).status, 400);
});

test('requests for another server stay on the paths meant for it', async () => {
  const id = Number(db.prepare("INSERT INTO hosts (name, url, token, created_at) VALUES ('h', 'http://127.0.0.1:1', 'x', 0)").run().lastInsertRowid);
  // a real socket: inject() tidies the path up first
  await app.listen({ port: 0, host: '127.0.0.1' });
  const raw = (path: string) => new Promise<number>((done, no) => request({ host: '127.0.0.1', port: (app.server.address() as { port: number }).port, path, headers: { cookie: `trinity_session=${admin.raw}`, 'x-trinity-host': String(id) } }, (r) => { r.resume(); done(r.statusCode!); }).on('error', no).end());
  assert.equal(await raw('/api/stacks/../users'), 400);
  assert.equal(await raw('/api/stacks/%2e%2e/users'), 400);
  assert.equal((await admin.call('GET', '/api/stacks', undefined, { 'x-trinity-host': String(id) })).status, 502);
});

test('viewers do not see the secrets of a monitor', async () => {
  const m = (await operator.call('POST', '/api/monitors', { name: 'm', type: 'http', target: 'https://u:p@example.com/x?key=1', config: { headers: 'Authorization: Bearer s3cret' }, enabled: false })).body;
  const push = (await operator.call('POST', '/api/monitors', { name: 'p', type: 'push', enabled: false })).body;
  assert.ok(push.pushToken);
  const seen = JSON.stringify([(await viewer.call('GET', '/api/monitors')).body, (await viewer.call('GET', `/api/monitors/${m.id}`)).body]);
  for (const s of ['s3cret', 'u:p', 'key=1', push.pushToken]) assert.ok(!seen.includes(s), s);
  assert.match(JSON.stringify((await operator.call('GET', '/api/monitors')).body), /s3cret/);
});

test('changing sign-in methods asks for the password', async () => {
  assert.equal((await operator.call('POST', '/api/account/totp/setup')).body.code, 'ELEVATION_REQUIRED');
  assert.equal((await operator.call('POST', '/api/account/recovery-codes')).body.code, 'ELEVATION_REQUIRED');
  assert.equal((await operator.call('DELETE', '/api/account/totp')).body.code, 'ELEVATION_REQUIRED');
  await operator.elevate();
  assert.equal((await operator.call('POST', '/api/account/totp/setup')).status, 200);
});

test('only the owner brings in command schedules from a file', async () => {
  const data = { kind: 'trinity-config', schedules: [{ id: 1, name: 'cmd', cron: '0 4 * * *', action: { type: 'exec', container: 'x', command: 'id' }, enabled: 1 }] };
  await admin.elevate(); await owner.elevate();
  assert.deepEqual((await admin.call('POST', '/api/config/import', { data, only: ['schedules'] })).body.counts, { skipped: 1 });
  assert.deepEqual((await owner.call('POST', '/api/config/import', { data, only: ['schedules'] })).body.counts, { schedules: 1 });
});

test('a password in a repository address is hidden and kept when saving', async () => {
  assert.equal(maskUrl('rest:https://u:p@h:8000/x'), 'rest:https://u:••••••••@h:8000/x');
  assert.equal(maskUrl('s3:https://s3.example.com/b'), 's3:https://s3.example.com/b');
  const repo = (await owner.call('POST', '/api/backup/repos', { name: 'r', kind: 'rest', location: 'rest:https://u:p$&w@h/x', password: 'long enough' })).body;
  assert.ok(!repo.location.includes('p$&w'));
  await owner.call('PUT', `/api/backup/repos/${repo.id}`, { name: 'r2', kind: 'rest', location: repo.location, password: '••••••••' });
  assert.equal((db.prepare('SELECT location l FROM backup_repos WHERE id = ?').get(repo.id) as { l: string }).l, 'rest:https://u:p$&w@h/x');
});

test("somebody else's passkey is not a second factor", async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x!, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(jwk.y!, 'base64url')]);
  const credId = Buffer.from('attacker-credential').toString('base64url');
  db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?,?,?,0,?,?,0)').run(credId, viewer.id, cose, '[]', 'k');
  const site = { origin: 'http://trinity.lan:6482', host: 'trinity.lan:6482' };
  const assertion = async () => {
    const { flowId, options } = (await app.inject({ method: 'POST', url: '/api/auth/passkey/options', payload: {}, headers: { 'x-trinity': '1', ...site } })).json();
    const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin: site.origin, crossOrigin: false }));
    const auth = Buffer.concat([createHash('sha256').update('trinity.lan').digest(), Buffer.from([0x05, 0, 0, 0, 0])]);
    const signature = sign('sha256', Buffer.concat([auth, createHash('sha256').update(client).digest()]), privateKey);
    const b = (x: Buffer) => x.toString('base64url');
    return { flowId, response: { id: credId, rawId: credId, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b(client), authenticatorData: b(auth), signature: b(signature) } } };
  };
  // the passkey itself is good: it signs its own account in
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/passkey/verify', payload: await assertion(), headers: { 'x-trinity': '1', ...site } })).statusCode, 200);
  // the owner's password alone, then the viewer's passkey
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'owner', password: owner.password }, headers: { 'x-trinity': '1' } });
  const cookie = String(login.headers['set-cookie']).split(';')[0];
  const r = await app.inject({ method: 'POST', url: '/api/auth/mfa/passkey/verify', payload: await assertion(), headers: { 'x-trinity': '1', cookie, ...site } });
  assert.equal(r.statusCode, 401);
  assert.equal((await app.inject({ url: '/api/auth/me', headers: { cookie } })).statusCode, 401);
});

test('a single sign-on answer only counts in the browser that started it', async () => {
  settings.set('oidc', { enabled: true, issuer: 'http://127.0.0.1:1', clientId: 'x', clientSecret: 'x', label: '', autoCreate: true, defaultRole: 'viewer' });
  const r = await app.inject({ url: '/api/auth/oidc/callback?code=1&state=abc', headers: { host: 'trinity.lan' } });
  assert.match(decodeURIComponent(String(r.headers.location)), /started elsewhere/);
  settings.set('public_url', 'https://trinity.example.com');
  const go = await app.inject({ url: '/api/auth/oidc/start', headers: { host: '192.168.1.5:6482' } });
  assert.equal(go.headers.location, 'https://trinity.example.com/api/auth/oidc/start?home=1');
});

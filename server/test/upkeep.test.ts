import './env.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { db, audit, pruneAudit, settings } from '../src/db.ts';
import { cmpVersion } from '../src/system/version.ts';

test('comparing versions', () => {
  assert.ok(cmpVersion('1.1.0', '1.2.0') < 0);
  assert.ok(cmpVersion('1.10.0', 'v1.9.9') > 0);
  assert.equal(cmpVersion('v1.2.0', '1.2'), 0);
});

test('the audit log forgets what is older than the setting', () => {
  const count = () => (db.prepare('SELECT COUNT(*) n FROM audit').get() as { n: number }).n;
  audit({ action: 'now' });
  audit({ action: 'old' });
  db.prepare("UPDATE audit SET ts = ? WHERE action = 'old'").run(Date.now() - 400 * 86_400_000);
  settings.set('audit_days', 0); pruneAudit(); assert.equal(count(), 2);
  settings.set('audit_days', 365); pruneAudit(); assert.equal(count(), 1);
});

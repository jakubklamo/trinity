// Replacing Trinity's own database with one from a backup. It happens at the next start, before the database is opened.
import { DatabaseSync } from 'node:sqlite';
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fail } from '../util.ts';

export const RESTORE_DIR = 'restore';
/** How many migrations this version knows; db.ts sets it. */
export const schema = { version: 0 };

/** Refuses files that are not a Trinity database, are damaged, or come from a newer version. */
export function checkRestorable(file: string) {
  let v: number;
  try {
    const d = new DatabaseSync(file, { readOnly: true });
    try {
      if ((d.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check !== 'ok') throw new Error('damaged');
      d.prepare('SELECT COUNT(*) FROM users').get();
      v = (d.prepare('SELECT v FROM schema_version').get() as { v: number }).v;
    } finally { d.close(); }
  } catch (e) { return fail(400, `This is not a usable Trinity database (${(e as Error).message})`); }
  if (v > schema.version) fail(400, 'This backup comes from a newer version of Trinity. Update Trinity first, then restore it.');
}

/** Called once at startup. The replaced database stays next to the new one as trinity.db.before-restore. */
export function applyRestore(dataDir: string) {
  const ready = join(dataDir, RESTORE_DIR, 'ready');
  if (!existsSync(join(ready, 'trinity.db'))) return false;
  // the database goes last: if this is cut off, the next start finds it still waiting and does it again
  for (const f of readdirSync(ready).filter((x) => !x.startsWith('trinity.db'))) cpSync(join(ready, f), join(dataDir, f), { recursive: true, force: true });
  const old = (ext: string) => join(dataDir, `trinity.db.before-restore${ext}`);
  if (existsSync(join(dataDir, 'trinity.db'))) for (const ext of ['', '-wal', '-shm']) rmSync(old(ext), { force: true });
  // SQLite looks for the log under the name of its database, so all three move together; the database itself last
  for (const ext of ['-shm', '-wal', '']) if (existsSync(join(dataDir, `trinity.db${ext}`))) renameSync(join(dataDir, `trinity.db${ext}`), old(ext));
  renameSync(join(ready, 'trinity.db'), join(dataDir, 'trinity.db'));
  rmSync(join(dataDir, RESTORE_DIR), { recursive: true, force: true });
  return true;
}

import { db, settings } from '../db.ts';
import { bus } from '../docker/client.ts';
import { log } from '../log.ts';
import { quiet } from './maintenance.ts';
import { CHANNELS, type Level, type Message } from './channels.ts';

/** Categories a channel can subscribe to. */
export const EVENTS = {
  updates: 'Image updates available',
  containers: 'Container crashed or unhealthy',
  tasks: 'Task failed (update, deploy, rollback…)',
  security: 'Security (failed sign-ins, user changes)',
  monitors: 'Monitor down, back up or warning',
  system: 'Host resources over the limit (CPU, RAM, disk), power cut',
  backups: 'Backup or scheduled task failed',
  digest: 'Summary, daily or weekly',
} as const;
export type EventKind = keyof typeof EVENTS | 'test';
const DEFAULT_LEVEL: Record<EventKind, Level> = { updates: 'info', containers: 'error', tasks: 'error', security: 'warning', monitors: 'error', system: 'warning', backups: 'error', digest: 'info', test: 'success' };

interface ChannelRow { id: number; type: string; name: string; config: string; events: string; enabled: number; user_id: number | null }

const absolute = (link?: string) => {
  if (!link) return undefined;
  if (/^https?:\/\//.test(link)) return link;
  const base = settings.get<string>('public_url', '');
  return base ? base.replace(/\/$/, '') + link : undefined;
};

export async function sendTo(row: ChannelRow, m: Message) {
  const t = CHANNELS[row.type];
  if (!t) throw new Error(`Unknown channel type ${row.type}`);
  try {
    await t.send(JSON.parse(row.config), m);
    db.prepare('UPDATE notification_channels SET last_sent_at = ?, last_error = NULL WHERE id = ?').run(Date.now(), row.id);
  } catch (e) {
    const err = e as Error & { gone?: boolean };
    if (err.gone) db.prepare('DELETE FROM notification_channels WHERE id = ?').run(row.id);
    else db.prepare('UPDATE notification_channels SET last_error = ? WHERE id = ?').run(err.message.slice(0, 300), row.id);
    throw err;
  }
}

/** Records the event in the in-app feed and fans it out to every channel subscribed to it. */
export function notify(event: EventKind, msg: { title: string; body?: string; level?: Level; link?: string }) {
  const m: Message = { ...msg, level: msg.level ?? DEFAULT_LEVEL[event], event, link: msg.link };
  db.prepare('INSERT INTO notifications (ts, event, level, title, body, link) VALUES (?,?,?,?,?,?)').run(Date.now(), event, m.level, m.title, m.body ?? null, m.link ?? null);
  db.prepare('DELETE FROM notifications WHERE id <= (SELECT id FROM notifications ORDER BY id DESC LIMIT 1 OFFSET 300)').run();
  bus.emit('event', { type: 'notification', event, level: m.level, title: m.title });
  if (event === 'test' || quiet(event, m.link)) return;
  const rows = db.prepare('SELECT * FROM notification_channels WHERE enabled = 1').all() as unknown as ChannelRow[];
  const out = { ...m, link: absolute(m.link) };
  for (const r of rows) {
    if (!(JSON.parse(r.events) as string[]).includes(event)) continue;
    sendTo(r, out).catch((e) => log.warn(`Notification via ${r.name} (${r.type}) failed: ${(e as Error).message}`));
  }
}

export const testMessage = (): Message => ({
  title: 'Trinity test notification', body: 'If you can read this, the channel works.', level: 'success', event: 'test', link: absolute('/settings/notifications'),
});

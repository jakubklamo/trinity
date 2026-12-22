import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Bell as BellIcon, Settings2 } from 'lucide-react';
import { useApi, useLive, useLocalStorage } from '../hooks.ts';
import { api, revalidate } from '../api.ts';
import { Menu, Dot } from './Bits.tsx';
import { useToast } from './Feedback.tsx';
import { ago } from '../format.ts';
import { tr } from '../i18n.ts';

interface Note { id: number; ts: number; event: string; level: 'info' | 'success' | 'warning' | 'error'; title: string; body: string | null; link: string | null }
const dot = { info: 'stopped', success: 'running', warning: 'partial', error: 'error' } as const;

/** In-app feed of notifications (updates, crashes, failed tasks, security). */
export default function Bell() {
  const { data, reload } = useApi<Note[]>('/api/notifications?limit=30');
  const [seen, setSeen] = useLocalStorage('trinity.notifications.seen', 0);
  const toast = useToast();
  const nav = useNavigate();
  const [last, setLast] = useState(0);
  useLive((e) => {
    reload();
    const ev = e as unknown as { level?: string; title?: string; event?: string };
    if (ev.event === 'tasks') return; // the task console already reports those
    if (ev.title && (ev.level === 'error' || ev.level === 'warning')) toast.error(ev.title);
    else if (ev.title) toast.info(ev.title);
  }, (e) => e.type === 'notification', 100);
  useEffect(() => { if (data?.length) setLast(data[0].id); }, [data]);
  const unread = (data ?? []).filter((n) => n.id > seen);
  return (
    <Menu trigger={(t) => (
      <button className="btn ghost icon bell" aria-label="Notifications" onClick={() => { t(); setSeen(last); }}>
        <BellIcon />{unread.length > 0 && <span className={`badge${unread.some((n) => n.level === 'error') ? ' error' : ''}`} />}
      </button>
    )}>
      <div className="feed">
        <div className="row" style={{ padding: '6px 10px' }}><span className="label grow">Notifications</span>
          <button className="btn ghost sm icon" title="Notification settings" onClick={() => nav('/settings/notifications')}><Settings2 /></button></div>
        {!data?.length && <div className="empty" style={{ padding: 24 }}>Nothing yet</div>}
        <div className="row" style={{ padding: '0 4px' }}>
          <button className="menu-item" style={{ justifyContent: 'center', color: 'var(--fg-3)' }} onClick={() => nav('/notifications')}>Open all</button>
          {!!data?.length && <button className="menu-item" style={{ justifyContent: 'center', color: 'var(--fg-3)' }} onClick={async () => { await api.del('/api/notifications'); reload(); revalidate('/api/notifications?limit=300').catch(() => {}); }}>Clear all</button>}
        </div>
        {data?.map((n) => (
          <button key={n.id} className="menu-item" onClick={() => n.link && nav(n.link)} style={n.id > seen ? { color: 'var(--fg)' } : undefined}>
            <Dot state={dot[n.level]} />
            <span className="grow" style={{ minWidth: 0 }}>
              <b style={{ fontWeight: 500 }}>{tr(n.title)}</b>{n.body && <p>{tr(n.body)}</p>}
              <span className="dim" style={{ fontSize: 11 }}>{ago(n.ts)} · {n.event}</span>
            </span>
          </button>
        ))}
      </div>
    </Menu>
  );
}

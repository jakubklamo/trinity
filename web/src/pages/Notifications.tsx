import { useEffect, useMemo, useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { Bell, ArrowUpCircle, Boxes, ListX, ShieldAlert, CheckCheck, Settings2, Trash2, Activity } from 'lucide-react';
import { api, revalidate } from '../api.ts';
import { useDialog } from '../ui/Feedback.tsx';
import { useApi, useLive, useLocalStorage } from '../hooks.ts';
import { useAuth } from '../auth.tsx';
import { Dot, Empty, Skeleton } from '../ui/Bits.tsx';
import { ago, dateTime } from '../format.ts';
import type { Stack } from '../types.ts';
import { tr } from '../i18n.ts';

interface Note { id: number; ts: number; event: string; level: 'info' | 'success' | 'warning' | 'error'; title: string; body: string | null; link: string | null }
const DOT = { info: 'stopped', success: 'running', warning: 'partial', error: 'error' } as const;

export default function Notifications() {
  const { can, docker } = useAuth();
  const { data, reload } = useApi<Note[]>('/api/notifications?limit=300');
  useLive(() => reload(), (e) => e.type === 'notification', 100);
  const [seen, setSeen] = useLocalStorage('trinity.notifications.seen', 0);
  const [tab, setTab] = useState('all');
  const nav = useNavigate();
  const dialog = useDialog();
  const tabs = [
    { id: 'all', label: 'All', icon: Bell, show: true },
    { id: 'updates', label: 'Updates', icon: ArrowUpCircle, show: docker },
    { id: 'containers', label: 'Containers', icon: Boxes, show: docker },
    { id: 'tasks', label: 'Tasks', icon: ListX, show: docker },
    { id: 'monitors', label: 'Monitors', icon: Activity, show: true },
    { id: 'security', label: 'Security', icon: ShieldAlert, show: can('admin') },
  ].filter((t) => t.show);
  const list = useMemo(() => (data ?? []).filter((n) => tab === 'all' || n.event === tab), [data, tab]);
  const count = (id: string) => (data ?? []).filter((n) => n.id > seen && (id === 'all' || n.event === id)).length;
  // opening the page marks everything as read after a moment
  useEffect(() => { if (!data?.length) return; const t = setTimeout(() => setSeen(data[0].id), 1500); return () => clearTimeout(t); }, [data, setSeen]);

  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <div className="page-head">
        <div className="grow"><div className="label">Inbox</div><h1>Notifications</h1></div>
        <button className="btn" onClick={() => data?.length && setSeen(data[0].id)}><CheckCheck />Mark all read</button>
        <button className="btn" disabled={!data?.length} onClick={async () => {
          if (!(await dialog.confirm('Clear all notifications?', 'They disappear from your list. Other users still see theirs.', { confirm: 'Clear', danger: true }))) return;
          await api.del('/api/notifications'); reload(); revalidate('/api/notifications?limit=30').catch(() => {});
        }}><Trash2 />Clear all</button>
        <Link className="btn" to="/settings/notifications"><Settings2 />Channels</Link>
      </div>
      <div className="tabs">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            <t.icon />{t.label}{count(t.id) > 0 && <span className="pill solid" style={{ height: 18, padding: '0 7px' }}>{count(t.id)}</span>}
          </button>
        ))}
      </div>
      {tab === 'updates' && docker && <PendingUpdates />}
      {!data ? <div className="card card-body"><Skeleton lines={6} /></div> : list.length === 0 ? (
        <div className="card"><Empty icon={<Bell />}>Nothing here.</Empty></div>
      ) : (
        <div className="card stagger">
          {list.map((n) => (
            <button key={n.id} className={`note-row${n.id > seen ? ' unread' : ''}`} onClick={() => n.link && nav(n.link)} style={{ cursor: n.link ? 'pointer' : 'default' }}>
              <Dot state={DOT[n.level]} />
              <span className="grow" style={{ minWidth: 0 }}>
                <b>{tr(n.title)}</b>
                {n.body && <span className="note-body">{tr(n.body)}</span>}
              </span>
              <span className="dim" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }} title={dateTime(n.ts)}>{ago(n.ts)}</span>
              <span className="pill hide-sm">{tr(n.event)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What can be updated right now, straight from the update watcher. */
function PendingUpdates() {
  const { data } = useApi<{ stacks: Stack[] }>('/api/stacks');
  const stacks = (data?.stacks ?? []).filter((s) => s.updates > 0);
  if (!data || !stacks.length) return null;
  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <div className="card-head"><ArrowUpCircle width={16} style={{ color: 'var(--info)' }} /><h3 className="grow">Available now</h3><Link className="btn sm" to="/docker">Open stacks</Link></div>
      <div className="card-body row wrap" style={{ gap: 8 }}>
        {stacks.map((s) => (
          <Link key={s.name} to={`/docker/stacks/${s.name}`} className="pill update" style={{ height: 26 }}>
            {s.name} · {s.containers.filter((c) => c.update).map((c) => c.service ?? c.name).join(', ')}
          </Link>
        ))}
      </div>
    </div>
  );
}

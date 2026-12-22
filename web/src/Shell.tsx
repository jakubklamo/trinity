import { Backdrop } from './ui/Bits.tsx';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router';
import { Bell as BellIcon, Activity, CalendarClock, Archive, Server, Store, Globe, Plug, Network, Palette as PaletteIcon } from 'lucide-react';

/** Settings pages that have their own place in the sidebar. */
export const SIDEBAR_SETTINGS = /^\/settings\/(integrations|servers|appearance)(\/|$)/;
import { useSyncExternalStore } from 'react';
import { currentHost, setHost, subscribeHost } from './host.ts';
import { useLocalStorage } from './hooks.ts';
import { LayoutGrid, Boxes, Settings, LogOut, UserRound, Menu as MenuIcon, ChevronRight, Search, Layers, Plus, ShieldCheck } from 'lucide-react';
import { useAuth } from './auth.tsx';
import { useApi } from './hooks.ts';
import { Mark } from './ui/Logo.tsx';
import { tr } from './i18n.ts';
import Bell from './ui/Bell.tsx';
import { Avatar } from './ui/Avatar.tsx';
import { Menu, Dot } from './ui/Bits.tsx';
import type { Board, Stack } from './types.ts';

const LABELS: Record<string, string> = { apps: 'Apps', domains: 'Domains', images: 'Images', volumes: 'Volumes', networks: 'Networks', map: 'Network map', terminal: 'Terminal', automation: 'Automation', backups: 'Backups', monitor: 'Monitor', metrics: 'Metrics', 'status-pages': 'Status pages', docker: 'Docker', stacks: 'Stacks', containers: 'Containers', settings: 'Settings', board: 'Dashboard', new: 'New stack', compose: 'Compose', env: '.env', logs: 'Logs', snapshots: 'Snapshots', info: 'Details', stats: 'Usage', users: 'Users', system: 'System', limits: 'Limits', git: 'Git', ups: 'UPS', servers: 'Servers', sso: 'Single sign-on', smtp: 'SMTP', notifications: 'Notifications', appearance: 'Appearance', integrations: 'Integrations' };

function Crumbs() {
  const { pathname } = useLocation();
  const parts = pathname.split('/').filter(Boolean);
  if (!parts.length || parts[0] === 'board') return <div className="crumbs"><b>Dashboard</b></div>;
  const out: { to: string; label: string }[] = [];
  parts.forEach((p, i) => {
    if (p === 'stacks' || p === 'containers') return;
    const to = '/' + parts.slice(0, i + 1).join('/');
    out.push({ to, label: LABELS[p] ?? (parts[0] === 'monitor' && /^\d+$/.test(p) ? 'Details' : decodeURIComponent(p).slice(0, 40)) });
  });
  return (
    <nav className="crumbs ellipsis" aria-label="Breadcrumb">
      {out.map((c, i) => (
        <span key={c.to} className="row" style={{ gap: 8 }}>
          {i > 0 && <ChevronRight />}
          {i === out.length - 1 ? <b>{c.label}</b> : <Link to={c.to}>{c.label}</Link>}
        </span>
      ))}
    </nav>
  );
}

/** Ctrl/Cmd+K: jump anywhere. */
function Palette({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const { docker } = useAuth();
  const { data: stacks } = useApi<{ stacks: Stack[] }>(docker ? '/api/stacks' : null);
  const { data: boards } = useApi<Board[]>('/api/boards');
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const items = useMemo(() => {
    const all = [
      ...(boards ?? []).map((b) => ({ label: b.name, hint: 'Board', to: `/board/${b.id}`, icon: <LayoutGrid /> })),
      ...(stacks?.stacks ?? []).map((s) => ({ label: s.name, hint: `Stack · ${tr(s.status)}`, to: `/docker/stacks/${s.name}`, icon: <Dot state={s.status} /> })),
      ...(docker ? [{ label: 'Docker', hint: 'Page', to: '/docker', icon: <Boxes /> }, { label: 'New stack', hint: 'Action', to: '/docker/new', icon: <Plus /> }] : []),
      { label: 'Monitor', hint: 'Page', to: '/monitor', icon: <Activity /> },
      ...(docker ? [{ label: 'Automation', hint: 'Page', to: '/automation', icon: <CalendarClock /> }, { label: 'Backups', hint: 'Page', to: '/backups', icon: <Archive /> }] : []),
      { label: 'Metrics', hint: 'Monitor', to: '/monitor/metrics', icon: <Activity /> },
      { label: 'UPS and power', hint: 'Monitor', to: '/monitor/ups', icon: <Activity /> },
      { label: 'Status pages', hint: 'Monitor', to: '/monitor/status-pages', icon: <Activity /> },
      { label: 'Account & security', hint: 'Settings', to: '/settings', icon: <ShieldCheck /> },
      { label: 'Users', hint: 'Settings', to: '/settings/users', icon: <UserRound /> },
      { label: 'Notifications', hint: 'Settings', to: '/settings/notifications', icon: <Layers /> },
      { label: 'Integrations', hint: 'Settings', to: '/settings/integrations', icon: <Layers /> },
      { label: 'Appearance & themes', hint: 'Settings', to: '/settings/appearance', icon: <Layers /> },
    ];
    const s = q.toLowerCase();
    return all.filter((x) => !s || x.label.toLowerCase().includes(s) || x.hint.toLowerCase().includes(s)).slice(0, 12);
  }, [q, stacks, boards]);
  const go = (to: string) => { nav(to); onClose(); };
  return (
    <div className="overlay" style={{ alignItems: 'start', paddingTop: '14vh' }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={{ width: 'min(560px, 100%)' }}>
        <div className="search" style={{ padding: 10, borderBottom: '1px solid var(--line)' }}>
          <Search style={{ left: 22 }} />
          <input className="input" style={{ width: '100%', height: 40, border: 0, background: 'none', boxShadow: 'none' }} autoFocus placeholder="Jump to…" value={q}
            onChange={(e) => { setQ(e.target.value); setI(0); }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, items.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
              if (e.key === 'Enter' && items[i]) go(items[i].to);
            }} />
        </div>
        <div className="menu" style={{ position: 'static', border: 0, boxShadow: 'none', background: 'none', animation: 'none' }}>
          {items.map((x, k) => (
            <button key={x.to + k} onMouseEnter={() => setI(k)} onClick={() => go(x.to)} style={k === i ? { background: 'var(--bg-4)', color: 'var(--fg)' } : undefined}>
              {x.icon}<span className="grow">{x.label}</span><span className="dim" style={{ fontSize: 11 }}>{x.hint}</span>
            </button>
          ))}
          {!items.length && <div className="empty" style={{ padding: 20 }}>Nothing found</div>}
        </div>
      </div>
    </div>
  );
}

/**
 * The Docker servers right under Docker in the sidebar (only when there are remote ones): one click shows that
 * server's stacks. Past a handful of servers it folds into a picker.
 */
function HostPicker() {
  const { data } = useApi<{ hosts: { id: number; name: string }[] }>('/api/hosts');
  const host = useSyncExternalStore(subscribeHost, currentHost);
  const nav = useNavigate();
  const loc = useLocation();
  const list = [{ id: 'local', name: 'This server' }, ...(data?.hosts ?? []).map((h) => ({ id: String(h.id), name: h.name }))];
  // a removed server must not stay picked: every Docker page would wait for it
  useEffect(() => { if (data && !list.some((h) => h.id === host)) setHost('local'); }, [data, host]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data?.hosts.length) return null;
  const pick = (id: string) => { setHost(id); if (!/^\/(automation|backups|monitor\/metrics)/.test(loc.pathname)) nav('/docker'); };
  const onServerPage = /^\/docker(\/(stacks|containers|images|volumes|networks|map|logs|system|new)|\/?$)/.test(loc.pathname);
  if (list.length > 6) return (
    <div className="host-picker">
      <Server width={13} />
      <select value={host} onChange={(e) => pick(e.target.value)} aria-label="Docker server">
        {list.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
      </select>
    </div>
  );
  return (
    <div className="host-list" role="list" aria-label="Docker servers">
      {list.map((h) => (
        <button key={h.id} role="listitem" className={h.id === host ? (onServerPage ? 'active' : 'picked') : ''} onClick={() => pick(h.id)} title={h.id === host ? 'Picked for the Docker pages' : `Show ${h.name}`}>
          <Server width={12} /><span className="ellipsis">{h.name}</span>
        </button>
      ))}
    </div>
  );
}

/** Docker opens every server at once when there are remote ones, otherwise this server's stacks. */
function DockerLink() {
  const { data } = useApi<{ hosts: unknown[] }>('/api/hosts');
  const loc = useLocation();
  return <NavLink to={data?.hosts.length ? '/docker/servers' : '/docker'} className={() => (loc.pathname.startsWith('/docker') ? 'active' : '')}><Boxes />Docker</NavLink>;
}

/** Version and author under the account chip. */
function Credits() {
  const { data } = useApi<{ version: string; latest: { version: string; url: string } | null }>('/api/release');
  const { can } = useAuth();
  if (data?.latest && can('admin')) return <div className="credits"><a className="new" href={data.latest.url} target="_blank" rel="noreferrer">v{data.version} · version {data.latest.version} is out</a></div>;
  return (
    <div className="credits">
      <a href="https://github.com/jakubklamo/trinity/releases" target="_blank" rel="noreferrer">v{data?.version ?? '…'}</a>
      <span>·</span>
      <span>made by <a href="https://github.com/jakubklamo" target="_blank" rel="noreferrer">jakubklamo</a></span>
    </div>
  );
}

function NotificationsLink() {
  const { data } = useApi<{ id: number }[]>('/api/notifications?limit=30');
  const [seen] = useLocalStorage('trinity.notifications.seen', 0);
  const unread = (data ?? []).filter((n) => n.id > seen).length;
  return <NavLink to="/notifications"><BellIcon />Notifications{unread > 0 && <span className="count">{unread > 9 ? '9+' : unread}</span>}</NavLink>;
}

import { MaintenanceChip } from './ui/Maintenance.tsx';

export default function Shell({ children }: { children: ReactNode }) {
  const { me, logout, docker, can } = useAuth();
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const loc = useLocation();
  const side = useRef<HTMLElement>(null);
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const u = me!.user;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <div className="shell">
      <Backdrop />
      <aside ref={side} className={`sidebar${open ? ' open' : ''}`}>
        <Link to="/" className="brand"><Mark size={30} live /><div><b>TRINITY</b><small>homelab control</small></div></Link>
        <nav className="nav col" style={{ gap: 2 }}>
          <NavLink to="/" end className={({ isActive }) => (isActive || loc.pathname.startsWith('/board') ? 'active' : '')}><LayoutGrid />Dashboard</NavLink>
          {docker && <DockerLink />}
          {docker && <HostPicker />}
          {docker && <NavLink to="/apps"><Store />Apps</NavLink>}
          {docker && <NavLink to="/domains"><Globe />Domains</NavLink>}
          <NavLink to="/monitor"><Activity />Monitor</NavLink>
          {docker && <NavLink to="/automation"><CalendarClock />Automation</NavLink>}
          {docker && <NavLink to="/backups"><Archive />Backups</NavLink>}
          <NotificationsLink />
        </nav>
        <div className="nav-group label">System</div>
        <nav className="nav col" style={{ gap: 2 }}>
          {can('admin') && <NavLink to="/settings/integrations"><Plug />Integrations</NavLink>}
          {can('admin') && <NavLink to="/settings/servers"><Network />Servers</NavLink>}
          <NavLink to="/settings/appearance"><PaletteIcon />Appearance</NavLink>
          <NavLink to="/settings" className={() => (/^\/settings(\/|$)/.test(loc.pathname) && !SIDEBAR_SETTINGS.test(loc.pathname) ? 'active' : '')}><Settings />Settings</NavLink>
        </nav>
        <div className="spacer" />
        <button className="btn ghost block" style={{ justifyContent: 'flex-start', color: 'var(--fg-3)' }} onClick={() => setPalette(true)}>
          <Search />Search<span className="kbd" style={{ marginLeft: 'auto' }}>{isMac ? '⌘' : 'Ctrl'} K</span>
        </button>
        <Menu up left trigger={(t) => (
          <button className="userchip" onClick={t} style={{ width: '100%', cursor: 'pointer', textAlign: 'left' }}>
            <Avatar user={u} />
            <span className="grow" style={{ minWidth: 0 }}><span className="ellipsis" style={{ display: 'block' }}>{u.username}</span><span className="label" style={{ fontSize: 9.5 }}>{u.role}</span></span>
            <Layers width={14} className="dim" />
          </button>
        )}>
          <Link to="/settings"><UserRound />Account & security</Link>
          <div className="sep" />
          <button onClick={logout}><LogOut />Sign out</button>
        </Menu>
        <Credits />
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon menu-toggle" onClick={() => setOpen((o) => !o)} aria-label="Menu"><MenuIcon /></button>
          <Crumbs />
          <span className="spacer" />
          <MaintenanceChip />
          <Bell />
        </header>
        {children}
      </div>
      {open && <div className="overlay" style={{ zIndex: 15, background: 'rgba(0,0,0,.5)' }} onClick={() => setOpen(false)} />}
      {palette && <Palette onClose={() => setPalette(false)} />}
    </div>
  );
}

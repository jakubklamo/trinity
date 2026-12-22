import { Backdrop } from './ui/Bits.tsx';
import { lazy, Suspense, useEffect, useSyncExternalStore, useRef } from 'react';
import { hostEpoch, subscribeHost } from './host.ts';
import { Routes, Route, Navigate, useLocation } from 'react-router';
import { useAuth } from './auth.tsx';
import { hideSplash } from './splash.ts';
import { api } from './api.ts';
import { currentTheme, setTheme, THEMES, type ThemeId } from './theme.ts';
import Shell from './Shell.tsx';
import Login from './pages/auth/Login.tsx';
import Onboarding from './pages/auth/Onboarding.tsx';

const Dashboard = lazy(() => import('./pages/dashboard/Dashboard.tsx'));
const Wall = lazy(() => import('./pages/dashboard/Wall.tsx'));
const Stacks = lazy(() => import('./pages/docker/Stacks.tsx'));
const StackPage = lazy(() => import('./pages/docker/StackPage.tsx'));
const ContainerPage = lazy(() => import('./pages/docker/ContainerPage.tsx'));
const NewStack = lazy(() => import('./pages/docker/NewStack.tsx'));
const Settings = lazy(() => import('./pages/settings/Settings.tsx'));
const NotificationsPage = lazy(() => import('./pages/Notifications.tsx'));
const MonitorPage = lazy(() => import('./pages/monitor/Monitor.tsx'));
const Automation = lazy(() => import('./pages/automation/Automation.tsx'));
const Backups = lazy(() => import('./pages/automation/Backups.tsx'));
const Resources = lazy(() => import('./pages/docker/Resources.tsx'));
const AppsPage = lazy(() => import('./pages/docker/QuickPages.tsx').then((m) => ({ default: m.AppsPage })));
const DomainsPage = lazy(() => import('./pages/docker/QuickPages.tsx').then((m) => ({ default: m.DomainsPage })));
const StatusPublic = lazy(() => import('./pages/monitor/StatusPublic.tsx'));

function PageFallback() {
  return (
    <div className="page">
      <div className="sk title" style={{ marginBottom: 24 }} />
      <div className="grid auto">{[0, 1, 2].map((i) => <div key={i} className="sk block" />)}</div>
    </div>
  );
}

export default function App() {
  const { me, ready, docker } = useAuth();
  const epoch = useSyncExternalStore(subscribeHost, hostEpoch);
  const loc = useLocation();
  useEffect(() => { if (ready) hideSplash(); }, [ready]);
  // the theme follows the account across devices
  const uid = me?.user.id;
  useEffect(() => {
    if (!uid) return;
    api.get<{ theme?: string }>('/api/account/prefs').then((p) => {
      if (p.theme && p.theme !== currentTheme() && THEMES.some((t) => t.id === p.theme)) setTheme(p.theme as ThemeId, false);
    }).catch(() => {});
  }, [uid]);
  // a new page fades in; the same page on another server just swaps its content (no flash)
  const pagePath = loc.pathname.split('/').slice(0, 4).join('/');
  const pageKey = `${epoch}:${pagePath}`;
  const pageClass = useRef({ key: pageKey, path: pagePath, cls: 'enter' });
  if (pageClass.current.key !== pageKey) pageClass.current = { key: pageKey, path: pagePath, cls: pageClass.current.path === pagePath ? 'host-switch' : 'enter' };
  // public status pages need no account
  if (loc.pathname.startsWith('/status/')) {
    hideSplash();
    return <><Backdrop /><Suspense fallback={null}><Routes><Route path="/status/:slug" element={<StatusPublic />} /></Routes></Suspense></>;
  }
  if (!ready) return null;
  if (!me) return <><Backdrop /><Login /></>;
  if (me.setup.changePassword || me.setup.enrollMfa) return <><Backdrop /><Onboarding /></>;
  if (loc.pathname === '/wall') return <><Backdrop /><Suspense fallback={null}><Wall /></Suspense></>;
  return (
    <Shell>
      <Suspense fallback={<PageFallback />}>
        <div key={pageKey} className={pageClass.current.cls}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/board/:id" element={<Dashboard />} />
            {docker && <Route path="/docker" element={<Stacks />} />}
            {docker && <Route path="/automation" element={<Automation />} />}
            {docker && <Route path="/backups" element={<Backups />} />}
            {docker && <Route path="/apps" element={<AppsPage />} />}
            {docker && <Route path="/domains" element={<DomainsPage />} />}
            {docker && <Route path="/docker/apps" element={<Navigate to="/apps" replace />} />}
            {docker && <Route path="/docker/domains" element={<Navigate to="/domains" replace />} />}
            {docker && <Route path="/docker/new" element={<NewStack />} />}
            {docker && <Route path="/docker/:tab" element={<Resources />} />}
            {docker && <Route path="/docker/stacks/:name/*" element={<StackPage />} />}
            {docker && <Route path="/docker/containers/:id/*" element={<ContainerPage />} />}
            <Route path="/settings/*" element={<Settings />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/monitor/*" element={<MonitorPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </Suspense>
    </Shell>
  );
}


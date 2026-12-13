import { lazy, Suspense } from 'react';

const AppsView = lazy(() => import('./Apps.tsx'));
const DomainsView = lazy(() => import('./Domains.tsx'));
const fallback = <div className="sk block" style={{ height: 400 }} />;

export function AppsPage() {
  return (
    <div className="page">
      <div className="page-head"><div className="grow"><div className="label">Docker</div><h1>Apps</h1><p>Ready-made stacks: pick one, fill in a few values, deploy to the server chosen in the sidebar.</p></div></div>
      <div className="fade-in"><Suspense fallback={fallback}><AppsView /></Suspense></div>
    </div>
  );
}

export function DomainsPage() {
  return (
    <div className="page">
      <div className="page-head"><div className="grow"><div className="label">Network</div><h1>Domains</h1><p>Proxy hosts, certificates and local DNS records for your services.</p></div></div>
      <div className="fade-in"><Suspense fallback={fallback}><DomainsView /></Suspense></div>
    </div>
  );
}

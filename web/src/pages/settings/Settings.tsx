import { NavLink, useParams } from 'react-router';
import { ShieldCheck, Users as UsersIcon, Server, Palette, Bell, Plug, Mail, Network, Fingerprint } from 'lucide-react';
import { useAuth } from '../../auth.tsx';
import Account from './Account.tsx';
import Users from './Users.tsx';
import System from './System.tsx';
import Appearance from './Appearance.tsx';
import Notifications from './Notifications.tsx';
import Integrations from './Integrations.tsx';
import SmtpSettings from './Smtp.tsx';
import Servers from './Servers.tsx';
import Sso from './Sso.tsx';

const TABS = [
  { id: 'account', label: 'Account', title: 'Account & security', icon: ShieldCheck },
  { id: 'appearance', label: 'Appearance', title: 'Appearance', icon: Palette },
  { id: 'notifications', label: 'Notifications', title: 'Notifications', icon: Bell },
  { id: 'servers', label: 'Servers', title: 'Docker servers', icon: Network, admin: true },
  { id: 'integrations', label: 'Integrations', title: 'Integrations', icon: Plug, admin: true },
  { id: 'smtp', label: 'SMTP', title: 'SMTP (email)', icon: Mail, admin: true },
  { id: 'users', label: 'Users', title: 'Users', icon: UsersIcon, admin: true },
  { id: 'sso', label: 'SSO', title: 'Single sign-on', icon: Fingerprint, admin: true },
  { id: 'system', label: 'System', title: 'System', icon: Server },
];

export default function Settings() {
  const tab = (useParams()['*'] ?? '').split('/')[0] || 'account';
  const { can } = useAuth();
  const tabs = TABS.filter((t) => !t.admin || can('admin'));
  const cur = tabs.find((t) => t.id === tab) ?? tabs[0];
  // integrations, servers and appearance live in the sidebar; the tab bar keeps the rest
  const bar = tabs.filter((t) => !['integrations', 'servers', 'appearance'].includes(t.id));
  const own = !bar.includes(cur);
  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <div className="page-head"><div className="grow"><div className="label">{own ? 'System' : 'Settings'}</div><h1>{cur.title}</h1></div></div>
      {!own && <div className="tabs">
        {bar.map((t) => <NavLink key={t.id} to={t.id === 'account' ? '/settings' : `/settings/${t.id}`} end className={cur.id === t.id ? 'active' : ''}><t.icon />{t.label}</NavLink>)}
      </div>}
      <div key={cur.id} className="fade-in">
        {cur.id === 'account' && <Account />}
        {cur.id === 'appearance' && <Appearance />}
        {cur.id === 'notifications' && <Notifications />}
        {cur.id === 'integrations' && <Integrations />}
        {cur.id === 'smtp' && <SmtpSettings />}
        {cur.id === 'servers' && <Servers />}
        {cur.id === 'sso' && <Sso />}
        {cur.id === 'users' && <Users />}
        {cur.id === 'system' && <System />}
      </div>
    </div>
  );
}

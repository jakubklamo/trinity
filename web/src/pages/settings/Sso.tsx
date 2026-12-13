import { useEffect, useState } from 'react';
import { Fingerprint, Copy } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useToast } from '../../ui/Feedback.tsx';
import { AsyncButton, Skeleton, Switch } from '../../ui/Bits.tsx';

interface Oidc { enabled: boolean; issuer: string; clientId: string; clientSecret: string; label: string; autoCreate: boolean; defaultRole: 'viewer' | 'operator' | 'admin'; dockerAccess: boolean; groupsClaim: string; adminGroup: string; operatorGroup: string }
const EMPTY: Oidc = { enabled: true, issuer: 'https://', clientId: '', clientSecret: '', label: 'Single sign-on', autoCreate: false, defaultRole: 'viewer', dockerAccess: false, groupsClaim: 'groups', adminGroup: '', operatorGroup: '' };

/** OpenID Connect sign-in (Authentik, Authelia, Pocket ID, Keycloak…). */
export default function Sso() {
  const { data, reload } = useApi<Oidc | null>('/api/auth/oidc/settings');
  const { data: uri } = useApi<{ redirectUri: string }>('/api/auth/oidc/redirect-uri');
  const toast = useToast();
  const [f, setF] = useState<Oidc | null>(null);
  useEffect(() => { if (data !== undefined) setF(data ?? EMPTY); }, [data]);
  if (!f) return <div className="card card-body"><Skeleton lines={6} /></div>;
  const set = (p: Partial<Oidc>) => setF({ ...f, ...p });
  return (
    <div className="col" style={{ gap: 18 }}>
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>Sign in through your identity provider (Authentik, Authelia, Pocket ID, Keycloak, Zitadel, Google…). Password sign-in keeps working. Trinity's own two-factor still applies to accounts that have it, and admins must set it up.</p>
      <div className="card">
        <div className="card-head"><Fingerprint width={16} /><h3 className="grow">OpenID Connect</h3><Switch on={f.enabled} onChange={(v) => set({ enabled: v })} label="On" /></div>
        <div className="card-body col" style={{ gap: 14 }}>
          <div className="note-box row wrap" style={{ gap: 8, fontSize: 12.5 }}>
            <span>Redirect URI to enter at the provider:</span><b className="mono">{uri?.redirectUri ?? '…'}</b>
            <button className="btn sm ghost icon" title="Copy" onClick={() => { navigator.clipboard?.writeText(uri?.redirectUri ?? ''); toast.ok('Copied'); }}><Copy /></button>
            <span className="dim">Behind a reverse proxy, set the public URL in Settings → Notifications so this uses your domain.</span>
          </div>
          <div className="grid cols-2">
            <label className="field"><span>Issuer URL</span><input className="input mono" placeholder="https://auth.example.com/application/o/trinity/" value={f.issuer} onChange={(e) => set({ issuer: e.target.value.trim() })} /></label>
            <label className="field"><span>Button text</span><input className="input" value={f.label} onChange={(e) => set({ label: e.target.value })} /></label>
            <label className="field"><span>Client ID</span><input className="input mono" value={f.clientId} onChange={(e) => set({ clientId: e.target.value.trim() })} /></label>
            <label className="field"><span>Client secret</span><input className="input mono" type="password" value={f.clientSecret} onChange={(e) => set({ clientSecret: e.target.value })} autoComplete="off" /></label>
          </div>
          <Switch on={f.autoCreate} onChange={(v) => set({ autoCreate: v })} label="Create accounts for new people (otherwise each user connects SSO from their own Account settings)" />
          {f.autoCreate && <div className="grid cols-2">
            <label className="field"><span>Role for new accounts</span><select className="input" value={f.defaultRole} onChange={(e) => set({ defaultRole: e.target.value as Oidc['defaultRole'] })}><option value="viewer">viewer</option><option value="operator">operator</option></select></label>
            <div className="field"><span>&nbsp;</span><Switch on={f.dockerAccess} onChange={(v) => set({ dockerAccess: v })} label="Viewers get Docker access" /></div>
          </div>}
          <div className="grid cols-3">
            <label className="field"><span>Groups claim</span><input className="input mono" value={f.groupsClaim} onChange={(e) => set({ groupsClaim: e.target.value })} /></label>
            <label className="field"><span>Group → admin</span><input className="input mono" placeholder="optional" value={f.adminGroup} onChange={(e) => set({ adminGroup: e.target.value })} /></label>
            <label className="field"><span>Group → operator</span><input className="input mono" placeholder="optional" value={f.operatorGroup} onChange={(e) => set({ operatorGroup: e.target.value })} /></label>
          </div>
          <small className="dim">With groups set, roles follow the provider at each sign-in. The first admin (owner) is never changed by single sign-on.</small>
          <div><AsyncButton className="btn primary" disabled={!f.clientId || f.issuer.length < 10} onClick={async () => { try { await api.put('/api/auth/oidc/settings', f); toast.ok('Saved, the provider answered'); reload(); } catch (e) { toast.error(e); } }}>Save</AsyncButton></div>
        </div>
      </div>
    </div>
  );
}

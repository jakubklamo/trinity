import { useEffect, useState, type FormEvent } from 'react';
import { tr } from '../../i18n.ts';
import { KeyRound, Smartphone, Trash2, Plus, Monitor, LifeBuoy, Fingerprint } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Skeleton } from '../../ui/Bits.tsx';
import { ago } from '../../format.ts';
import { TotpSetup, PasskeyAdd, RecoveryCodes, PasskeyHint, passkeysUsable } from '../auth/Mfa.tsx';
import { Avatar } from '../../ui/Avatar.tsx';
import { Camera } from 'lucide-react';

export default function Account() {
  const { me, refresh, confirmed } = useAuth();
  const u = me!.user;
  const toast = useToast();
  const dialog = useDialog();
  const { data: passkeys, reload: reloadPk } = useApi<{ id: string; name: string; createdAt: number; lastUsedAt: number | null }[]>('/api/account/passkeys');
  const { data: sessions, reload: reloadSessions } = useApi<{ id: string; current: boolean; createdAt: number; lastSeenAt: number; ip: string; userAgent: string }[]>('/api/account/sessions');
  const [modal, setModal] = useState<'totp' | 'passkey' | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const mfaCount = (u.mfa.totp ? 1 : 0) + u.mfa.passkeys;
  const lastFactor = u.mfa.required && mfaCount <= 1;

  const done = (c?: string[]) => { setModal(null); if (c) setCodes(c); refresh(); reloadPk(); toast.ok('Two-factor method added'); };

  return (
    <div className="col" style={{ gap: 18 }}>
      <div className="grid cols-2">
        <UsernameCard />
        <PasswordCard />
      </div>

      <div className="card">
        <div className="card-head"><KeyRound width={16} /><h3 className="grow">Two-factor authentication</h3>
          <span className={`pill${mfaCount ? ' solid' : ''}`}>{tr(mfaCount ? 'enabled' : u.mfa.required ? 'required' : 'off')}</span>
        </div>
        <div className="card-body col" style={{ gap: 14 }}>
          {u.mfa.required && <div className="dim" style={{ fontSize: 13 }}>Two-factor is mandatory for your account; the last method cannot be removed.</div>}
          <PasskeyHint />
          <div className="row wrap" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
            <span className="row"><Smartphone width={18} /><span><b style={{ fontWeight: 500 }}>Authenticator app</b><div className="dim" style={{ fontSize: 12 }}>{u.mfa.totp ? 'Enabled' : 'Not set up'}</div></span></span>
            {u.mfa.totp
              ? <AsyncButton className="btn sm danger" disabled={lastFactor} title={lastFactor ? 'Add a passkey first' : undefined} onClick={async () => {
                  if (!(await dialog.confirm('Remove authenticator app?', 'Codes from your app will stop working.', { confirm: 'Remove', danger: true }))) return;
                  try { await confirmed(() => api.del('/api/account/totp')); refresh(); } catch (e) { toast.error(e); }
                }}><Trash2 />Remove</AsyncButton>
              : <button className="btn sm" onClick={() => setModal('totp')}><Plus />Set up</button>}
          </div>
          <hr className="divider" style={{ margin: 0 }} />
          <div className="row wrap" style={{ justifyContent: 'space-between' }}>
            <span className="row"><KeyRound width={18} /><span><b style={{ fontWeight: 500 }}>Passkeys</b><div className="dim" style={{ fontSize: 12 }}>Sign in with fingerprint, face or security key - no password needed</div></span></span>
            <button className="btn sm" disabled={!passkeysUsable()} onClick={() => setModal('passkey')}><Plus />Add passkey</button>
          </div>
          {!passkeys ? <Skeleton lines={2} /> : passkeys.length > 0 && (
            <table className="table"><tbody>{passkeys.map((p) => (
              <tr key={p.id}>
                <td><b style={{ fontWeight: 500 }}>{p.name}</b></td>
                <td className="dim">added {ago(p.createdAt)}</td>
                <td className="dim hide-sm">{p.lastUsedAt ? `used ${ago(p.lastUsedAt)}` : 'never used'}</td>
                <td className="actions"><AsyncButton className="btn sm ghost icon" disabled={lastFactor && !u.mfa.totp} onClick={async () => {
                  if (!(await dialog.confirm(`Remove passkey “${p.name}”?`, undefined, { confirm: 'Remove', danger: true }))) return;
                  try { await confirmed(() => api.del(`/api/account/passkeys/${encodeURIComponent(p.id)}`)); reloadPk(); refresh(); } catch (e) { toast.error(e); }
                }}><Trash2 /></AsyncButton></td>
              </tr>
            ))}</tbody></table>
          )}
          {mfaCount > 0 && (
            <>
              <hr className="divider" style={{ margin: 0 }} />
              <div className="row wrap" style={{ justifyContent: 'space-between' }}>
                <span className="row"><LifeBuoy width={18} /><span><b style={{ fontWeight: 500 }}>Recovery codes</b><div className="dim" style={{ fontSize: 12 }}>One-time codes for when you lose your device</div></span></span>
                <AsyncButton className="btn sm" onClick={async () => {
                  if (!(await dialog.confirm('Generate new recovery codes?', 'Your old codes stop working.', { confirm: 'Generate' }))) return;
                  try { const r = await confirmed(() => api.post<{ recoveryCodes: string[] }>('/api/account/recovery-codes')); if (r) setCodes(r.recoveryCodes); } catch (e) { toast.error(e); }
                }}>Regenerate</AsyncButton>
              </div>
            </>
          )}
        </div>
      </div>

      <SsoCard />

      <div className="card">
        <div className="card-head"><Monitor width={16} /><h3 className="grow">Active sessions</h3></div>
        {!sessions ? <div className="card-body"><Skeleton lines={2} /></div> : (
          <div style={{ overflowX: 'auto' }}><table className="table"><tbody>{sessions.map((s) => (
            <tr key={s.id}>
              <td><span className="ellipsis" style={{ display: 'block', maxWidth: 380 }}>{browserName(s.userAgent)}</span><div className="dim mono" style={{ fontSize: 11 }}>{s.ip}</div></td>
              <td className="dim">{s.current ? <span className="pill solid">this device</span> : `active ${ago(s.lastSeenAt)}`}</td>
              <td className="actions">{!s.current && <AsyncButton className="btn sm" onClick={async () => { await api.del(`/api/account/sessions/${s.id}`); reloadSessions(); }}>Sign out</AsyncButton>}</td>
            </tr>
          ))}</tbody></table></div>
        )}
      </div>

      {modal === 'totp' && <Modal title="Authenticator app" onClose={() => setModal(null)}><TotpSetup onDone={done} /></Modal>}
      {modal === 'passkey' && <Modal title="Add passkey" onClose={() => setModal(null)}><PasskeyAdd onDone={done} /></Modal>}
      {codes && <Modal title="Recovery codes" onClose={() => setCodes(null)}><RecoveryCodes codes={codes} onDone={() => setCodes(null)} /></Modal>}
    </div>
  );
}



function browserName(ua: string) {
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${b}${os ? ` on ${os}` : ''}`;
}

function UsernameCard() {
  const { me, refresh } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(me!.user.username);
  return (
    <div className="card card-body col" style={{ gap: 14 }}>
      <div className="label">Profile</div>
      <div className="row">
        <label className="avatar-edit" title="Change profile picture">
          <Avatar user={me!.user} size={56} />
          <span className="avatar-cam"><Camera width={14} /></span>
          <input type="file" accept="image/*" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try { await api.post('/api/account/avatar', { image: await squareImage(f, 256) }); await refresh(); toast.ok('Profile picture updated'); } catch (err) { toast.error(err); }
          }} />
        </label>
        <div className="grow"><b style={{ fontWeight: 500 }}>{me!.user.username}</b><div className="dim" style={{ fontSize: 12 }}>{me!.user.role}{me!.user.envAccess ? ' · .env access' : ''}{me!.user.dockerAccess ? '' : ' · dashboard only'}</div></div>
        {me!.user.avatar && <button className="btn ghost sm" onClick={async () => { await api.del('/api/account/avatar'); refresh(); }}>Remove picture</button>}
      </div>
      <label className="field"><span>Username</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <AsyncButton className="btn" disabled={name === me!.user.username || name.length < 3} onClick={async () => {
        try { await api.post('/api/account/username', { username: name }); await refresh(); toast.ok('Username changed'); } catch (e) { toast.error(e); }
      }}>Rename</AsyncButton>
    </div>
  );
}

function PasswordCard() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) return toast.error('The new passwords do not match.');
    try { await api.post('/api/account/password', { current, next }); toast.ok('Password changed. Other sessions were signed out.'); setCurrent(''); setNext(''); setAgain(''); } catch (err) { toast.error(err); }
  };
  return (
    <form className="card card-body col" style={{ gap: 12 }} onSubmit={submit}>
      <div className="label">Password</div>
      <label className="field"><span>Current password</span><input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label className="field"><span>New password</span><input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
      <label className="field"><span>Repeat new password</span><input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
      <button className="btn" disabled={!current || next.length < 10}>Change password</button>
    </form>
  );
}

/** Centre-crops and scales an image file in the browser, returns a small WebP data URL. */
function squareImage(file: File, size: number) {
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(img.src);
      const webp = c.toDataURL('image/webp', 0.85);
      resolve(webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('That file is not an image'));
    img.src = URL.createObjectURL(file);
  });
}

/** Connect this account to the single sign-on provider (only shown when an admin set one up). */
function SsoCard() {
  const { me, refresh, elevate } = useAuth();
  const { data } = useApi<{ enabled: boolean; label: string }>('/api/auth/oidc');
  const toast = useToast();
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get('sso') === 'linked') { toast.ok('Single sign-on connected'); refresh(); history.replaceState(null, '', location.pathname); }
    if (q.get('sso_error')) { toast.error(q.get('sso_error')!); history.replaceState(null, '', location.pathname); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data?.enabled) return null;
  return (
    <div className="card">
      <div className="card-head"><Fingerprint width={16} /><h3 className="grow">Single sign-on</h3></div>
      <div className="card-body row wrap" style={{ gap: 12 }}>
        <span className="grow dim" style={{ fontSize: 13 }}>{me!.user.sso ? `Connected: you can sign in with ${data.label}.` : `Connect ${data.label} to sign in with it.`}</span>
        {me!.user.sso
          ? <AsyncButton className="btn" onClick={async () => { await api.del('/api/auth/oidc/link'); await refresh(); toast.ok('Disconnected'); }}>Disconnect</AsyncButton>
          : <AsyncButton className="btn primary" onClick={async () => { if (await elevate()) location.href = '/api/auth/oidc/start?link=1'; }}>Connect</AsyncButton>}
      </div>
    </div>
  );
}

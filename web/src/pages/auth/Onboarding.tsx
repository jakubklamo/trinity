import { useState, type FormEvent } from 'react';
import { KeyRound, Smartphone, LogOut } from 'lucide-react';
import { api } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { Spinner } from '../../ui/Bits.tsx';
import { AuthFrame } from './Login.tsx';
import { TotpSetup, PasskeyAdd, RecoveryCodes, PasskeyHint, passkeysUsable } from './Mfa.tsx';

/** Forced first-run flow: new password, then (for admins / when required) a second factor. */
export default function Onboarding() {
  const { me, refresh, logout } = useAuth();
  const [mfa, setMfa] = useState<'choose' | 'totp' | 'passkey'>('choose');
  const [codes, setCodes] = useState<string[] | null>(null);
  const setup = me!.setup;
  const total = 1 + (me!.user.mfa.required ? 1 : 0);
  const at = setup.changePassword ? 0 : 1;

  return (
    <AuthFrame>
      {total > 1 && <div className="steps">{Array.from({ length: total }, (_, i) => <i key={i} className={i <= at ? 'on' : ''} />)}</div>}
      {codes ? (
        <>
          <h2>Recovery codes</h2><p className="sub">Last step</p>
          <RecoveryCodes codes={codes} onDone={() => { setCodes(null); refresh(); }} />
        </>
      ) : setup.changePassword ? (
        <PasswordStep />
      ) : (
        <>
          <h2>Secure your account</h2>
          <p className="sub">{me!.user.role === 'admin' ? 'Two-factor authentication is required for administrators.' : 'Two-factor authentication is required.'}</p>
          {mfa === 'choose' && (
            <div className="col" style={{ gap: 12 }}>
              <PasskeyHint />
              <div className="choice">
                <button disabled={!passkeysUsable()} style={!passkeysUsable() ? { opacity: .45, cursor: 'not-allowed' } : undefined} onClick={() => setMfa('passkey')}>
                  <KeyRound /><div><b>Passkey</b><small>Fingerprint, face, PIN or security key</small></div>
                </button>
                <button onClick={() => setMfa('totp')}><Smartphone /><div><b>Authenticator app</b><small>6-digit codes (TOTP)</small></div></button>
              </div>
            </div>
          )}
          {mfa === 'totp' && <TotpSetup onCancel={() => setMfa('choose')} onDone={(c) => (c ? setCodes(c) : refresh())} />}
          {mfa === 'passkey' && <PasskeyAdd onCancel={() => setMfa('choose')} onDone={(c) => (c ? setCodes(c) : refresh())} />}
        </>
      )}
      <button className="btn ghost sm" style={{ margin: '18px auto 0', display: 'flex' }} onClick={logout}><LogOut />Sign out</button>
    </AuthFrame>
  );
}

function PasswordStep() {
  const { me, refresh } = useAuth();
  const [username, setUsername] = useState(me!.user.username);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) return setErr('The new passwords do not match.');
    setBusy(true); setErr('');
    try {
      if (username !== me!.user.username) await api.post('/api/account/username', { username });
      await api.post('/api/account/password', { current, next });
      await refresh();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <h2>Welcome to Trinity</h2>
      <p className="sub">Replace the temporary password{me!.user.role === 'admin' ? ' and pick your admin name' : ''}.</p>
      <form className="col" style={{ gap: 12 }} onSubmit={submit}>
        <label className="field"><span>Username</span><input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label className="field"><span>Temporary password</span><input className="input" type="password" autoComplete="current-password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
        <label className="field"><span>New password</span><input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /><small>At least 10 characters.</small></label>
        <label className="field"><span>Repeat new password</span><input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
        {err && <div className="error-box">{err}</div>}
        <button className="btn primary lg block" disabled={busy || !current || next.length < 10}>{busy && <Spinner />}Continue</button>
      </form>
    </>
  );
}

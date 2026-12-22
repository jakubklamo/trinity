import { useEffect, useState, type FormEvent } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { KeyRound, ArrowRight, Smartphone, LifeBuoy, Fingerprint } from 'lucide-react';
import { api } from '../../api.ts';
import LangPicker from '../../ui/LangPicker.tsx';
import { tr } from '../../i18n.ts';
import { useAuth } from '../../auth.tsx';
import { Mark } from '../../ui/Logo.tsx';
import { Spinner } from '../../ui/Bits.tsx';
import { passkeysUsable } from './Mfa.tsx';

type Methods = { totp: boolean; passkey: boolean; recovery: boolean };
type Opts = Parameters<typeof startAuthentication>[0]['optionsJSON'];

export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="card auth-card ticks enter">
        <div className="logo"><Mark size={64} live /><b>TRINITY</b></div>
        {children}
        <LangPicker small />
      </div>
    </div>
  );
}

export default function Login() {
  const { refresh } = useAuth();
  const [step, setStep] = useState<'password' | 'mfa'>('password');
  const [methods, setMethods] = useState<Methods | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sso, setSso] = useState<{ enabled: boolean; label: string } | null>(null);
  // back from the identity provider: an error to show, or Trinity's own second factor to ask for
  useEffect(() => {
    api.get<{ enabled: boolean; label: string }>('/api/auth/oidc').then(setSso).catch(() => {});
    const q = new URLSearchParams(location.search);
    const e = q.get('sso_error');
    if (e) setErr(tr(e));
    if (q.get('sso') === 'mfa') api.get<Methods>('/api/auth/mfa/methods').then((m) => { setMethods(m); setStep('mfa'); setRecovery(!m.totp && !m.passkey); }).catch(() => {});
    if (e || q.get('sso')) history.replaceState(null, '', '/');
  }, []);

  const wrap = async (fn: () => Promise<void>) => {
    setBusy(true); setErr('');
    try { await fn(); } catch (e) {
      const m = (e as Error).message;
      setErr(/NotAllowed|cancel|abort/i.test((e as Error).name + m) ? 'The passkey prompt was cancelled.' : m);
    } finally { setBusy(false); }
  };

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    wrap(async () => {
      const r = await api.post<{ state: 'ok' | 'mfa'; methods?: Methods }>('/api/auth/login', { username, password });
      if (r.state === 'ok') { await refresh(); return; }
      setMethods(r.methods!); setStep('mfa'); setRecovery(!r.methods!.totp && !r.methods!.passkey);
    });
  };
  const submitCode = (c = code) => wrap(async () => {
    try { await api.post('/api/auth/mfa/totp', { code: c }); await refresh(); } catch (e) { setCode(''); throw e; }
  });
  const passkeySecond = () => wrap(async () => {
    const { flowId, options } = await api.post<{ flowId: string; options: Opts }>('/api/auth/mfa/passkey/options');
    const response = await startAuthentication({ optionsJSON: options });
    await api.post('/api/auth/mfa/passkey/verify', { flowId, response });
    await refresh();
  });
  const passkeyLogin = () => wrap(async () => {
    const { flowId, options } = await api.post<{ flowId: string; options: Opts }>('/api/auth/passkey/options');
    const response = await startAuthentication({ optionsJSON: options });
    await api.post('/api/auth/passkey/verify', { flowId, response });
    await refresh();
  });

  if (step === 'mfa') {
    return (
      <AuthFrame>
        <h2>Two-factor check</h2>
        <p className="sub">Signed in as <b style={{ color: 'var(--fg)' }}>{username}</b></p>
        <div className="col" style={{ gap: 12 }}>
          {methods?.passkey && passkeysUsable() && (
            <button className="btn primary lg block" disabled={busy} onClick={passkeySecond}>{busy ? <Spinner /> : <KeyRound />}Use passkey</button>
          )}
          {methods?.passkey && methods.totp && passkeysUsable() && <div className="or">OR</div>}
          {(methods?.totp || recovery) && (
            <form className="col" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); submitCode(); }}>
              {recovery ? (
                <input className="input" placeholder="xxxx-xxxx" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
              ) : (
                <input className="input code" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" maxLength={6} autoFocus value={code}
                  onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setCode(v); if (v.length === 6) submitCode(v); }} />
              )}
              <button className="btn lg block" disabled={busy || !code}>{busy ? <Spinner /> : <Smartphone />}{recovery ? 'Use recovery code' : 'Verify code'}</button>
            </form>
          )}
          {err && <div className="error-box">{err}</div>}
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
            <button className="btn ghost sm" onClick={() => { setStep('password'); setCode(''); setErr(''); api.post('/api/auth/logout').catch(() => {}); }}>Back</button>
            <button className="btn ghost sm" onClick={() => { setRecovery((r) => !r); setCode(''); }}><LifeBuoy />{recovery ? 'Use app code' : 'Recovery code'}</button>
          </div>
        </div>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <h2>Sign in</h2>
      <p className="sub">Docker · Dashboard · Homelab</p>
      <form className="col" style={{ gap: 12 }} onSubmit={submitPassword}>
        <label className="field"><span>Username</span>
          <input className="input" autoComplete="username webauthn" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="field"><span>Password</span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err && <div className="error-box">{err}</div>}
        <button className="btn primary lg block" disabled={busy || !username || !password}>{busy ? <Spinner /> : <ArrowRight />}Continue</button>
      </form>
      {(passkeysUsable() || sso?.enabled) && <div className="or" style={{ margin: '16px 0' }}>OR</div>}
      <div className="col" style={{ gap: 10 }}>
        {sso?.enabled && <a className="btn lg block" href="/api/auth/oidc/start"><Fingerprint />Sign in with {sso.label}</a>}
        {passkeysUsable() && <button className="btn lg block" disabled={busy} onClick={passkeyLogin}><KeyRound />Sign in with a passkey</button>}
      </div>
    </AuthFrame>
  );
}

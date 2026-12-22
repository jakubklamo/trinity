import { useEffect, useState } from 'react';
import { startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { Copy, Download, KeyRound } from 'lucide-react';
import { api } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useToast } from '../../ui/Feedback.tsx';
import { Spinner } from '../../ui/Bits.tsx';

export const passkeysUsable = () => browserSupportsWebAuthn() && window.isSecureContext;
export const httpsUrl = () => `https://${location.hostname}:6483${location.pathname}`;

export function PasskeyHint() {
  if (passkeysUsable()) return null;
  return (
    <div className="note-box">
      Passkeys need a secure connection. Open <a className="port" href={httpsUrl()}>{httpsUrl()}</a> to use them, or set up an authenticator app below.
    </div>
  );
}

export function TotpSetup({ onDone, onCancel }: { onDone: (codes?: string[]) => void; onCancel?: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; qr: string; url: string } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirmed } = useAuth();
  useEffect(() => {
    confirmed(() => api.post<{ secret: string; qr: string; url: string }>('/api/account/totp/setup')).then((s) => (s ? setSetup(s) : setErr('Confirm your password to set this up.'))).catch((e) => setErr(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (c = code) => {
    setBusy(true); setErr('');
    try { const r = await api.post<{ recoveryCodes?: string[] }>('/api/account/totp/enable', { code: c }); onDone(r.recoveryCodes); }
    catch (e) { setErr((e as Error).message); setCode(''); } finally { setBusy(false); }
  };
  if (!setup) return err ? <div className="error-box">{err}</div> : <div className="row" style={{ justifyContent: 'center', padding: 30 }}><Spinner /></div>;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="muted" style={{ fontSize: 13 }}>Scan the code with an authenticator app (Aegis, 2FAS, Google Authenticator, 1Password, Bitwarden…), then enter the 6-digit code it shows.</div>
      <div className="qr"><img src={setup.qr} alt="TOTP QR code" /></div>
      <details className="dim" style={{ fontSize: 12, textAlign: 'center' }}>
        <summary style={{ cursor: 'pointer' }}>Can't scan? Enter the key manually</summary>
        <div className="mono" style={{ marginTop: 8, wordBreak: 'break-all', color: 'var(--fg)' }}>{setup.secret.match(/.{1,4}/g)!.join(' ')}</div>
      </details>
      <input className="input code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" autoFocus value={code}
        onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setCode(v); if (v.length === 6) submit(v); }} />
      {err && <div className="error-box">{err}</div>}
      <div className="row">
        {onCancel && <button className="btn ghost" onClick={onCancel}>Back</button>}
        <button className="btn primary grow" disabled={code.length !== 6 || busy} onClick={() => submit()}>{busy && <Spinner />}Verify & enable</button>
      </div>
    </div>
  );
}

export function PasskeyAdd({ onDone, onCancel }: { onDone: (codes?: string[]) => void; onCancel?: () => void }) {
  const [name, setName] = useState(() => (/Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Apple device' : /Android/.test(navigator.userAgent) ? 'Android phone' : /Windows/.test(navigator.userAgent) ? 'Windows Hello' : 'Passkey'));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirmed } = useAuth();
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const flow = await confirmed(() => api.post<{ flowId: string; options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('/api/account/passkeys/options'));
      if (!flow) return;
      const { flowId, options } = flow;
      const response = await startRegistration({ optionsJSON: options });
      const r = await api.post<{ recoveryCodes?: string[] }>('/api/account/passkeys/verify', { flowId, response, name });
      onDone(r.recoveryCodes);
    } catch (e) {
      const m = (e as Error).message;
      setErr(/NotAllowed|cancel|abort/i.test((e as Error).name + m) ? 'The passkey prompt was cancelled.' : m);
    } finally { setBusy(false); }
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="muted" style={{ fontSize: 13 }}>Use your device's fingerprint, face, PIN or a security key. Your browser will guide you.</div>
      <label className="field"><span>Name for this passkey</span><input className="input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} /></label>
      {err && <div className="error-box">{err}</div>}
      <div className="row">
        {onCancel && <button className="btn ghost" onClick={onCancel}>Back</button>}
        <button className="btn primary grow" disabled={busy || !name} onClick={go}>{busy ? <Spinner /> : <KeyRound />}Create passkey</button>
      </div>
    </div>
  );
}

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const toast = useToast();
  const text = `Trinity recovery codes\n${new Date().toISOString().slice(0, 10)}\n\n${codes.join('\n')}\n\nEach code works once.`;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="muted" style={{ fontSize: 13 }}>Keep these somewhere safe. Each one signs you in once if you lose your second factor. They will not be shown again.</div>
      <div className="codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
      <div className="row">
        <button className="btn grow" onClick={() => { navigator.clipboard?.writeText(text); toast.ok('Copied'); }}><Copy />Copy</button>
        <button className="btn grow" onClick={() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
          a.download = 'trinity-recovery-codes.txt'; a.click();
        }}><Download />Download</button>
      </div>
      <button className="btn primary" onClick={onDone}>I have saved them</button>
    </div>
  );
}

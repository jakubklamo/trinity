import { useEffect, useState } from 'react';
import { Mail, Send } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast } from '../../ui/Feedback.tsx';
import { AsyncButton, Skeleton, Switch } from '../../ui/Bits.tsx';

interface Smtp { host: string; port: string; secure: string; user: string; pass: string; from: string }

/** Common providers: server settings plus where to get the password SMTP needs (never the account password). */
const PRESETS: { name: string; host: string; port: string; user: string; help: string; link?: string }[] = [
  { name: 'Gmail', host: 'smtp.gmail.com', port: '587', user: 'you@gmail.com', help: 'Use an app password, not your Google password. Turn on 2-Step Verification, then create one (16 letters, paste it without spaces).', link: 'https://myaccount.google.com/apppasswords' },
  { name: 'iCloud', host: 'smtp.mail.me.com', port: '587', user: 'you@icloud.com', help: 'Create an app-specific password in your Apple Account (Sign-In and Security). The username is your iCloud address.', link: 'https://account.apple.com' },
  { name: 'Yahoo', host: 'smtp.mail.yahoo.com', port: '465', user: 'you@yahoo.com', help: 'Generate an app password under Account security.', link: 'https://login.yahoo.com/account/security' },
  { name: 'Zoho', host: 'smtp.zoho.eu', port: '465', user: 'you@yourdomain.com', help: 'With 2FA on, create an application-specific password. Use smtp.zoho.com if your account is not in the EU data centre.', link: 'https://accounts.zoho.eu/home#security/app_password' },
  { name: 'Seznam', host: 'smtp.seznam.cz', port: '465', user: 'you@seznam.cz', help: 'With two-factor login on, create an application password in the account settings.', link: 'https://ucet.seznam.cz' },
  { name: 'Brevo', host: 'smtp-relay.brevo.com', port: '587', user: 'login from the SMTP page', help: 'Username and SMTP key are on the SMTP & API page. The From address must be a verified sender.', link: 'https://app.brevo.com/settings/keys/smtp' },
  { name: 'SendGrid', host: 'smtp.sendgrid.net', port: '587', user: 'apikey', help: 'The username is literally "apikey", the password is an API key with Mail Send permission.', link: 'https://app.sendgrid.com/settings/api_keys' },
  { name: 'Mailgun', host: 'smtp.mailgun.org', port: '587', user: 'postmaster@mg.yourdomain.com', help: 'SMTP credentials are under your sending domain. EU accounts use smtp.eu.mailgun.org.' },
  { name: 'Amazon SES', host: 'email-smtp.eu-central-1.amazonaws.com', port: '587', user: 'SMTP username', help: 'Create SMTP credentials in the SES console (they differ from your AWS keys) and change the region in the host.' },
];

export default function SmtpSettings() {
  const { data, reload } = useApi<Smtp>('/api/smtp');
  const { me } = useAuth();
  const toast = useToast();
  const [f, setF] = useState<Smtp | null>(null);
  const [to, setTo] = useState('');
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return <div className="card card-body"><Skeleton lines={5} /></div>;
  const set = (p: Partial<Smtp>) => setF({ ...f, ...p });
  const dirty = JSON.stringify(f) !== JSON.stringify(data);
  const preset = PRESETS.find((p) => p.host === f.host);
  return (
    <div className="col" style={{ gap: 18 }}>
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>Outgoing mail server for email notifications. Email channels in Notifications only need the recipients.</p>
      <div className="card">
        <div className="card-head"><Mail width={16} /><h3 className="grow">SMTP server</h3></div>
        <div className="card-body col" style={{ paddingBottom: 0 }}>
          <div className="seg" style={{ flexWrap: 'wrap', alignSelf: 'flex-start' }}>
            {PRESETS.map((p) => (
              <button key={p.name} type="button" className={preset === p ? 'active' : ''} onClick={() => set({ host: p.host, port: p.port, secure: String(p.port === '465') })}>{p.name}</button>
            ))}
            {/* any other server: clears the preset so its own host can be typed in */}
            <button type="button" className={preset ? '' : 'active'} onClick={() => preset && set({ host: '' })}>Other</button>
          </div>
          {preset && <div className="note-box" style={{ fontSize: 12.5 }}>{preset.help}{preset.link && <> <a href={preset.link} target="_blank" rel="noreferrer">Open {new URL(preset.link).hostname}</a></>}</div>}
        </div>
        <div className="card-body grid cols-2">
          <label className="field"><span>Host</span><input className="input" placeholder="smtp.example.com" value={f.host} onChange={(e) => set({ host: e.target.value })} /></label>
          <label className="field"><span>Port</span><input className="input" inputMode="numeric" placeholder="587" value={f.port} onChange={(e) => set({ port: e.target.value.replace(/\D/g, '') })} /><small>587 = STARTTLS, 465 = TLS, 25 = plain</small></label>
          <label className="field"><span>Username</span><input className="input" autoComplete="off" placeholder={preset?.user} value={f.user} onChange={(e) => set({ user: e.target.value })} /></label>
          <label className="field"><span>Password</span><input className="input" type="password" autoComplete="new-password" value={f.pass} onChange={(e) => set({ pass: e.target.value })} /></label>
          <label className="field"><span>From</span><input className="input" placeholder="Trinity <trinity@example.com>" value={f.from} onChange={(e) => set({ from: e.target.value })} /></label>
          <div className="field"><span aria-hidden="true">&nbsp;</span><div className="row" style={{ minHeight: 'var(--input-h, 38px)' }}><Switch on={f.secure === 'true'} onChange={(v) => set({ secure: String(v), port: v && (!f.port || f.port === '587') ? '465' : f.port })} label="TLS from the start (port 465)" /></div></div>
          <div style={{ gridColumn: '1 / -1' }}>
            <AsyncButton className="btn primary" disabled={!dirty} onClick={async () => { try { await api.put('/api/smtp', f); toast.ok('SMTP saved'); reload(); } catch (e) { toast.error(e); } }}>Save</AsyncButton>
          </div>
        </div>
      </div>
      <div className="card card-body row wrap">
        <input className="input grow" style={{ maxWidth: 360 }} placeholder={`Send a test to… (e.g. ${me!.user.username}@example.com)`} value={to} onChange={(e) => setTo(e.target.value)} />
        <AsyncButton className="btn" disabled={!to || dirty || !data?.host} title={dirty ? 'Save first' : undefined} onClick={async () => { try { await api.post('/api/smtp/test', { to }); toast.ok('Test email sent'); } catch (e) { toast.error(e); } }}><Send />Send test email</AsyncButton>
      </div>
    </div>
  );
}

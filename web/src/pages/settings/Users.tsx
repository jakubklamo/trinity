import { useState } from 'react';
import { Plus, MoreHorizontal, Copy } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Menu, Switch, Skeleton } from '../../ui/Bits.tsx';
import { ago } from '../../format.ts';
import type { Role, User } from '../../types.ts';
import { Avatar } from '../../ui/Avatar.tsx';

const ROLES: { id: Role; hint: string }[] = [
  { id: 'viewer', hint: 'Look only: dashboards (and stacks and logs if Docker is allowed)' },
  { id: 'operator', hint: 'Edit dashboards (and start/stop/update, edit compose if Docker is allowed)' },
  { id: 'admin', hint: 'Everything, including users. Two-factor is mandatory.' },
];

export default function Users() {
  const { data: users, reload } = useApi<User[]>('/api/users');
  const { data: settings, reload: reloadSettings } = useApi<{ requireMfaAll: boolean }>('/api/settings');
  const { me } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ user: string; password: string } | null>(null);

  const patch = async (u: User, body: object) => { try { await api.patch(`/api/users/${u.id}`, body); reload(); } catch (e) { toast.error(e); } };

  return (
    <div className="col" style={{ gap: 18 }}>
      <div className="card card-body row wrap" style={{ justifyContent: 'space-between' }}>
        <div><b style={{ fontWeight: 500 }}>Require two-factor for everyone</b><div className="dim" style={{ fontSize: 12 }}>Admins always need it. With this on, every user must enrol at next sign-in.</div></div>
        {settings && <Switch on={settings.requireMfaAll} onChange={async (v) => { await api.patch('/api/settings', { requireMfaAll: v }); reloadSettings(); }} />}
      </div>
      <div className="card">
        <div className="card-head"><h3 className="grow">Accounts</h3><button className="btn sm primary" onClick={() => setCreating(true)}><Plus />Add user</button></div>
        {!users ? <div className="card-body"><Skeleton lines={3} /></div> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead><tr><th>User</th><th>Role</th><th title="Access to Docker management. Off = dashboard only.">Docker</th><th>.env</th><th title="A shell inside containers. Only the owner gives it; it always asks for the password first.">Shell</th><th className="hide-sm">2FA</th><th className="hide-sm">Last sign-in</th><th /></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} style={u.disabled ? { opacity: .45 } : undefined}>
                    <td><span className="row"><Avatar user={u} /><span><b style={{ fontWeight: 500 }}>{u.username}</b>{u.id === me!.user.id && <span className="dim"> (you)</span>}{u.owner && <span className="pill" style={{ marginLeft: 8 }} title="The first admin. Other admins cannot change this account.">owner</span>}{u.mustChangePassword && <div className="dim" style={{ fontSize: 11 }}>temporary password</div>}</span></span></td>
                    <td>
                      <select className="input" style={{ height: 30, width: 120 }} value={u.role} disabled={u.id === me!.user.id || (u.owner && !me!.user.owner)} onChange={(e) => patch(u, { role: e.target.value })}>
                        {ROLES.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
                      </select>
                    </td>
                    <td><Switch on={u.dockerAccess} disabled={u.role === 'admin'} onChange={(v) => patch(u, { dockerAccess: v })} /></td>
                    <td><Switch on={u.envAccess} disabled={u.role === 'admin' || !u.dockerAccess} onChange={(v) => patch(u, { envAccess: v })} /></td>
                    <td><Switch on={!!u.shellAccess} disabled={!me!.user.owner || u.owner || u.role === 'viewer' || !u.dockerAccess} onChange={(v) => patch(u, { shellAccess: v })}
                      title={u.owner ? 'The owner always has a shell' : !me!.user.owner ? 'Only the owner gives shell access' : u.role === 'viewer' ? 'Operators and admins only' : undefined} /></td>
                    <td className="dim hide-sm">{u.mfa.totp || u.mfa.passkeys ? [u.mfa.totp && 'code', u.mfa.passkeys && `${u.mfa.passkeys} passkey${u.mfa.passkeys > 1 ? 's' : ''}`].filter(Boolean).join(' · ') : 'none'}</td>
                    <td className="dim hide-sm">{ago(u.lastLoginAt)}</td>
                    <td className="actions">
                      {u.id !== me!.user.id && !u.owner && (
                        <Menu trigger={(t) => <button className="btn ghost sm icon" onClick={t}><MoreHorizontal /></button>}>
                          <button onClick={async () => {
                            if (!(await dialog.confirm(`Reset password of ${u.username}?`, 'A new temporary password is generated; their sessions end.', { confirm: 'Reset' }))) return;
                            try { const r = await api.post<{ temporaryPassword: string }>(`/api/users/${u.id}/reset-password`); setSecret({ user: u.username, password: r.temporaryPassword }); reload(); } catch (e) { toast.error(e); }
                          }}>Reset password…</button>
                          <button onClick={async () => {
                            if (!(await dialog.confirm(`Reset two-factor of ${u.username}?`, 'Their authenticator app, passkeys and recovery codes are removed.', { confirm: 'Reset', danger: true }))) return;
                            try { await api.post(`/api/users/${u.id}/reset-mfa`); reload(); toast.ok('Two-factor reset'); } catch (e) { toast.error(e); }
                          }}>Reset two-factor…</button>
                          <button onClick={() => patch(u, { disabled: !u.disabled })}>{u.disabled ? 'Enable account' : 'Disable account'}</button>
                          <div className="sep" />
                          <button onClick={async () => {
                            if (!(await dialog.confirm(`Delete ${u.username}?`, 'This cannot be undone.', { confirm: 'Delete', danger: true }))) return;
                            try { await api.del(`/api/users/${u.id}`); reload(); } catch (e) { toast.error(e); }
                          }}>Delete user…</button>
                        </Menu>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {creating && <CreateUser onClose={() => setCreating(false)} onCreated={(user, password) => { setCreating(false); setSecret({ user, password }); reload(); }} />}
      {secret && (
        <Modal title="Temporary password" onClose={() => setSecret(null)} footer={<button className="btn primary" onClick={() => setSecret(null)}>Done</button>}>
          <div className="muted">Give this to <b>{secret.user}</b>. It is shown only once and must be changed at first sign-in.</div>
          <div className="codes" style={{ gridTemplateColumns: '1fr', fontSize: 18 }}>{secret.password}</div>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(secret.password); toast.ok('Copied'); }}><Copy />Copy</button>
        </Modal>
      )}
    </div>
  );
}

function CreateUser({ onClose, onCreated }: { onClose: () => void; onCreated: (user: string, pw: string) => void }) {
  const toast = useToast();
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [envAccess, setEnvAccess] = useState(false);
  // viewers start with the dashboard only; operators get Docker
  const [dockerAccess, setDockerAccess] = useState(false);
  return (
    <Modal title="Add user" onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={username.length < 3} onClick={async () => {
        try { const r = await api.post<{ temporaryPassword: string }>('/api/users', { username, role, envAccess: dockerAccess && envAccess, dockerAccess }); onCreated(username, r.temporaryPassword); } catch (e) { toast.error(e); }
      }}>Create</AsyncButton>
    </>}>
      <label className="field"><span>Username</span><input className="input" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} /></label>
      <div className="field"><span>Role</span>
        <div className="choice">{ROLES.map((r) => (
          <button key={r.id} style={role === r.id ? { borderColor: 'var(--fg)' } : undefined} onClick={() => { setRole(r.id); setDockerAccess(r.id !== 'viewer'); }}><div><b style={{ textTransform: 'capitalize' }}>{r.id}</b><small>{r.hint}</small></div></button>
        ))}</div>
      </div>
      {role !== 'admin' && <Switch on={dockerAccess} onChange={setDockerAccess} label="Access to Docker management (off = dashboard only)" />}
      {role !== 'admin' && dockerAccess && <Switch on={envAccess} onChange={setEnvAccess} label="Allow viewing and editing .env files (after password check)" />}
    </Modal>
  );
}

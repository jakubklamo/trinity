import { useState } from 'react';
import { ArrowDownToLine, GitBranch, GitCommitHorizontal, KeyRound, RefreshCw, Undo2, Unplug } from 'lucide-react';
import { api, revalidate } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { useTask } from '../../ui/Tasks.tsx';
import { AsyncButton, Skeleton, Switch } from '../../ui/Bits.tsx';
import { Patch } from '../../ui/Diff.tsx';
import { ago, dateTime } from '../../format.ts';

interface Commit { id: string; author: string; at: number; subject: string }
type Git = { connected: false; possible: boolean; hint: { url: string; branch: string } | null } | {
  connected: true; url: string; branch: string; folder: string; hasToken: boolean; insecure: boolean; pullOnUpdate: boolean; checkedAt: number | null; error: string | null;
  behind: number; log: Commit[]; incoming: Commit[]; changed: string[]; others: string[];
};
export interface GitSource { url: string; branch: string; token: string; insecure: boolean }

/** Address, branch and token of a repository. */
export function GitFields({ value, onChange }: { value: GitSource; onChange: (v: GitSource) => void }) {
  const bad = value.url && !/^https?:\/\/[^\s@/]+\/\S+$/.test(value.url);
  return (
    <>
      <label className="field"><span>Repository</span><input className="input mono" placeholder="https://github.com/me/homelab.git" value={value.url} onChange={(e) => onChange({ ...value, url: e.target.value.trim() })} />
        {bad && <small style={{ color: 'var(--danger)' }}>Use the https:// address, without a user name in it.</small>}</label>
      <div className="grid cols-2">
        <label className="field"><span>Branch</span><input className="input mono" placeholder="the main one" value={value.branch} onChange={(e) => onChange({ ...value, branch: e.target.value.trim() })} /></label>
        <label className="field"><span>Access token</span><input className="input mono" type="password" autoComplete="new-password" placeholder="only for private repositories" value={value.token} onChange={(e) => onChange({ ...value, token: e.target.value.trim() })} /></label>
      </div>
      <small className="dim">A token that may only read is enough. Works with GitHub, GitLab, Forgejo, Gitea and others.</small>
      <Switch on={value.insecure} onChange={(v) => onChange({ ...value, insecure: v })} label="Accept a self-signed certificate" />
    </>
  );
}

export default function GitTab({ name }: { name: string }) {
  const path = `/api/stacks/${encodeURIComponent(name)}/git`;
  const { data: g, error, reload } = useApi<Git>(path);
  const [src, setSrc] = useState<GitSource | null>(null);
  const [view, setView] = useState<{ title: string; diff: string } | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const toast = useToast();
  const dialog = useDialog();
  const task = useTask();
  if (error) return <div className="error-box">{error.message}</div>;
  if (!g) return <div className="card card-body"><Skeleton lines={5} /></div>;

  if (!g.connected) {
    const v = src ?? { url: g.hint?.url ?? '', branch: g.hint?.branch ?? '', token: '', insecure: false };
    return (
      <div className="card">
        <div className="card-head"><GitBranch width={16} /><h3>Connect to a Git repository</h3></div>
        <div className="card-body col" style={{ gap: 14 }}>
          {!g.possible ? <div className="note-box">Only stacks in the stacks folder can be connected.</div> : <>
            <p className="dim" style={{ margin: 0, fontSize: 13 }}>Trinity then shows new commits, and updating the stack pulls them first. Connecting changes no files; afterwards you see how they differ from the repository.</p>
            {g.hint && <div className="note-box">This folder is already a clone of {g.hint.url}. After connecting it, pull here and not by hand: Trinity keeps its own record of the repository.</div>}
            <GitFields value={v} onChange={setSrc} />
            <AsyncButton className="btn primary" disabled={!/^https?:\/\/[^\s@/]+\/\S+$/.test(v.url)} onClick={async () => { try { await task('POST', path, v); reload(); revalidate('/api/stacks'); } catch (e) { toast.error(e); } }}><GitBranch />Connect</AsyncButton>
          </>}
        </div>
      </div>
    );
  }

  const patch = async (b: object) => { try { await api.patch(path, b); reload(); } catch (e) { toast.error(e); } };
  const show = async (title: string, commit: string) => { try { setView({ title, diff: (await api.get<{ diff: string }>(`${path}/diff?commit=${commit}`)).diff }); } catch (e) { toast.error(e); } };
  const pull = async (force: boolean) => { try { await task('POST', `${path}/pull`, { force }); reload(); } catch (e) { toast.error(e); } };
  const list = (cs: Commit[]) => (
    <table className="table"><tbody>{cs.map((c) => (
      <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => show(c.subject, c.id)}>
        <td><span className="row" style={{ gap: 8 }}><GitCommitHorizontal width={14} className="dim" />{c.subject}</span></td>
        <td className="dim hide-sm">{c.author}</td>
        <td className="dim" style={{ whiteSpace: 'nowrap' }} title={dateTime(c.at)}>{ago(c.at)}</td>
        <td className="mono dim hide-sm" style={{ fontSize: 11.5 }}>{c.id.slice(0, 8)}</td>
      </tr>
    ))}</tbody></table>
  );
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="card">
        <div className="card-head"><GitBranch width={16} />
          <div className="grow" style={{ minWidth: 0 }}><h3 className="ellipsis">{g.url}</h3><div className="dim" style={{ fontSize: 12 }}>{g.branch}{g.checkedAt ? <> · checked {ago(g.checkedAt)}</> : null}</div></div>
          <AsyncButton className="btn sm" onClick={async () => { try { await api.get(`${path}?look=1`); reload(); revalidate('/api/stacks'); } catch (e) { toast.error(e); } }}><RefreshCw />Check</AsyncButton>
          <button className={`btn sm${g.behind ? ' primary' : ''}`} onClick={() => pull(false)}><ArrowDownToLine />Pull</button>
        </div>
        <div className="card-body col" style={{ gap: 12 }}>
          {g.error && <div className="error-box">{g.error}</div>}
          {g.others.length > 0 && <div className="note-box">The repository also holds {g.others.join(', ')}. Pulling brings the files of all of them; each is only updated when you update it.</div>}
          <Switch on={g.pullOnUpdate} onChange={(v) => patch({ pullOnUpdate: v })} label="Pull new commits whenever this stack is updated, also by schedule" />
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn sm ghost" onClick={() => setToken('')}><KeyRound />{g.hasToken ? 'Change token' : 'Set token'}</button>
            <button className="btn sm ghost" onClick={async () => { if (await dialog.confirm('Disconnect from Git?', 'The files stay as they are. Trinity forgets the address and the token.', { confirm: 'Disconnect' })) { try { await api.del(path); reload(); revalidate('/api/stacks'); } catch (e) { toast.error(e); } } }}><Unplug />Disconnect</button>
          </div>
        </div>
      </div>
      {g.changed.length > 0 && (
        <div className="card">
          <div className="card-head"><h3 className="grow">Changed here</h3>
            <button className="btn sm" onClick={() => show('Changed here', 'local')}>Show changes</button>
            <button className="btn sm ghost" onClick={async () => { if (await dialog.confirm('Take the version of the repository?', `Your changes in ${g.changed.join(', ')} are replaced. A snapshot is taken first.`, { confirm: 'Replace', danger: true })) pull(true); }}><Undo2 />Take the repository's version</button></div>
          <div className="card-body"><p className="dim" style={{ margin: '0 0 8px', fontSize: 12.5 }}>These files differ from the last pulled commit. Pulling keeps them unless the same file changes in the repository.</p>
            <div className="row wrap" style={{ gap: 6 }}>{g.changed.map((f) => <span key={f} className="pill mono">{f}</span>)}</div></div>
        </div>
      )}
      {g.incoming.length > 0 && <div className="card"><div className="card-head"><h3>New commits</h3></div>{list(g.incoming)}</div>}
      <div className="card"><div className="card-head"><h3>History</h3></div>{list(g.log)}</div>
      {view && <Modal wide title={view.title} onClose={() => setView(null)}><Patch text={view.diff} /></Modal>}
      {token !== null && (
        <Modal title="Access token" onClose={() => setToken(null)} footer={<><button className="btn ghost" onClick={() => setToken(null)}>Cancel</button><AsyncButton className="btn primary" onClick={async () => { await patch({ token }); setToken(null); }}>Save</AsyncButton></>}>
          <label className="field"><span>Token</span><input className="input mono" type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value.trim())} /><small>Leave it empty for a public repository.</small></label>
        </Modal>
      )}
    </div>
  );
}

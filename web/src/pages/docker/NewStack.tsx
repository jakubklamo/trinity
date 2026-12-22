import { lazy, Suspense, useState } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { Rocket, Save, KeyRound, FolderTree, Terminal, GitBranch } from 'lucide-react';
import { useTask } from '../../ui/Tasks.tsx';
import { GitFields, type GitSource } from './GitTab.tsx';
import type { Stack } from '../../types.ts';
import { parseDockerRun, toCompose } from './dockerRun.ts';
import { useApi } from '../../hooks.ts';
import { api, revalidate } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Skeleton, BackButton } from '../../ui/Bits.tsx';
import { useStackAction } from './actions.tsx';

const Editor = lazy(() => import('../../ui/Editor.tsx'));
const TEMPLATE = `services:
  app:
    image: nginx:alpine
    restart: unless-stopped
    ports:
      - "8080:80"
    # labels:
    #   trinity.name: My app       # tile title on the dashboard
    #   trinity.icon: di:nginx     # dashboard-icons name
`;

export default function NewStack() {
  // prefilled from Apps ("Open in editor")
  const pre = useLocation().state as { name?: string; compose?: string; env?: string } | null;
  const [name, setName] = useState(pre?.name ?? '');
  const [compose, setCompose] = useState(pre?.compose ?? TEMPLATE);
  const [env, setEnv] = useState<string | null>(pre?.env ?? null);
  const [folder, setFolder] = useState('');
  const [newFolder, setNewFolder] = useState(false);
  const [fromRun, setFromRun] = useState(false);
  const [fromGit, setFromGit] = useState(false);
  const { data: loc } = useApi<{ root: string; folders: string[] }>('/api/stacks/folders');
  const { me, elevate } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const runAction = useStackAction();
  const folderOk = !folder || /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+){0,2}$/.test(folder);
  const valid = /^[a-z0-9][a-z0-9_.-]{0,62}$/.test(name) && folderOk;
  const target = `${loc?.root ?? '…'}/${folder ? `${folder}/` : ''}${name || '<name>'}/compose.yaml`;

  const create = async (deploy: boolean) => {
    try {
      if (env && !(await elevate())) return;
      await api.post('/api/stacks', { name, compose, env: env || undefined, folder: folder || undefined });
      await revalidate('/api/stacks');
      toast.ok(`Stack ${name} created`);
      nav(`/docker/stacks/${name}`);
      if (deploy) runAction(name, 'start');
    } catch (e) { toast.error(e); }
  };

  return (
    <div className="page">
      <BackButton to="/docker" label="Stacks" />
      <div className="page-head">
        <div className="grow"><div className="label">Docker</div><h1>New stack</h1><p>Creates a folder in the stacks directory with a compose.yaml.</p></div>
        <button className="btn" onClick={() => setFromGit(true)}><GitBranch />From Git</button>
        <AsyncButton className="btn" disabled={!valid} onClick={() => create(false)}><Save />Create</AsyncButton>
        <AsyncButton className="btn primary" disabled={!valid} onClick={() => create(true)}><Rocket />Create & deploy</AsyncButton>
      </div>
      <div className="col" style={{ gap: 18 }}>
        <label className="field" style={{ maxWidth: 420 }}>
          <span>Stack name</span>
          <input className="input mono" placeholder="e.g. jellyfin" autoFocus value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} />
          <small>{name && !/^[a-z0-9][a-z0-9_.-]{0,62}$/.test(name) ? 'Lowercase letters, digits, “-”, “_” and “.” only.' : 'Also the compose project name.'}</small>
        </label>
        <div className="field" style={{ maxWidth: 620 }}>
          <span className="row" style={{ gap: 6 }}><FolderTree width={13} />Location</span>
          <div className="row">
            {newFolder ? (
              <input className="input mono" placeholder="e.g. media or apps/home" autoFocus value={folder} onChange={(e) => setFolder(e.target.value.replace(/^\/+/, ''))} />
            ) : (
              <select className="input" value={folder} onChange={(e) => { if (e.target.value === '\u0000new') { setNewFolder(true); setFolder(''); } else setFolder(e.target.value); }}>
                <option value="">Stacks folder (top level)</option>
                {loc?.folders.map((f) => <option key={f} value={f}>{f}/</option>)}
                <option value={'\u0000new'}>New sub-folder…</option>
              </select>
            )}
            {newFolder && <button className="btn ghost sm" onClick={() => { setNewFolder(false); setFolder(''); }}>Cancel</button>}
          </div>
          <small className="mono" style={!folderOk ? { color: 'var(--danger)' } : undefined}>{folderOk ? target : 'Up to 3 folder levels of letters, digits, “-”, “_” or “.”'}</small>
        </div>
        {fromGit && <FromGit folders={loc?.folders ?? []} onClose={() => setFromGit(false)} />}
        {fromRun && <FromRun onClose={() => setFromRun(false)} onDone={(yaml, n) => { setCompose(yaml); if (!name) setName(n); setFromRun(false); }} />}
        <div className="editor">
          <div className="editor-bar"><span className="mono">compose.yaml</span><span className="grow" /><button className="btn sm ghost" onClick={() => setFromRun(true)}><Terminal />From docker run</button></div>
          <Suspense fallback={<div style={{ padding: 18 }}><Skeleton lines={10} /></div>}><Editor value={compose} onChange={setCompose} /></Suspense>
        </div>
        {me!.user.envAccess && (env === null ? (
          <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setEnv('')}><KeyRound />Add .env file</button>
        ) : (
          <div className="editor">
            <div className="editor-bar"><KeyRound width={15} className="dim" /><span className="mono">.env</span><span className="grow" /><button className="btn sm ghost" onClick={() => setEnv(null)}>Remove</button></div>
            <Suspense fallback={null}><Editor lang="env" value={env} onChange={setEnv} /></Suspense>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A stack (or a whole folder of them) from a Git repository. */
function FromGit({ folders, onClose }: { folders: string[]; onClose: () => void }) {
  const [src, setSrc] = useState<GitSource>({ url: '', branch: '', token: '', insecure: false });
  const [typed, setTyped] = useState<string | null>(null);
  const [parent, setParent] = useState('');
  const task = useTask();
  const toast = useToast();
  const nav = useNavigate();
  const guess = (src.url.replace(/\/+$/, '').split('/').pop() ?? '').replace(/\.git$/, '').toLowerCase().replace(/[^a-z0-9_.-]/g, '-');
  const name = typed ?? guess;
  const folder = parent ? `${parent}/${name}` : name;
  return (
    <Modal wide title="New stack from Git" onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <AsyncButton className="btn primary" disabled={!name || !/^https?:\/\/[^\s@/]+\/\S+$/.test(src.url)} onClick={async () => {
        try {
          if (!(await task('POST', '/api/stacks-bulk/clone', { ...src, folder }))) return;
          const { stacks } = await revalidate<{ stacks: Stack[] }>('/api/stacks');
          const inside = stacks.filter((s) => s.git && s.dir && `${s.dir.replace(/\\/g, '/')}/`.includes(`/${folder}/`));
          onClose();
          nav(inside.length === 1 ? `/docker/stacks/${inside[0].name}` : '/docker');
        } catch (e) { toast.error(e); }
      }}><GitBranch />Clone</AsyncButton></>}>
      <p className="muted" style={{ margin: 0 }}>Copies the repository into the stacks folder. Every folder with a compose file becomes a stack. Nothing is started: check it and its .env first.</p>
      <GitFields value={src} onChange={setSrc} />
      <div className="grid cols-2">
        <label className="field"><span>In</span><select className="input" value={parent} onChange={(e) => setParent(e.target.value)}><option value="">Stacks folder (top level)</option>{folders.map((f) => <option key={f} value={f}>{f}/</option>)}</select></label>
        <label className="field"><span>Folder name</span><input className="input mono" value={name} onChange={(e) => setTyped(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

/** Paste a `docker run` command (e.g. from a README) and get a compose file. */
function FromRun({ onClose, onDone }: { onClose: () => void; onDone: (yaml: string, name: string) => void }) {
  const [cmd, setCmd] = useState('');
  let out: ReturnType<typeof parseDockerRun> | null = null, err = '';
  try { if (cmd.trim()) out = parseDockerRun(cmd); } catch (e) { err = (e as Error).message; }
  return (
    <Modal wide title="Convert docker run to compose" onClose={onClose} footer={<>
      <span className="grow" /><button className="btn ghost" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!out} onClick={() => out && onDone(toCompose(out), out.name)}>Use it</button>
    </>}>
      <textarea className="input mono" rows={6} autoFocus placeholder={'docker run -d --name app -p 8080:80 -v ./data:/data nginx:alpine'} value={cmd} onChange={(e) => setCmd(e.target.value)} style={{ fontSize: 12.5 }} />
      {err && <div className="error-box">{err}</div>}
      {out && <>
        {out.warnings.map((w) => <div key={w} className="note-box" style={{ fontSize: 12.5 }}>{w}</div>)}
        <pre className="mono code-preview">{toCompose(out)}</pre>
      </>}
    </Modal>
  );
}

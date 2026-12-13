import { useEffect, useState } from 'react';
import { Search, Star, Download, BadgeCheck, ArrowLeft } from 'lucide-react';
import { api } from '../../api.ts';
import { Modal } from '../../ui/Feedback.tsx';
import { Spinner } from '../../ui/Bits.tsx';
import { ago, bytes } from '../../format.ts';

interface Repo { name: string; description: string; stars: number; pulls: number; official: boolean }
interface Tag { name: string; updated: string; size: number }
const short = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(n));

/** Pull an image: type its name, or search Docker Hub and pick a tag. */
export default function PullDialog({ onClose, onPull }: { onClose: () => void; onPull: (image: string) => void }) {
  const [q, setQ] = useState('');
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [repo, setRepo] = useState<string | null>(null);
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [err, setErr] = useState('');
  const direct = /[:/@]/.test(q.trim()) || /^[a-z0-9._-]+$/.test(q.trim());
  useEffect(() => {
    setErr('');
    if (q.trim().length < 2 || repo) return;
    const t = setTimeout(() => { api.get<Repo[]>(`/api/resources/hub/search?q=${encodeURIComponent(q.trim())}`).then(setRepos).catch((e) => setErr((e as Error).message)); }, 350);
    return () => clearTimeout(t);
  }, [q, repo]);
  useEffect(() => {
    if (!repo) return;
    setTags(null);
    api.get<Tag[]>(`/api/resources/hub/tags?repo=${encodeURIComponent(repo)}`).then(setTags).catch((e) => setErr((e as Error).message));
  }, [repo]);
  return (
    <Modal wide title="Pull an image" onClose={onClose} footer={<>
      <span className="grow" /><button className="btn ghost" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!direct || !!repo} onClick={() => onPull(q.trim())}><Download />Pull {q.trim() || 'image'}</button>
    </>}>
      {!repo ? <>
        <div className="search"><Search /><input className="input" style={{ width: '100%' }} autoFocus placeholder="Search Docker Hub, or type an image like ghcr.io/owner/app:latest" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && direct) onPull(q.trim()); }} /></div>
        {err && <div className="error-box">{err}</div>}
        {repos && (
          <div className="hub-list">{repos.map((r) => (
            <button key={r.name} className="hub-row" onClick={() => setRepo(r.name)}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 6 }}><b className="mono" style={{ fontWeight: 500 }}>{r.name}</b>{r.official && <span className="pill"><BadgeCheck width={11} />official</span>}</div>
                <div className="dim ellipsis" style={{ fontSize: 12 }}>{r.description || 'No description'}</div>
              </div>
              <span className="dim mono" style={{ fontSize: 11.5 }}><Star width={11} style={{ verticalAlign: -1 }} /> {short(r.stars)} · {short(r.pulls)} pulls</span>
            </button>
          ))}{!repos.length && <span className="dim" style={{ fontSize: 12.5 }}>Nothing found on Docker Hub.</span>}</div>
        )}
      </> : <>
        <div className="row" style={{ gap: 8 }}><button className="btn sm ghost" onClick={() => setRepo(null)}><ArrowLeft />Back</button><b className="mono">{repo}</b></div>
        {err && <div className="error-box">{err}</div>}
        {!tags ? <Spinner /> : (
          <div className="hub-list">{tags.map((t) => (
            <button key={t.name} className="hub-row" onClick={() => onPull(`${repo}:${t.name}`)}>
              <b className="mono grow" style={{ fontWeight: 500 }}>{t.name}</b>
              <span className="dim" style={{ fontSize: 12 }}>{t.size ? bytes(t.size) : ''} · {ago(Date.parse(t.updated))}</span>
              <Download width={14} />
            </button>
          ))}</div>
        )}
      </>}
    </Modal>
  );
}

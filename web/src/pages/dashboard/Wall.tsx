import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Maximize, X } from 'lucide-react';
import { useApi } from '../../hooks.ts';
import type { Board } from '../../types.ts';
import { BoardView } from './Dashboard.tsx';

/** Dashboards without menus for a tablet or a TV. What it shows is in the address, so each screen can keep its own bookmark. */
export default function Wall() {
  const [q, setQ] = useSearchParams();
  const nav = useNavigate();
  const { data: boards, reload } = useApi<Board[]>('/api/boards', { interval: 60_000 });
  const ids = (q.get('boards') ?? '').split(',').filter(Boolean);
  const every = q.has('every') ? Number(q.get('every')) || 0 : 30;
  const size = Number(q.get('size')) || 1;
  const shown = (boards ?? []).filter((b) => !ids.length || ids.includes(String(b.id)));
  const [i, setI] = useState(0);
  const [awake, setAwake] = useState(true);
  const sleep = useRef<ReturnType<typeof setTimeout>>(undefined);
  const board = shown[i % Math.max(1, shown.length)];

  useEffect(() => {
    if (!every || shown.length < 2 || awake) return; // stands still while someone uses it
    const t = setInterval(() => setI((x) => x + 1), every * 1000);
    return () => clearInterval(t);
  }, [every, shown.length, awake]);
  useEffect(() => {
    const wake = () => { setAwake(true); clearTimeout(sleep.current); sleep.current = setTimeout(() => setAwake(false), 4000); };
    const key = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') setI((x) => x + 1); if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1)); };
    wake();
    window.addEventListener('pointermove', wake); window.addEventListener('pointerdown', wake); window.addEventListener('keydown', key);
    return () => { clearTimeout(sleep.current); window.removeEventListener('pointermove', wake); window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', key); };
  }, []);
  // keep the screen on (only offered on https), and pick up a new version of Trinity once a day
  useEffect(() => {
    let lock: { release(): Promise<void> } | undefined;
    const hold = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => { lock = l; }, () => {}); };
    hold();
    document.addEventListener('visibilitychange', hold);
    const t = setTimeout(() => location.reload(), 86_400_000);
    return () => { document.removeEventListener('visibilitychange', hold); clearTimeout(t); lock?.release().catch(() => {}); };
  }, []);

  const set = (k: string, v: string) => setQ((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const flip = (id: string) => {
    const now = ids.length ? ids : (boards ?? []).map((b) => String(b.id));
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    if (next.length) set('boards', next.length === boards?.length ? '' : next.join(','));
  };
  return (
    <div className={`wall${awake ? '' : ' idle'}`}>
      {board && <div key={board.id} className="enter" style={{ zoom: size }}><BoardView board={board} onChanged={reload} editing={false} setEditing={() => {}} /></div>}
      <div className="wall-bar">
        {(boards ?? []).map((b) => <button key={b.id} className={`board-tab${shown.includes(b) ? ' active' : ''}`} aria-pressed={shown.includes(b)} onClick={() => flip(String(b.id))}>{b.name}</button>)}
        <span className="grow" />
        <select className="input" aria-label="Change dashboards" value={every} onChange={(e) => set('every', e.target.value)}>
          {[0, 10, 15, 30, 60, 120, 300].map((s) => <option key={s} value={s}>{s === 0 ? 'Do not change' : s < 60 ? `Every ${s} seconds` : `Every ${s / 60} min`}</option>)}
        </select>
        <select className="input" aria-label="Size" value={size} onChange={(e) => set('size', e.target.value === '1' ? '' : e.target.value)}>{[0.8, 1, 1.25, 1.5, 2].map((s) => <option key={s} value={s}>{s * 100}%</option>)}</select>
        <button className="btn" onClick={() => { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); }}><Maximize />Full screen</button>
        <button className="btn ghost icon" title="Close" onClick={() => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); nav('/'); }}><X /></button>
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router';
import { tr } from '../i18n.ts';

export function Dot({ state, title }: { state: string; title?: string }) {
  return <span className={`dot ${state}`} title={tr(title ?? state)} />;
}

/** Container state + health folded into one visual state. */
export function containerState(c: { state: string; health?: string }) {
  if (c.health === 'unhealthy') return 'unhealthy';
  if (c.health === 'starting') return 'starting';
  return c.state;
}

export function Switch({ on, onChange, label, disabled, title }: { on: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean; title?: string }) {
  return (
    <label className="check" style={disabled ? { opacity: .5, pointerEvents: 'none' } : undefined}>
      <span className={`switch${on ? ' on' : ''}`} role="switch" aria-checked={on} tabIndex={0} title={title} aria-label={title}
        onClick={() => onChange(!on)} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!on); } }} />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Spinner({ size = 15 }: { size?: number }) {
  return <Loader2 className="spin" width={size} height={size} />;
}

/** Button that shows a spinner while its async handler runs. */
export function AsyncButton({ onClick, children, className = 'btn', disabled, title }: { onClick: () => Promise<unknown> | void; children: ReactNode; className?: string; disabled?: boolean; title?: string }) {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  return (
    <button className={className} disabled={disabled || busy} title={title}
      onClick={async () => { setBusy(true); try { await onClick(); } finally { if (mounted.current) setBusy(false); } }}>
      {busy ? <Spinner /> : null}{children}
    </button>
  );
}

/**
 * Drop-down menu. It is drawn over the page (fixed, in a portal) so scrolling tables and cards never clip it,
 * and it opens upwards when there is no room below.
 */
export function Menu({ trigger, children, up, left }: { trigger: (open: () => void) => ReactNode; children: ReactNode; up?: boolean; left?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const h = menu.current?.offsetHeight ?? 0;
    const room = innerWidth - (menu.current?.offsetWidth ?? 0) - 8; // keeps a wide menu on a phone's screen
    const below = innerHeight - r.bottom - 12;
    const goUp = up ? r.top - 12 >= h || r.top > below : h > below && r.top > below;
    setPos({
      ...(goUp ? { bottom: innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      ...(left ? { left: Math.max(8, Math.min(r.left, room)) } : { right: Math.max(8, Math.min(innerWidth - r.right, room)) }),
      maxHeight: Math.max(160, (goUp ? r.top : below) - 12), overflowY: 'auto',
    });
  }, [open, up, left]);
  useEffect(() => {
    if (!open) { setPos(null); return; }
    const h = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !menu.current?.contains(t)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const close = (e: Event) => { if (!(e.target instanceof Node && menu.current?.contains(e.target))) setOpen(false); }; // on resize the target is the window
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [open]);
  return (
    <div className="menu-wrap" ref={ref}>
      {trigger(() => setOpen((o) => !o))}
      {open && createPortal(
        <div ref={menu} className="menu floating" style={pos ?? { top: -9999, left: -9999 }} onClick={() => setOpen(false)}>{children}</div>,
        document.body,
      )}
    </div>
  );
}

export function Skeleton({ lines = 3, block }: { lines?: number; block?: boolean }) {
  if (block) return <div className="sk block" />;
  return (
    <div className="col" style={{ gap: 10 }}>
      {Array.from({ length: lines }, (_, i) => <div key={i} className="sk line" style={{ width: `${90 - ((i * 23) % 45)}%` }} />)}
    </div>
  );
}

export function Empty({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <div className="empty">{icon}<div>{children}</div></div>;
}

/** Back to where the user came from inside Trinity, or to `to` when opened directly. */
export function BackButton({ to, label = 'Back' }: { to: string; label?: string }) {
  const nav = useNavigate();
  return (
    <button className="btn ghost sm back" onClick={() => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(to))}>
      <ArrowLeft />{label}
    </button>
  );
}

/** Dot grid with three slowly drifting lights behind every page. */
export function Backdrop() {
  return <div className="backdrop" aria-hidden="true"><div className="orb a" /><div className="orb b" /><div className="orb c" /></div>;
}

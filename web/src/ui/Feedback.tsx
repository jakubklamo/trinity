import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

// ── toasts ──
type Toast = { id: number; kind: 'ok' | 'error' | 'info'; text: string };
const ToastCtx = createContext<(kind: Toast['kind'], text: string) => void>(() => {});
export const useToast = () => {
  const push = useContext(ToastCtx);
  return {
    ok: (t: string) => push('ok', t),
    info: (t: string) => push('info', t),
    error: (e: unknown) => push('error', e instanceof Error ? e.message : String(e)),
  };
};

// ── confirm / prompt dialogs ──
type Ask = {
  title: string; body?: ReactNode; confirm?: string; danger?: boolean;
  input?: { label: string; placeholder?: string; type?: string; match?: string; initial?: string };
  resolve: (v: string | boolean | null) => void;
};
const DialogCtx = createContext<(a: Omit<Ask, 'resolve'>) => Promise<string | boolean | null>>(async () => null);
export function useDialog() {
  const ask = useContext(DialogCtx);
  return {
    confirm: (title: string, body?: ReactNode, opts: { confirm?: string; danger?: boolean } = {}) => ask({ title, body, ...opts }) as Promise<boolean>,
    prompt: (title: string, input: Ask['input'], opts: { body?: ReactNode; confirm?: string; danger?: boolean } = {}) => ask({ title, input, ...opts }) as Promise<string | null>,
  };
}

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head"><h2>{title}</h2><button className="btn ghost sm icon" onClick={onClose} aria-label="Close"><X /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

function AskDialog({ a, close }: { a: Ask; close: (v: string | boolean | null) => void }) {
  const [v, setV] = useState(a.input?.initial ?? '');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const ok = !a.input || (a.input.match ? v === a.input.match : v.length > 0);
  const submit = () => { if (ok) close(a.input ? v : true); };
  return (
    <Modal title={a.title} onClose={() => close(a.input ? null : false)}
      footer={<>
        <button className="btn ghost" onClick={() => close(a.input ? null : false)}>Cancel</button>
        <button className={`btn ${a.danger ? 'danger-solid' : 'primary'}`} disabled={!ok} onClick={submit}>{a.confirm ?? 'Confirm'}</button>
      </>}>
      {a.body && <div className="muted">{a.body}</div>}
      {a.input && (
        <label className="field">
          <span>{a.input.label}</span>
          <input ref={ref} className="input" type={a.input.type ?? 'text'} placeholder={a.input.placeholder} value={v}
            onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} autoComplete={a.input.type === 'password' ? 'current-password' : 'off'} />
        </label>
      )}
    </Modal>
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [asks, setAsks] = useState<Ask[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Math.random();
    setToasts((t) => [...t.slice(-4), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3800);
  }, []);
  const ask = useCallback((a: Omit<Ask, 'resolve'>) => new Promise<string | boolean | null>((resolve) => setAsks((q) => [...q, { ...a, resolve }])), []);
  const top = asks[0];
  return (
    <ToastCtx.Provider value={push}>
      <DialogCtx.Provider value={ask}>
        {children}
        {top && <AskDialog key={asks.length} a={top} close={(v) => { top.resolve(v); setAsks((q) => q.slice(1)); }} />}
        {createPortal(
          <div className="toasts" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast ${t.kind}`}>
                {t.kind === 'ok' ? <CheckCircle2 /> : t.kind === 'error' ? <AlertTriangle /> : <Info />}
                <div className="grow">{t.text}</div>
              </div>
            ))}
          </div>,
          document.body,
        )}
      </DialogCtx.Provider>
    </ToastCtx.Provider>
  );
}

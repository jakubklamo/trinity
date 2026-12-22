import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, X, Terminal, ListOrdered, Ban, Square } from 'lucide-react';
import { api, revalidate } from '../api.ts';
import { useLive } from '../hooks.ts';
import { useAuth } from '../auth.tsx';
import { useToast } from './Feedback.tsx';
import { Dot } from './Bits.tsx';
import { tr } from '../i18n.ts';

export interface Job { id: string; title: string; stack?: string; username?: string; stoppable?: boolean; state: 'queued' | 'running' | 'ok' | 'failed' | 'cancelled'; createdAt: number; startedAt?: number; finishedAt?: number; code?: number; position?: number }
type Run = (method: string, path: string, body?: unknown) => Promise<boolean>;
const Ctx = createContext<Run>(async () => false);
/** Queue a server task (compose action, rollback…). Resolves when it finished, true on success. */
export const useTask = () => useContext(Ctx);

const finished = (s: Job['state']) => s === 'ok' || s === 'failed' || s === 'cancelled';
const dotFor = (s: Job['state']) => (s === 'running' ? 'restarting' : s === 'queued' ? 'inactive' : s === 'ok' ? 'running' : s === 'cancelled' ? 'stopped' : 'error');

/** Docked console for the server-side task queue. Jobs survive navigation and page reloads. */
export function TaskProvider({ children }: { children: ReactNode }) {
  const { can, me, docker } = useAuth();
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [tracked, setTracked] = useState<string[]>([]);
  const [output, setOutput] = useState<Record<string, string>>({});
  const [active, setActive] = useState<string | null>(null);
  const [min, setMin] = useState(false);
  const streams = useRef(new Map<string, Promise<boolean>>());
  const pre = useRef<HTMLPreElement>(null);
  const enabled = !!me && can('operator') && docker;

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try { setJobs(await api.get<Job[]>('/api/jobs')); } catch { /* ignore */ }
  }, [enabled]);
  useEffect(() => { refresh(); }, [refresh]);
  useLive(() => refresh(), (e) => e.type === 'jobs', 150);
  // live events can get lost on the way (proxies, tunnels): while something runs, also ask every few seconds
  const busy = jobs.some((j) => !finished(j.state));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [busy, refresh]);

  /** Follow a job's output; the promise resolves when it ends. */
  const watch = useCallback((id: string, title?: string) => {
    if (streams.current.has(id)) return streams.current.get(id)!;
    const p = (async () => {
      let code = -1;
      let state = '';
      try {
        await api.stream('GET', `/api/jobs/${id}/stream`, undefined, (o) => {
          if (o.t === 'out') setOutput((m) => ({ ...m, [id]: ((m[id] ?? '') + o.d).slice(-200_000) }));
          else if (o.t === 'exit') { code = o.code ?? -1; state = (o as { state?: string }).state ?? ''; }
        });
      } catch (e) { setOutput((m) => ({ ...m, [id]: (m[id] ?? '') + `\n✕ ${(e as Error).message}\n` })); }
      const ok = code === 0;
      if (state !== 'cancelled' && title) { if (ok) toast.ok(`${title} - done`); else toast.error(`${title} - failed`); }
      revalidate('/api/stacks').catch(() => {});
      refresh();
      return ok;
    })();
    streams.current.set(id, p);
    return p;
  }, [toast, refresh]);

  // show work that is still running or waiting when the page loads
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !jobs.length) return;
    seeded.current = true;
    const live = jobs.filter((j) => !finished(j.state));
    if (live.length) { setTracked(live.map((j) => j.id)); live.forEach((j) => watch(j.id)); setActive(live[0].id); setMin(true); }
  }, [jobs, watch]);

  const run = useCallback<Run>(async (method, path, body) => {
    void method;
    const r = await api.post<{ job?: Job; jobs?: Job[] }>(path, body ?? {});
    const list = r.jobs ?? (r.job ? [r.job] : []);
    if (!list.length) { toast.info('Nothing to do'); return true; }
    setJobs((js) => [...list, ...js.filter((j) => !list.some((x) => x.id === j.id))]);
    setTracked((t) => [...t.filter((id) => !list.some((x) => x.id === id)), ...list.map((j) => j.id)]);
    setActive(list[0].id);
    setMin(false);
    if (list.length > 1) toast.info(`${list.length} tasks queued`);
    const results = await Promise.all(list.map((j) => watch(j.id, j.title)));
    return results.every(Boolean);
  }, [toast, watch]);

  const runWithMethod = useCallback<Run>(async (method, path, body) => {
    if (method === 'DELETE') {
      const r = await api.del<{ job: Job }>(path, body);
      setJobs((js) => [r.job, ...js]);
      setTracked((t) => [...t, r.job.id]);
      setActive(r.job.id); setMin(false);
      return watch(r.job.id, r.job.title);
    }
    return run(method, path, body);
  }, [run, watch]);

  const shown = jobs.filter((j) => tracked.includes(j.id) || !finished(j.state)).sort((a, b) => a.createdAt - b.createdAt);
  const current = shown.find((j) => j.id === active) ?? shown.find((j) => j.state === 'running') ?? shown[shown.length - 1];
  useEffect(() => { if (current && !streams.current.has(current.id)) watch(current.id); }, [current, watch]);
  useEffect(() => {
    const el = pre.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [current && output[current.id]]);

  const queued = shown.filter((j) => j.state === 'queued').length;
  const dismiss = (j: Job) => {
    setTracked((t) => t.filter((id) => id !== j.id));
    setJobs((js) => js.filter((x) => x.id !== j.id || !finished(x.state)));
    if (active === j.id) setActive(null);
  };

  return (
    <Ctx.Provider value={runWithMethod}>
      {children}
      {enabled && shown.length > 0 && current && (
        <div className={`console${min ? ' min' : ''}`}>
          {shown.some((j) => j.state === 'running') && <div className="progress"><i /></div>}
          <div className="console-head">
            <Terminal width={15} height={15} className="dim" />
            <div className="console-tabs">
              {shown.map((t) => (
                <button key={t.id} className={`console-tab${t.id === current.id ? ' active' : ''}`} onClick={() => { setActive(t.id); setMin(false); }} title={t.username ? `started by ${t.username}` : undefined}>
                  <Dot state={dotFor(t.state)} />{tr(t.title)}{t.state === 'queued' && <span className="dim">#{t.position}</span>}
                </button>
              ))}
            </div>
            {queued > 0 && <span className="pill hide-sm" title="Tasks run one after another"><ListOrdered width={12} />{queued} queued</span>}
            {current.state === 'running' && current.stoppable && (
              <button className="btn ghost sm" title="Stop this task" onClick={() => api.post(`/api/jobs/${current.id}/cancel`).then(refresh)}><Square />Stop</button>
            )}
            {current.state === 'queued' && (
              <button className="btn ghost sm" title="Remove from queue" onClick={() => api.post(`/api/jobs/${current.id}/cancel`).then(refresh)}><Ban />Cancel</button>
            )}
            <button className="btn ghost sm icon" onClick={() => setMin((m) => !m)} aria-label="Minimise">{min ? <ChevronUp /> : <ChevronDown />}</button>
            <button className="btn ghost sm icon" aria-label="Close" title={finished(current.state) ? 'Close' : 'Still working: minimise'}
              onClick={() => (finished(current.state) ? dismiss(current) : setMin(true))}><X /></button>
          </div>
          <pre ref={pre}>{output[current.id] || (current.state === 'queued' ? `Waiting in queue (#${current.position})…` : 'Starting…')}</pre>
        </div>
      )}
    </Ctx.Provider>
  );
}

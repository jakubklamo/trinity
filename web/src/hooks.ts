import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ApiError, cached, revalidate, subscribe } from './api.ts';
import { currentHost, subscribeHost, hostEpoch } from './host.ts';

/** Fetch with in-memory cache: instant on revisit, refreshes in the background. */
export function useApi<T>(path: string | null, opts: { interval?: number } = {}) {
  const key = path ?? '';
  const data = useSyncExternalStore(useCallback((f) => subscribe(key, f), [key]), () => (path ? cached<T>(key) : undefined));
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  // switching Docker servers empties the cache: fetch again
  const epoch = useSyncExternalStore(subscribeHost, hostEpoch);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try { await revalidate<T>(path); setError(null); } catch (e) { setError(e as ApiError); } finally { setLoading(false); }
  }, [path, epoch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    if (!opts.interval || !path) return;
    const t = setInterval(() => { if (!document.hidden) reload(); }, opts.interval);
    return () => clearInterval(t);
  }, [opts.interval, path, reload]);
  return { data, error, loading, reload };
}

type LiveEvent = { type: string; action?: string; id?: string; stack?: string; project?: string; name?: string };
const liveSubs = new Set<(e: LiveEvent) => void>();
let source: EventSource | null = null;
let remote: EventSource | null = null;
const onMessage = (m: MessageEvent) => { try { const e = JSON.parse(m.data); liveSubs.forEach((f) => f(e)); } catch { /* ignore */ } };
function ensureSource() {
  if (typeof EventSource === 'undefined') return;
  if (!source) { source = new EventSource('/api/events'); source.onmessage = onMessage; }
  // a remote server's docker events come through its own stream
  const h = currentHost();
  if (h !== 'local' && !remote) { remote = new EventSource(`/api/events?host=${encodeURIComponent(h)}`); remote.onmessage = onMessage; }
}
subscribeHost(() => { remote?.close(); remote = null; ensureSource(); });
export function closeLive() { source?.close(); source = null; remote?.close(); remote = null; }

/** Server push (docker events, stack changes). Calls `fn` debounced. */
export function useLive(fn: (e: LiveEvent) => void, filter?: (e: LiveEvent) => boolean, delay = 400) {
  const ref = useRef(fn);
  ref.current = fn;
  const filterRef = useRef(filter);
  filterRef.current = filter;
  useEffect(() => {
    ensureSource();
    let t: ReturnType<typeof setTimeout> | undefined;
    const h = (e: LiveEvent) => {
      if (filterRef.current && !filterRef.current(e)) return;
      clearTimeout(t);
      t = setTimeout(() => ref.current(e), delay);
    };
    liveSubs.add(h);
    return () => { liveSubs.delete(h); clearTimeout(t); };
  }, [delay]);
}

export function useNow(interval = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), interval); return () => clearInterval(t); }, [interval]);
  return now;
}

export function useLocalStorage<T>(key: string, initial: T) {
  const read = useCallback((): T => {
    try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : initial; } catch { return initial; }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [v, setV] = useState<T>(read);
  // keep every component using the same key in sync (same tab and other tabs)
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent).detail === key || (e as StorageEvent).key === key) setV(read()); };
    window.addEventListener('trinity-storage', h);
    window.addEventListener('storage', h);
    return () => { window.removeEventListener('trinity-storage', h); window.removeEventListener('storage', h); };
  }, [key, read]);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    setV((prev) => {
      const val = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* full */ }
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('trinity-storage', { detail: key })));
      return val;
    });
  }, [key]);
  return [v, set] as const;
}

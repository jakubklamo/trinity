import { currentHost, subscribeHost } from './host.ts';
import { tr } from './i18n.ts';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Listener = (e: ApiError) => void;
const authListeners = new Set<Listener>();
export const onAuthError = (fn: Listener) => { authListeners.add(fn); return () => { authListeners.delete(fn); }; };

async function raw(method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const res = await fetch(path, {
    method,
    signal,
    credentials: 'same-origin',
    headers: { 'x-trinity': '1', ...(currentHost() !== 'local' ? { 'x-trinity-host': currentHost() } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText, code: string | undefined;
    try { const j = await res.json(); msg = j.error ?? msg; code = j.code; } catch { /* not json */ }
    const err = new ApiError(res.status, tr(msg), code);
    if (res.status === 401 && path !== '/api/auth/me' && !path.startsWith('/api/auth/')) authListeners.forEach((l) => l(err));
    if (code === 'SETUP_REQUIRED') authListeners.forEach((l) => l(err));
    throw err;
  }
  return res;
}

export const api = {
  get: async <T,>(path: string, signal?: AbortSignal) => (await raw('GET', path, undefined, signal)).json() as Promise<T>,
  post: async <T,>(path: string, body: unknown = {}) => (await raw('POST', path, body)).json() as Promise<T>,
  put: async <T,>(path: string, body: unknown) => (await raw('PUT', path, body)).json() as Promise<T>,
  patch: async <T,>(path: string, body: unknown) => (await raw('PATCH', path, body)).json() as Promise<T>,
  del: async <T,>(path: string, body?: unknown) => (await raw('DELETE', path, body)).json() as Promise<T>,

  /** NDJSON action stream (compose output). */
  async stream(method: string, path: string, body: unknown, onLine: (o: { t: string; d?: string; code?: number; message?: string }) => void, signal?: AbortSignal) {
    const res = await raw(method, path, body, signal);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (line.trim()) onLine(JSON.parse(line));
      }
    }
  },

  /** Plain text stream (logs). */
  async text(path: string, onChunk: (s: string) => void, signal: AbortSignal) {
    const res = await raw('GET', path, undefined, signal);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      onChunk(dec.decode(value, { stream: true }));
    }
  },
};

// ── tiny stale-while-revalidate cache ──
const cache = new Map<string, unknown>();
const subs = new Map<string, Set<() => void>>();
export const cached = <T,>(key: string) => cache.get(key) as T | undefined;
export function setCached(key: string, v: unknown) { cache.set(key, v); subs.get(key)?.forEach((f) => f()); }
export function subscribe(key: string, f: () => void) {
  if (!subs.has(key)) subs.set(key, new Set());
  subs.get(key)!.add(f);
  return () => { subs.get(key)!.delete(f); };
}
export async function revalidate<T>(key: string) {
  const v = await api.get<T>(key);
  setCached(key, v);
  return v;
}
export const clearCache = () => cache.clear();
// switching servers: drop what came from the old server (the paths the server forwards to agents, as in
// hosts/proxy.ts); servers, notifications, version… stay, so the sidebar does not flicker
const PER_SERVER = /^\/api\/(stacks|stacks-bulk|containers|jobs|updates|docker|resources|backup|schedules|metrics|system|events)(\/|\?|$)/;
subscribeHost(() => { for (const k of [...cache.keys()]) if (PER_SERVER.test(k) && !k.includes('host=local')) cache.delete(k); });

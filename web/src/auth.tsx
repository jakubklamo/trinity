import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, clearCache, onAuthError } from './api.ts';
import { closeLive } from './hooks.ts';
import { useDialog } from './ui/Feedback.tsx';
import type { Me, Role } from './types.ts';

interface AuthState {
  me: Me | null;
  ready: boolean;
  refresh: () => Promise<Me | null>;
  logout: () => Promise<void>;
  can: (role: Role) => boolean;
  /** May see Docker management (admins always). */
  docker: boolean;
  /** Asks for the password if needed, so .env and similar can be opened. Returns false if cancelled. */
  elevate: () => Promise<boolean>;
  /** Runs a request; when the server wants the password first, asks for it and tries again. Undefined if cancelled. */
  confirmed: <T,>(fn: () => Promise<T>) => Promise<T | undefined>;
}
const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);
const rank: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const elevatedUntil = useRef(0);
  const dialog = useDialog();

  const refresh = useCallback(async () => {
    try {
      const m = await api.get<Me>('/api/auth/me');
      setMe(m);
      return m;
    } catch (e) {
      if ((e as ApiError).status === 401) setMe(null);
      return null;
    } finally { setReady(true); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => onAuthError(() => { refresh(); }), [refresh]);

  const logout = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => {});
    closeLive();
    clearCache();
    setMe(null);
  }, []);

  const can = useCallback((r: Role) => !!me && rank[me.user.role] >= rank[r], [me]);

  const elevate = useCallback(async () => {
    if (elevatedUntil.current > Date.now() + 5000) return true;
    for (;;) {
      const pw = await dialog.prompt('Confirm it is you', { label: me?.user.sso ? 'Password or 2FA code' : 'Password', type: 'password' }, {
        body: 'Secrets and sign-in settings are protected. Enter your password to unlock them for 5 minutes.', confirm: 'Unlock',
      });
      if (pw === null) return false;
      try {
        const r = await api.post<{ elevatedUntil: number }>('/api/auth/elevate', { password: pw });
        elevatedUntil.current = r.elevatedUntil;
        return true;
      } catch (e) {
        if ((e as ApiError).status !== 401) throw e;
      }
    }
  }, [dialog, me?.user.sso]);

  const confirmed = useCallback(async <T,>(fn: () => Promise<T>) => {
    try { return await fn(); } catch (e) {
      if ((e as ApiError).code !== 'ELEVATION_REQUIRED') throw e;
      elevatedUntil.current = 0;
      return (await elevate()) ? fn() : undefined;
    }
  }, [elevate]);

  const docker = !!me?.user.dockerAccess;
  return <Ctx.Provider value={{ me, ready, refresh, logout, can, docker, elevate, confirmed }}>{children}</Ctx.Provider>;
}

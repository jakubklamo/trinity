import { useCallback } from 'react';
import { api, setCached, cached } from './api.ts';
import { useApi } from './hooks.ts';

export interface Prefs { theme?: string; hiddenStacks?: string[]; collapsedStacks?: string[]; stacksCompact?: boolean; showHidden?: boolean; latency?: boolean }
const KEY = '/api/account/prefs';

/** Per-user preferences stored on the server, so they follow the user to every device. */
export function usePrefs() {
  const { data } = useApi<Prefs>(KEY);
  const update = useCallback(async (patch: Partial<Prefs>) => {
    setCached(KEY, { ...(cached<Prefs>(KEY) ?? {}), ...patch });
    try { setCached(KEY, await api.patch<Prefs>(KEY, patch)); } catch { /* keep optimistic value */ }
  }, []);
  return [data ?? {}, update, !!data] as const;
}
export const savePrefs = (patch: Partial<Prefs>) => api.patch<Prefs>(KEY, patch).then((p) => setCached(KEY, p)).catch(() => {});

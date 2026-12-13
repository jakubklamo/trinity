// Which Docker server the Docker pages talk to ('local' = this Trinity). Changing it remounts the pages.
const KEY = 'trinity.host';
let current = localStorage.getItem(KEY) || 'local';
let epoch = 0;
const subs = new Set<() => void>();

export const currentHost = () => current;
export const hostEpoch = () => epoch;
export const subscribeHost = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function setHost(id: string) {
  if (id === current) return;
  current = id;
  localStorage.setItem(KEY, id);
  epoch++;
  subs.forEach((f) => f());
}

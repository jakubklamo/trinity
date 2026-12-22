import { locale, t } from './i18n.ts';
export function bytes(n: number) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
export function ago(ts: number | string | null | undefined) {
  if (!ts) return t('never');
  const at = typeof ts === 'string' ? Date.parse(ts) : ts < 1e12 ? ts * 1000 : ts;
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 45) return 'just now';
  const steps: [number, string, Intl.RelativeTimeFormatUnit][] = [[60, 'min', 'minute'], [24, 'h', 'hour'], [30, 'd', 'day'], [12, 'mo', 'month'], [Infinity, 'y', 'year']];
  let v = s / 60;
  for (const [k, l, unit] of steps) { if (v < k) return locale ? new Intl.RelativeTimeFormat(locale, { style: 'short' }).format(-Math.round(v), unit) : `${Math.round(v)} ${l} ago`; v /= k; }
  return '';
}
export const dateTime = (ts: number) => new Date(ts).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
export function duration(sec: number) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** "4.5/8 GB": both values in the unit of the total. */
export function bytesPair(used: number, total: number) {
  if (!total) return bytes(used);
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(total) / Math.log(1024)), u.length - 1);
  const f = (n: number) => { const v = n / 1024 ** i; return v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ''); };
  return `${f(used)}/${f(total)} ${u[i]}`;
}
export const speed = (n: number) => `${bytes(n)}/s`;
export function eta(sec: number) {
  if (sec < 0 || !isFinite(sec)) return '∞';
  if (sec < 60) return `${sec}s`;
  return duration(sec);
}

// Languages. The source is plain English; i18n/transform.mjs wraps its texts in t() while building, and the
// dictionaries in locales/ map the English wording to the translation. What is missing stays English.
import { createElement, Fragment, type ReactNode } from 'react';

export const LANGS = { en: 'English', sk: 'Slovenčina', cs: 'Čeština', de: 'Deutsch', pl: 'Polski', it: 'Italiano', es: 'Español', fr: 'Français' } as const;
export type Lang = keyof typeof LANGS;

const known = (s?: string | null): Lang | undefined => { const l = s?.slice(0, 2).toLowerCase(); return l && l in LANGS ? l as Lang : undefined; };
/** What was chosen, otherwise the first language of the browser that there is a translation for. */
export const lang: Lang = known(localStorage.getItem('trinity.lang')) ?? navigator.languages?.map(known).find(Boolean) ?? 'en';
/** For dates and numbers: English keeps the regional format of the browser. */
export const locale = lang === 'en' ? undefined : lang;
/** Texts are also used in constants, so another language takes a reload. */
export function setLang(l: Lang) { localStorage.setItem('trinity.lang', l); location.reload(); }

let dict: Record<string, string> = {};
const FILES = import.meta.glob<{ default: Record<string, string> }>('./locales/*.json');
export async function loadLang() {
  document.documentElement.lang = lang;
  try { dict = (await FILES[`./locales/${lang}.json`]?.())?.default ?? {}; } catch { /* offline: English */ }
}

const rules = new Intl.PluralRules(lang);
const HOLE = /\{s?(\d+)\}/g;

/** `count` picks the form when a translation has several: "one|other", or "one|few|many" in Slavic languages. */
export function t(key: string, args?: unknown[], count?: unknown): string {
  let s = dict[key] ?? key;
  if (count !== undefined && s !== key && s.includes('|')) {
    const forms = s.split('|'), r = rules.select(Number(count));
    s = forms[r === 'one' ? 0 : r === 'few' ? 1 : forms.length - 1];
  }
  if (!args) return s;
  const show = (a: unknown) => (a === null || a === undefined || typeof a === 'boolean' ? '' : a);
  if (!args.some((a) => a !== null && typeof a === 'object')) return s.replace(HOLE, (_, i: string) => String(show(args[Number(i)])));
  // with elements among the values the result is elements too; typed as text because that is what callers mostly get
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of s.matchAll(HOLE)) { out.push(s.slice(at, m.index), show(args[Number(m[1])]) as ReactNode); at = m.index + m[0].length; }
  return createElement(Fragment, null, ...out, s.slice(at)) as unknown as string;
}

let patterns: { re: RegExp; order: number[]; key: string }[] | undefined;
/** A finished sentence from the server: looked up as it is, or matched against the texts that have values in them. */
export function tr(text: string): string {
  if (lang === 'en' || !text) return text;
  if (dict[text] !== undefined) return t(text);
  patterns ??= Object.keys(dict).filter((k) => /\{s?\d+\}/.test(k) && k.replace(HOLE, '').replace(/\W/g, '').length > 5)
    .map((key) => ({ key, order: [...key.matchAll(HOLE)].map((m) => Number(m[1])), re: new RegExp(`^${key.split(HOLE).map((x, i) => (i % 2 ? '([^]*?)' : x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')}$`) }));
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (!m) continue;
    const args: string[] = [];
    p.order.forEach((n, i) => { args[n] = m[i + 1]; });
    return t(p.key, args, args.find((a) => /^\d+$/.test(a ?? '')));
  }
  return text;
}

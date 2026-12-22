// npm run i18n: compares the dictionaries with the texts in the source. `npm run i18n -- sk` lists what Slovak lacks.
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transform } from './transform.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f, dir = root) => readFileSync(dir + f, 'utf8');
/** Plural forms a translation may have, in the order of src/i18n.ts. */
export const FORMS = { sk: 3, cs: 3, pl: 3, de: 2, it: 2, es: 2, fr: 2 };

/** Every text of the interface. Texts that come from the server are only in the dictionaries. */
export function texts(dir = root) {
  const out = new Set();
  for (const f of globSync('src/**/*.{ts,tsx}', { cwd: dir })) if (!/[\\/](i18n|catalog)\.ts$/.test(f)) for (const x of transform(read(f, dir), f).found) out.add(x.key);
  return [...out];
}

/** What is wrong with one translation, or nothing. */
export function problem(lang, key, value) {
  if (/[–—]/.test(value)) return 'long dash';
  const forms = value.split('|');
  if (forms.length > 1 && !key.includes('|') && forms.length !== FORMS[lang]) return `${forms.length} plural forms instead of ${FORMS[lang]}`;
  const holes = (s) => [...new Set(s.match(/\{\d\}/g))].sort().join('');
  // "{0} day{s1}": the ending disappears, and one form may leave out the number
  if (!/\{s\d\}/.test(key) && forms.some((f) => holes(f) !== holes(key))) return 'different {values}';
}

export const dictionary = (lang) => JSON.parse(read(`src/locales/${lang}.json`));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = texts();
  for (const lang of Object.keys(FORMS)) {
    const dict = dictionary(lang), wrong = Object.entries(dict).filter(([k, v]) => problem(lang, k, v)), missing = all.filter((k) => dict[k] === undefined);
    console.log(`${lang}: ${Object.keys(dict).length} translated, ${missing.length} the same as in English or missing, ${wrong.length} wrong`);
    for (const [k, v] of wrong) console.log(`  ${problem(lang, k, v)}: ${k} -> ${v}`);
    if (process.argv[2] === lang) for (const k of missing) console.log(`  ${k}`);
    if (wrong.length) process.exitCode = 1;
  }
}

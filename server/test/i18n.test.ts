import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error plain JavaScript, it runs inside the Vite build
import { dictionary, FORMS, problem, texts } from '../../web/i18n/check.mjs';
// @ts-expect-error
import { transform } from '../../web/i18n/transform.mjs';

test('the dictionaries keep the values, the plural forms and short dashes', () => {
  const used: string[] = texts();
  assert.ok(used.length > 1400, `only ${used.length} texts found`);
  for (const lang of Object.keys(FORMS)) {
    const dict: Record<string, string> = dictionary(lang);
    assert.deepEqual(Object.entries(dict).filter(([k, v]) => problem(lang, k, v)), [], lang);
    const missing = used.filter((k) => dict[k] === undefined).length;
    assert.ok(missing < used.length / 4, `${lang} lacks ${missing} of ${used.length} texts`);
  }
  assert.ok(problem('sk', '{0} stacks', 'stacky'));
  assert.ok(problem('sk', 'a', 'a|b'));
});

test('texts are wrapped, values and plurals stay values', () => {
  const run = (code: string) => transform(`export const A = ({ n, name }) => ${code};`, 'a.tsx');
  assert.deepEqual(run('<p>{n} server{n === 1 ? "" : "s"} found</p>').found.map((f: { key: string }) => f.key), ['{0} server{s1} found']);
  assert.deepEqual(run('<input placeholder="Search" className="input big" value={name} />').found.map((f: { key: string }) => f.key), ['Search']);
  assert.equal(run('<i className="dot" />').found.length, 0);
});

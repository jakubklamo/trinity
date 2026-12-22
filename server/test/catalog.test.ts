import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { CATALOG } from '../../web/src/pages/docker/catalog.ts';
import { combine } from '../../web/src/pages/docker/combine.ts';

interface Compose { services: Record<string, { image?: string; build?: unknown; container_name?: string; volumes?: string[]; configs?: { source: string }[]; networks?: string[]; depends_on?: string[] | object }>; volumes?: object; networks?: object; configs?: object }

test('every app in the catalog is a compose file that holds together', () => {
  assert.equal(new Set(CATALOG.map((t) => t.id)).size, CATALOG.length, 'ids are unique');
  assert.equal(new Set(CATALOG.map((t) => t.name)).size, CATALOG.length, 'names are unique');
  for (const t of CATALOG) {
    assert.doesNotMatch(JSON.stringify(t), /[\u2013\u2014]/, `${t.id}: long dash`);
    if (!t.compose) { assert.ok(t.guide?.length, t.id); continue; }
    const c = parse(t.compose) as Compose;
    const names = Object.keys(c.services);
    for (const [n, s] of Object.entries(c.services)) {
      assert.ok(s.image || s.build, `${t.id}/${n}: no image`);
      for (const v of s.volumes ?? []) { const src = typeof v === 'string' ? v.split(':')[0] : ''; if (/^[a-z][\w-]*$/i.test(src)) assert.ok(src in (c.volumes ?? {}), `${t.id}/${n}: volume ${src} is not declared`); }
      for (const x of s.configs ?? []) assert.ok(x.source in (c.configs ?? {}), `${t.id}/${n}: config ${x.source}`);
      for (const d of Array.isArray(s.depends_on) ? s.depends_on : Object.keys(s.depends_on ?? {})) assert.ok(names.includes(d), `${t.id}/${n}: depends on ${d}`);
    }
  }
});

test('any two new apps can be put into one stack', () => {
  const pick = ['prometheus', 'docmost', 'authentik'].map((id) => CATALOG.find((t) => t.id === id)!);
  const c = parse(combine(pick).compose) as Compose;
  assert.deepEqual(Object.keys(c.services).length, 2 + 3 + 3);
  assert.deepEqual([Object.keys(c.volumes!), Object.keys(c.configs!)], [['prometheus-data', 'docmost-storage'], ['prometheus']]);
});

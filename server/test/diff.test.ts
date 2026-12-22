import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, hunks } from '../../web/src/diff.ts';

test('the difference of two files, line by line', () => {
  const show = (a: string, b: string) => diffLines(a, b).map((l) => l.t + l.s);
  assert.deepEqual(show('a\nb\nc', 'a\nx\nc'), [' a', '-b', '+x', ' c']);
  assert.deepEqual(show('a\nb', 'a\nb\nc'), [' a', ' b', '+c']);
  assert.deepEqual(show('a\nb\nc\nd', 'b\nd\ne'), ['-a', ' b', '-c', ' d', '+e']);
  const long = Array.from({ length: 30 }, (_, i) => String(i));
  const h = hunks(diffLines(long.join('\n'), long.map((x) => (x === '15' ? 'new' : x)).join('\n')));
  assert.deepEqual(h.map((l) => l && l.t + l.s), [null, ' 12', ' 13', ' 14', '-15', '+new', ' 16', ' 17', ' 18', null]);
});

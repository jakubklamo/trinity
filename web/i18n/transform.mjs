// Finds the texts of the interface and wraps them in a translation call while building, so the source stays plain
// English. A text is looked up by its English wording; one that has no translation simply stays English.
import { parseAst } from 'vite';

const NO_ATTR = new Set(['className', 'id', 'key', 'type', 'to', 'href', 'src', 'name', 'value', 'role', 'htmlFor', 'target', 'rel', 'method', 'style', 'icon', 'autoComplete', 'inputMode', 'pattern', 'path', 'lang', 'viewBox', 'd', 'fill', 'stroke', 'transform']);
const NO_CALL = /^(api\.\w+|useApi|revalidate|cached|setCached|subscribe|navigate|nav|t|localStorage\.\w+|sessionStorage\.\w+|fetch|URLSearchParams|RegExp|Set|.*\.(includes|startsWith|endsWith|split|join|replace|replaceAll|test|exec|match|matchAll|indexOf|getItem|setItem|removeItem|addEventListener|removeEventListener|querySelector|querySelectorAll|closest|getPropertyValue|setProperty|createElement|getContext|get|set|has|append|localeCompare|padStart|matches|writeln|write))$/;
const human = (s) => /[A-Za-z]{2}/.test(s) && (/^\W*[A-Z][a-z]/.test(s) || /[A-Za-z,.:)}]\s+[\w("“{]/.test(s) || /\s[A-Za-z]{2}/.test(s)) && !/^(https?:|\/|\.|#|di:|[\w-]+=|--|[\d.]+(px|ms|%))/.test(s) && !/[;{]\s*$|=>|^[a-z-]+\([^ ]*\)$/.test(s);

/** Whitespace of JSX text the way React reads it. */
function clean(raw) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  return lines.map((l, i) => { let x = l.replace(/\t/g, ' '); if (i) x = x.replace(/^ +/, ''); if (i < lines.length - 1) x = x.replace(/ +$/, ''); return x; }).filter(Boolean).join(' ');
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…', rarr: '→' };
const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));
const js = (s) => JSON.stringify(s);

/** `n === 1 ? '' : 's'`: the plural ending of an English word, and what is counted. */
function plural(e) {
  if (e.type !== 'ConditionalExpression' || e.test.type !== 'BinaryExpression') return null;
  const lit = (x) => x.type === 'Literal' && typeof x.value === 'string' && /^(|e?s|y|ies|is|are|has|have|it|them|was|were|this|these)$/.test(x.value);
  const one = e.test.right.type === 'Literal' && e.test.right.value === 1;
  return one && lit(e.consequent) && lit(e.alternate) ? e.test.left : null;
}

export function transform(code, file, all = false) {
  const ast = parseAst(code, { lang: file.endsWith('x') ? 'tsx' : 'ts' }, file);
  const edits = [], found = [];
  const line = (pos) => code.slice(0, pos).split('\n').length;
  const render = (s, e, skip) => {
    let out = '', at = s;
    for (const x of edits.filter((x) => x !== skip && x.start >= s && x.end <= e && !(skip && x.start <= skip.start && x.end >= skip.end)).sort((a, b) => a.start - b.start || b.end - a.end)) {
      if (x.start < at) continue;
      out += code.slice(at, x.start) + x.make(); at = x.end;
    }
    return out + code.slice(at, e);
  };
  /** parts: strings and expression nodes to a message with {0}, {1}… and {s} for a plural ending */
  const message = (parts, pos, kind, wrap) => {
    let key = '', count = null; const args = [], notes = [];
    for (const p of parts) {
      if (typeof p === 'string') { key += p; continue; }
      const c = plural(p);
      if (c && !count) count = c;
      key += c ? `{s${args.length}}` : `{${args.length}}`;
      args.push(p); notes.push(code.slice(p.start, p.end).replace(/\s+/g, ' ').slice(0, 60));
    }
    found.push({ key, kind, file, line: line(pos), notes });
    return () => wrap(`__t(${[js(key), ...(args.length ? [`[${args.map((a) => render(a.start, a.end)).join(', ')}]`] : []), ...(count ? [render(count.start, count.end)] : [])].join(', ')})`);
  };

  const children = (node) => {
    const parts = [];
    for (const c of node.children) {
      if (c.type === 'JSXText') { const v = decode(clean(code.slice(c.start, c.end))); if (v) parts.push({ text: v, start: c.start, end: c.end }); }
      else if (c.type === 'JSXExpressionContainer') {
        const e = c.expression;
        if (e.type === 'JSXEmptyExpression') continue;
        if (e.type === 'Literal' && typeof e.value === 'string') parts.push({ text: e.value, start: c.start, end: c.end, literal: true });
        else parts.push({ node: e, start: c.start, end: c.end });
      } else parts.push({ node: c, start: c.start, end: c.end });
    }
    const isWord = (p) => p.text !== undefined && /[A-Za-z]{2}/.test(p.text);
    let a = parts.findIndex(isWord), b = parts.findLastIndex(isWord);
    if (a < 0) return;
    // "{n} servers": a value right next to the words belongs to the sentence, icons and blocks around it do not
    const value = (p) => p.node && !/^JSX/.test(p.node.type) && !(p.node.type === 'LogicalExpression') && !(p.node.type === 'ConditionalExpression' && !plural(p.node) && /JSX/.test(p.node.consequent.type + p.node.alternate.type));
    while (a > 0 && (value(parts[a - 1]) || (parts[a - 1].text !== undefined && a > 1 && value(parts[a - 2])))) a--;
    while (b < parts.length - 1 && (value(parts[b + 1]) || (parts[b + 1].text !== undefined && /\S/.test(parts[b + 1].text)))) b++;
    const seg = parts.slice(a, b + 1).map((p) => p.text ?? p.node);
    const s = parts[a].start, e = parts[b].end;
    let lead = '', trail = '';
    if (typeof seg[0] === 'string') { lead = /^[\s·:]*/.exec(seg[0])[0]; seg[0] = seg[0].slice(lead.length); }
    if (typeof seg.at(-1) === 'string') { trail = /[\s·]*$/.exec(seg.at(-1))[0]; seg[seg.length - 1] = seg.at(-1).slice(0, seg.at(-1).length - trail.length); }
    if (!seg.some((p) => typeof p === 'string' && /[A-Za-z]{2}/.test(p))) return;
    const ed = { start: s, end: e };
    ed.make = message(seg, s, 'jsx', (call) => `${lead ? `{${js(lead)}}` : ''}{${call}}${trail ? `{${js(trail)}}` : ''}`);
    edits.push(ed);
    for (const p of parts.slice(a, b + 1)) if (p.literal) p.done = true;
    return new Set(parts.slice(a, b + 1).filter((p) => p.literal).map((p) => p.start));
  };

  const visit = (node, parent, ctx) => {
    if (!node || typeof node.type !== 'string') return;
    if (/^(Import|ExportAll|TS(?!As|NonNull|Satisfies))/.test(node.type) && node.type !== 'ImportExpression') return;
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
      const done = children(node);
      if (node.openingElement) visit(node.openingElement, node, {});
      for (const c of node.children) if (!(done?.has(c.start) && c.type === 'JSXExpressionContainer')) visit(c, node, {});
      return;
    }
    if (node.type === 'JSXAttribute') {
      if (NO_ATTR.has(node.name.name)) { if (node.value?.type === 'JSXExpressionContainer') visit(node.value, node, { no: true }); return; }
      if (node.value?.type === 'Literal') {
        const v = decode(code.slice(node.value.start + 1, node.value.end - 1));
        if (human(v) || all) edits.push({ start: node.value.start, end: node.value.end, make: message([v], node.start, node.name.name, (c) => `{${c}}`) });
        return;
      }
    }
    if (node.type === 'Literal' && typeof node.value === 'string') {
      if (!ctx.no && human(node.value)) edits.push({ start: node.start, end: node.end, make: message([node.value], node.start, 'text', (c) => c) });
      return;
    }
    if (node.type === 'TemplateLiteral') {
      const text = node.quasis.map((q) => q.value.cooked);
      if (!ctx.no && human(text.join('{0}')) && !/^[a-z-]+ ?$/.test(text[0]) && text.some((x) => /[A-Za-z]{2}/.test(x))) {
        const parts = text.flatMap((x, i) => [x, ...(node.expressions[i] ? [node.expressions[i]] : [])]).filter((x) => x !== '');
        const ed = { start: node.start, end: node.end }; ed.make = message(parts, node.start, 'template', (c) => c); edits.push(ed);
      }
      for (const e of node.expressions) visit(e, node, ctx);
      return;
    }
    if (node.type === 'TaggedTemplateExpression') return;
    if (node.type === 'CallExpression' || node.type === 'NewExpression') {
      const name = code.slice(node.callee.start, node.callee.end).replace(/\s+/g, '').replace(/\?\./g, '.');
      visit(node.callee, node, ctx);
      if (name === 't' && node.arguments[0]?.type === 'Literal') found.push({ key: node.arguments[0].value, kind: 't()', file, line: line(node.start), notes: [] });
      const no = NO_CALL.test(name);
      node.arguments.forEach((x, i) => visit(x, node, no && !(i && /function|Arrow/i.test(x.type)) && !/Arrow|Function/.test(x.type) ? { no: true } : {}));
      return;
    }
    if (node.type === 'BinaryExpression' && node.operator !== '+') { visit(node.left, node, { no: true }); visit(node.right, node, { no: true }); return; }
    if (node.type === 'SwitchCase') { node.consequent.forEach((c) => visit(c, node, ctx)); return; }
    if (node.type === 'Property' || node.type === 'PropertyDefinition') { if (node.computed) visit(node.key, node, { no: true }); visit(node.value, node, /^(className|id|key|type|icon|path|url|href|color|background|font\w*|grid\w*|transition|transform|border\w*|method|placeItems)$/.test(node.key.name ?? node.key.value ?? '') ? { no: true } : ctx); return; }
    if (node.type === 'MemberExpression') { visit(node.object, node, ctx); if (node.computed) visit(node.property, node, { no: true }); return; }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'type' || k === 'typeAnnotation' || k === 'typeArguments' || k === 'typeParameters' || k === 'returnType') continue;
      if (Array.isArray(v)) v.forEach((x) => visit(x, node, ctx)); else if (v && typeof v === 'object') visit(v, node, ctx);
    }
  };
  visit(ast, null, {});
  return { code: edits.length ? render(0, code.length) : code, found };
}

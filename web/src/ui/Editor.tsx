import CodeMirror from '@uiw/react-codemirror';
import { yaml } from '@codemirror/lang-yaml';
import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { EditorView, keymap, ViewPlugin, MatchDecorator, Decoration, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { autocompletion } from '@codemirror/autocomplete';
import { composeCompletions, composeHover } from './composeHelp.ts';
import { tags as t } from '@lezer/highlight';
import { useMemo } from 'react';

const theme = EditorView.theme({
  '&': { backgroundColor: 'var(--editor-bg)', color: 'var(--fg)' },
  '.cm-content': { fontFamily: 'var(--mono)', caretColor: 'var(--accent)', padding: '12px 0' },
  '.cm-gutters': { backgroundColor: 'var(--editor-bg)', color: 'var(--fg-4)', border: 'none', borderRight: '1px solid var(--line)' },
  '.cm-activeLine': { backgroundColor: 'rgba(var(--accent-rgb), .03)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-2)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(var(--accent-rgb), .18) !important' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-matchingBracket': { backgroundColor: 'rgba(var(--accent-rgb), .14)', outline: 'none' },
  '.cm-foldPlaceholder': { background: 'var(--bg-3)', border: '1px solid var(--line-2)', color: 'var(--fg-3)' },
  '.cm-tooltip': { background: 'var(--bg-2)', border: '1px solid var(--line-2)' },
  '.cm-searchMatch': { backgroundColor: 'rgba(var(--accent-rgb), .22)' },
  '.cm-panels': { background: 'var(--bg-2)', color: 'var(--fg)', borderTop: '1px solid var(--line-2)' },
  '.cm-var': { color: '#c79bff' },
  '.cm-help': { padding: '8px 10px', maxWidth: '340px', fontSize: '12.5px', lineHeight: '1.5', color: 'var(--fg-2)', fontFamily: 'var(--sans, inherit)' },
  '.cm-help b': { color: 'var(--fg)', fontFamily: 'var(--mono)', fontWeight: '500' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { background: 'var(--bg-4)', color: 'var(--fg)' },
  '.cm-completionInfo': { padding: '8px 10px', maxWidth: '320px', color: 'var(--fg-2)' },
});

/** ${VARIABLES} stand out: they come from .env. */
const vars = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  m = new MatchDecorator({ regexp: /\$\{[^}\n]+\}|\$[A-Z_][A-Z0-9_]*/g, decoration: Decoration.mark({ class: 'cm-var' }) });
  constructor(v: EditorView) { this.decorations = this.m.createDeco(v); }
  update(u: ViewUpdate) { this.decorations = this.m.updateDeco(u, this.decorations); }
}, { decorations: (v) => v.decorations });

// keys, strings, numbers and booleans in their own colours (from the theme)
const mono = HighlightStyle.define([
  { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--info)', fontWeight: '500' },
  { tag: [t.string, t.special(t.string), t.content], color: 'var(--ok)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--warn)' },
  { tag: t.comment, color: 'var(--fg-4)', fontStyle: 'italic' },
  { tag: [t.keyword, t.operator, t.punctuation, t.separator], color: 'var(--fg-3)' },
  { tag: [t.variableName, t.labelName, t.typeName], color: 'var(--fg)' },
  { tag: t.meta, color: 'var(--fg-3)' },
]);

export default function Editor({ value, onChange, lang = 'yaml', onSave, readOnly }: { value: string; onChange?: (v: string) => void; lang?: 'yaml' | 'env'; onSave?: () => void; readOnly?: boolean }) {
  const ext = useMemo(() => [
    lang === 'yaml' ? yaml() : StreamLanguage.define(properties),
    ...(lang === 'yaml' ? [vars, composeHover, autocompletion({ override: [composeCompletions], icons: false })] : []),
    syntaxHighlighting(mono),
    keymap.of(onSave ? [{ key: 'Mod-s', preventDefault: true, run: () => { onSave(); return true; } }] : []),
    EditorView.lineWrapping,
  ], [lang, onSave]);
  return (
    <CodeMirror value={value} onChange={onChange} extensions={ext} theme={theme} readOnly={readOnly}
      basicSetup={{ highlightActiveLine: !readOnly, foldGutter: true, autocompletion: false, tabSize: 2 }} />
  );
}

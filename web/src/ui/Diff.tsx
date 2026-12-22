import { hunks, type Line } from '../diff.ts';

/** Changed lines with a little context. */
export function Diff({ lines }: { lines: Line[] }) {
  return (
    <div className="diff mono">{hunks(lines).map((l, i) => (
      l ? <div key={i} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : undefined}><i>{l.t}</i>{l.s || ' '}</div> : <div key={i} className="gap">⋯</div>
    ))}</div>
  );
}

/** Git's own output, colored. */
export function Patch({ text }: { text: string }) {
  if (!text.trim()) return <span className="dim">Nothing to show here: only secrets or file modes changed.</span>;
  return (
    <div className="diff mono">{text.trimEnd().split('\n').filter((l) => !/^(index |--- |\+\+\+ )/.test(l)).map((l, i) => {
      if (l.startsWith('diff --git ')) return <div key={i} className="file">{l.replace(/^diff --git a\/(.*) b\/.*$/, '$1')}</div>;
      if (l.startsWith('@@')) return <div key={i} className="gap">⋯</div>;
      return <div key={i} className={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : undefined}><i>{l[0]}</i>{l.slice(1) || ' '}</div>;
    })}</div>
  );
}

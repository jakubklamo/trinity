import { useEffect, useMemo, useRef, useState } from 'react';
import { tr } from '../i18n.ts';
import { Download, Eraser, ArrowDownToLine, Clock, WrapText, Search, Palette } from 'lucide-react';
import { useLocalStorage } from '../hooks.ts';
import { api } from '../api.ts';
import { Spinner } from './Bits.tsx';

const MAX_LINES = 5000;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

type Level = 'error' | 'warn' | 'info' | 'debug' | 'ok';
/** First pattern that matches decides the line's level; its match gets a badge. */
const LEVELS: [Level, RegExp][] = [
  ['error', /\b(ERROR|ERRO|ERR|FATAL|FATL|CRIT|CRITICAL|PANIC|EMERG|ALERT|FAULT|SEVERE|EXCEPTION)\b|\blevel=["']?(error|err|fatal|crit|panic)\b|"(level|severity)"\s*:\s*"(error|fatal|critical|panic)"|\b(Error|Exception|Traceback)\b|\[(E|ERR|ERROR)\]/i],
  ['warn', /\b(WARN|WARNING|WRN|CAUTION|DEPRECATED)\b|\blevel=["']?warn(ing)?\b|"(level|severity)"\s*:\s*"warn(ing)?"|\[(W|WARN)\]|\bWarning\b/i],
  ['info', /\b(INFO|INF|NOTICE)\b|\blevel=["']?info\b|"(level|severity)"\s*:\s*"info"|\[(I|INFO)\]/i],
  ['debug', /\b(DEBUG|DBG|TRACE|TRC|VERBOSE)\b|\blevel=["']?(debug|trace)\b|"(level|severity)"\s*:\s*"(debug|trace)"|\[(D|DEBUG)\]/i],
  ['ok', /\b(SUCCESS|SUCCEEDED|OK|DONE|READY|HEALTHY)\b|✓/i],
];
// IPv4 (with an optional port) and MAC addresses get their own colour
const ADDR: ['ip' | 'mac', RegExp][] = [
  ['ip', /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.]*\.\d)(?::\d{1,5})?\b/g],
  ['mac', /\b[0-9a-f]{2}(?::[0-9a-f]{2}){5}\b/gi],
];
function levelOf(s: string): { level?: Level; at?: [number, number] } {
  for (const [level, re] of LEVELS) {
    const m = re.exec(s);
    if (m) return { level, at: [m.index, m.index + m[0].length] };
  }
  return {};
}

/** Live log viewer; `src` is a streaming endpoint (container or stack logs). */
export default function Logs({ src, name, services }: { src: string; name: string; services?: string[] }) {
  const [lines, setLines] = useState<string[]>([]);
  const [tail, setTail] = useState(300);
  const [ts, setTs] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [follow, setFollow] = useState(true);
  const [colored, setColored] = useLocalStorage('trinity.logs.colored', true);
  const [filter, setFilter] = useState('');
  const [service, setService] = useState('');
  const [state, setState] = useState<'connecting' | 'live' | 'ended' | 'error'>('connecting');
  const pre = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    let buf = '';
    let pending: string[] = [];
    let raf = 0;
    const flush = () => {
      raf = 0;
      const add = pending; pending = [];
      setLines((l) => { const n = l.concat(add); return n.length > MAX_LINES ? n.slice(-MAX_LINES) : n; });
    };
    setLines([]); setState('connecting');
    const qs = new URLSearchParams({ tail: String(tail), timestamps: ts ? '1' : '0', ...(service ? { service } : {}) });
    api.text(`${src}?${qs}`, (chunk) => {
      setState('live');
      buf += chunk.replace(ANSI, '');
      const parts = buf.split('\n');
      buf = parts.pop() ?? '';
      pending.push(...parts);
      if (!raf) raf = requestAnimationFrame(flush);
    }, ctrl.signal).then(() => setState('ended')).catch((e) => { if (!ctrl.signal.aborted) { setState('error'); pending.push(`✕ ${(e as Error).message}`); flush(); } });
    return () => { ctrl.abort(); cancelAnimationFrame(raf); };
  }, [src, tail, ts, service]);

  useEffect(() => { if (follow && pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [lines, follow]);

  const shown = useMemo(() => {
    if (!filter) return lines;
    const f = filter.toLowerCase();
    return lines.filter((l) => l.toLowerCase().includes(f));
  }, [lines, filter]);

  const render = (l: string, i: number) => {
    let rest = l;
    let stamp: string | null = null;
    let svc: string | null = null;
    const p = /^(\S+\s+\|\s?)(.*)$/.exec(rest); // compose prefix "web-1  | "
    if (p && services) { svc = p[1]; rest = p[2]; }
    const m = ts ? /^(\d{4}-\d\d-\d\dT[\d:.]+Z?)\s(.*)$/.exec(rest) : null;
    if (m) { stamp = m[1].replace('T', ' ').slice(0, 19); rest = m[2]; }
    const { level, at } = colored ? levelOf(rest) : {};
    // ranges to decorate: the level token and the filter hit
    const marks: { from: number; to: number; kind: 'lv' | 'hit' | 'ip' | 'mac' }[] = [];
    if (at) marks.push({ from: at[0], to: at[1], kind: 'lv' });
    if (colored) for (const [kind, re] of ADDR) for (const m of rest.matchAll(re)) marks.push({ from: m.index!, to: m.index! + m[0].length, kind });
    if (filter) {
      const idx = rest.toLowerCase().indexOf(filter.toLowerCase());
      if (idx >= 0) marks.push({ from: idx, to: idx + filter.length, kind: 'hit' });
    }
    marks.sort((a, b) => a.from - b.from);
    const parts: React.ReactNode[] = [];
    let pos = 0;
    for (const mk of marks) {
      if (mk.from < pos) continue;
      parts.push(rest.slice(pos, mk.from));
      const text = rest.slice(mk.from, mk.to);
      parts.push(mk.kind === 'hit' ? <mark key={`h${mk.from}`}>{text}</mark> : <span key={`l${mk.from}`} className={mk.kind}>{text}</span>);
      pos = mk.to;
    }
    parts.push(rest.slice(pos));
    return (
      <div key={i} className={level ? `lv-${level}` : undefined}>
        {stamp && <span className="ts">{stamp} </span>}{svc && <span className="svc">{svc}</span>}{parts}
      </div>
    );
  };

  return (
    <div className="card">
      <div className="logs-toolbar">
        <span className="row" style={{ gap: 8, fontSize: 12 }}>
          {state === 'connecting' ? <Spinner size={12} /> : <span className={`dot ${state === 'live' ? 'running' : state === 'error' ? 'error' : 'stopped'}`} />}
          <span className="dim">{tr(state)}</span>
        </span>
        {services && services.length > 1 && (
          <select className="input" style={{ width: 150, height: 30 }} value={service} onChange={(e) => setService(e.target.value)}>
            <option value="">All services</option>
            {services.map((s) => <option key={s}>{s}</option>)}
          </select>
        )}
        <div className="search grow" style={{ maxWidth: 320 }}>
          <Search /><input className="input" style={{ height: 30, width: '100%' }} placeholder="Filter lines" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <select className="input" style={{ width: 110, height: 30 }} value={tail} onChange={(e) => setTail(Number(e.target.value))} title="Lines to load">
          {[100, 300, 1000, 5000].map((n) => <option key={n} value={n}>last {n}</option>)}
        </select>
        <div className="btn-group">
          <button className={`btn sm icon${ts ? ' primary' : ''}`} title="Timestamps" onClick={() => setTs((v) => !v)}><Clock /></button>
          <button className={`btn sm icon${wrap ? ' primary' : ''}`} title="Wrap lines" onClick={() => setWrap((v) => !v)}><WrapText /></button>
          <button className={`btn sm icon${follow ? ' primary' : ''}`} title="Follow" onClick={() => setFollow((v) => !v)}><ArrowDownToLine /></button>
          <button className={`btn sm icon${colored ? ' primary' : ''}`} title="Colour by level (ERROR, WARN, INFO, DEBUG)" onClick={() => setColored((v) => !v)}><Palette /></button>
        </div>
        <button className="btn sm icon ghost" title="Clear view" onClick={() => setLines([])}><Eraser /></button>
        <button className="btn sm icon ghost" title="Download" onClick={() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain' }));
          a.download = `${name}-${new Date().toISOString().slice(0, 19)}.log`; a.click();
        }}><Download /></button>
      </div>
      <pre ref={pre} className={`logs${wrap ? ' wrap' : ''}${colored ? ' colored' : ''}`}
        onScroll={(e) => { const el = e.currentTarget; const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30; if (atBottom !== follow) setFollow(atBottom); }}>
        {shown.length ? shown.map(render) : <span className="dim">{state === 'connecting' ? 'Connecting…' : filter ? 'No matching lines' : 'No output yet'}</span>}
      </pre>
    </div>
  );
}

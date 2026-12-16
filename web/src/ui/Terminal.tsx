import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { RotateCw } from 'lucide-react';
import { currentHost } from '../host.ts';
import { useAuth } from '../auth.tsx';

/** Shell inside a container (docker exec with a TTY) over a WebSocket; asks for the password first. */
export default function Terminal({ id }: { id: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState(0);
  const [state, setState] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const { elevate } = useAuth();
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const v = (n: string) => css.getPropertyValue(n).trim();
    const term = new XTerm({
      fontFamily: 'JetBrains Mono Variable, ui-monospace, monospace', fontSize: 13, cursorBlink: true, scrollback: 5000,
      theme: { background: v('--logs-bg') || '#020202', foreground: v('--logs-fg') || '#cfcfcf', cursor: v('--accent') || '#ededed', selectionBackground: '#ffffff33' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box.current!);
    fit.fit();
    let ws: WebSocket | null = null;
    let gone = false;
    setState('connecting');
    // a shell needs a fresh password check, like .env files
    elevate().then((ok) => {
      if (gone) return;
      if (!ok) { setState('closed'); term.write('\x1b[90mConfirm your password to open a shell. Press Reconnect to try again.\x1b[0m\r\n'); return; }
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/api/containers/${id}/terminal?cols=${term.cols}&rows=${term.rows}${currentHost() !== 'local' ? `&host=${currentHost()}` : ''}`);
      ws.binaryType = 'arraybuffer';
      let opened = false;
      ws.onopen = () => { opened = true; setState('open'); term.focus(); };
      ws.onmessage = (e) => term.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
      ws.onclose = () => { setState('closed'); term.write(opened ? '\r\n\x1b[90m[session closed]\x1b[0m\r\n' : '\x1b[31mThe shell was refused. The owner gives shell access in Settings → Users.\x1b[0m\r\n'); };
    });
    const input = term.onData((d) => { if (ws?.readyState === 1) ws.send(d); });
    const resize = term.onResize(({ cols, rows }) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'r', c: cols, r: rows })); });
    const ro = new ResizeObserver(() => { try { fit.fit(); } catch { /* hidden */ } });
    ro.observe(box.current!);
    return () => { gone = true; ro.disconnect(); input.dispose(); resize.dispose(); ws?.close(); term.dispose(); };
  }, [id, session]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card">
      <div className="logs-toolbar">
        <span className="row" style={{ gap: 8, fontSize: 12 }}><span className={`dot ${state === 'open' ? 'running' : state === 'closed' ? 'stopped' : 'restarting'}`} /><span className="dim">{state}</span></span>
        <span className="grow" />
        <span className="dim" style={{ fontSize: 11.5 }}>bash if available, otherwise sh · every session is logged</span>
        <button className="btn sm" onClick={() => setSession((s) => s + 1)}><RotateCw />Reconnect</button>
      </div>
      <div ref={box} className="terminal-box" />
    </div>
  );
}

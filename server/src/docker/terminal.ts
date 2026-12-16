// Interactive shell in a container over a WebSocket (docker exec with a TTY). Only for the owner and the
// users the owner gave shell access, after they confirmed their password (an elevated session).
import type { FastifyInstance } from 'fastify';
import { audit } from '../db.ts';
import { requireAuth, isElevated } from '../auth/sessions.ts';
import { hasShell } from '../auth/users.ts';
import { fail } from '../util.ts';
import { docker } from './client.ts';
import WebSocket from 'ws';
import { hostOf, getHost, callerHeaders } from '../hosts/proxy.ts';

export default async function terminalRoutes(app: FastifyInstance) {
  const guard = requireAuth({ role: 'operator', docker: true });
  const preHandler = async (req: Parameters<typeof guard>[0]) => {
    await guard(req);
    if (!hasShell(req.user!)) fail(403, 'Shell access is given by the owner in Settings → Users', 'NO_SHELL');
    if (!isElevated(req)) fail(403, 'Confirm your password to continue', 'ELEVATION_REQUIRED');
  };
  app.get('/api/containers/:id/terminal', { websocket: true, preHandler }, async (socket, req) => {
    // cookies are SameSite=strict, but a WebSocket has no CORS: refuse other sites explicitly
    const origin = String(req.headers.origin ?? '');
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
    try { if (origin && new URL(origin).host !== host) { socket.close(1008, 'origin'); return; } } catch { socket.close(1008, 'origin'); return; }

    const { id } = req.params as { id: string };
    const q = req.query as { cols?: string; rows?: string; shell?: string; host?: string };

    // another server: relay the session to its Trinity agent
    const hostId = hostOf(req);
    if (hostId !== null) {
      const h = getHost(hostId);
      if (!h) { socket.close(1011, 'unknown server'); return; }
      const url = new URL(`/api/containers/${encodeURIComponent(id)}/terminal?cols=${Number(q.cols) || 80}&rows=${Number(q.rows) || 24}`, h.url);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const remote = new WebSocket(url, { headers: callerHeaders(req, h), rejectUnauthorized: false });
      const pending: (Buffer | string)[] = [];
      remote.on('open', () => { for (const m of pending.splice(0)) remote.send(m); });
      remote.on('message', (d, binary) => { if (socket.readyState === 1) socket.send(d, { binary }); });
      remote.on('close', () => socket.close());
      remote.on('error', (e) => { if (socket.readyState === 1) socket.send(`\r\n\x1b[31m${h.name}: ${e.message}\x1b[0m\r\n`); socket.close(); });
      socket.on('message', (m: Buffer) => { if (remote.readyState === 1) remote.send(m.toString()); else pending.push(m.toString()); });
      socket.on('close', () => remote.close());
      return;
    }
    const shell = q.shell && /^\/[\w/.-]{1,60}$/.test(q.shell) ? [q.shell] : ['/bin/sh', '-c', 'if command -v bash >/dev/null 2>&1; then exec bash -l; else exec sh -l; fi'];
    let ex;
    let stream: NodeJS.ReadWriteStream;
    try {
      const c = docker.getContainer(id);
      const info = await c.inspect();
      if (!info.State.Running) { socket.send('\r\n\x1b[31mThe container is not running.\x1b[0m\r\n'); socket.close(); return; }
      ex = await c.exec({ Cmd: shell, AttachStdin: true, AttachStdout: true, AttachStderr: true, Tty: true, Env: ['TERM=xterm-256color', 'COLORTERM=truecolor'] });
      stream = (await ex.start({ hijack: true, stdin: true, Tty: true })) as unknown as NodeJS.ReadWriteStream;
      audit({ userId: req.user!.id, username: req.user!.username, action: 'container.terminal', target: info.Name.replace(/^\//, ''), ip: req.ip });
    } catch (e) {
      socket.send(`\r\n\x1b[31m${(e as Error).message}\x1b[0m\r\n`);
      socket.close();
      return;
    }
    const resize = (cols: number, rows: number) => { if (cols > 0 && rows > 0) ex!.resize({ w: Math.min(cols, 500), h: Math.min(rows, 200) }).catch(() => {}); };
    resize(Number(q.cols), Number(q.rows));
    stream.on('data', (d: Buffer) => { if (socket.readyState === 1) socket.send(d); });
    stream.on('end', () => socket.close());
    socket.on('message', (raw: Buffer) => {
      const text = raw.toString();
      if (text.startsWith('{"t":"r"')) {
        try { const m = JSON.parse(text) as { c: number; r: number }; resize(m.c, m.r); } catch { /* ignore */ }
        return;
      }
      stream.write(raw);
    });
    socket.on('close', () => { try { stream.end(); } catch { /* gone */ } });
  });
}

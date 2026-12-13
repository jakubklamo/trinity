import type { FastifyReply, FastifyRequest } from 'fastify';

/** Newline-delimited JSON stream; lets the browser show compose output while it runs. */
export function ndjson(reply: FastifyReply) {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
  let open = true;
  res.on('close', () => { open = false; });
  return {
    out: (d: string) => { if (open) res.write(JSON.stringify({ t: 'out', d }) + '\n'); },
    send: (o: object) => { if (open) res.write(JSON.stringify(o) + '\n'); },
    end: (code: number, extra: object = {}) => { if (open) { res.write(JSON.stringify({ t: 'exit', code, ...extra }) + '\n'); res.end(); } },
    error: (e: unknown) => { if (open) { res.write(JSON.stringify({ t: 'error', message: (e as Error).message ?? String(e) }) + '\n'); res.end(); } },
  };
}

/** Plain text stream (logs). Returns an AbortSignal that fires when the client goes away. */
export function textStream(req: FastifyRequest, reply: FastifyReply) {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
  const ctrl = new AbortController();
  req.raw.on('close', () => ctrl.abort());
  res.on('close', () => ctrl.abort());
  return { res, signal: ctrl.signal };
}

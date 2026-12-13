import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';

export interface HttpResponse { status: number; headers: IncomingHttpHeaders; text: string; json<T = unknown>(): T }

/** Small HTTP client for homelab services: accepts self-signed certificates, has a timeout, follows no redirects. */
export function http(url: string, o: { method?: string; headers?: Record<string, string>; body?: string | Buffer; timeout?: number; insecure?: boolean } = {}): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try { u = new URL(url); } catch { return reject(new Error(`Invalid URL: ${url}`)); }
    const fn = u.protocol === 'https:' ? httpsRequest : httpRequest;
    const headers: Record<string, string> = { 'user-agent': 'Trinity', ...o.headers };
    if (o.body !== undefined) headers['content-length'] = String(Buffer.byteLength(o.body));
    const req = fn(u, { method: o.method ?? 'GET', headers, timeout: o.timeout ?? 8000, rejectUnauthorized: o.insecure === false }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => { size += c.length; if (size > 8 * 1024 * 1024) req.destroy(new Error('Response too large')); else chunks.push(c); });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: <T,>() => JSON.parse(text) as T });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Timed out')));
    req.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ECONNREFUSED' ? `Connection refused (${u.host})` : e.code === 'ENOTFOUND' ? `Host not found (${u.hostname})` : e.message)));
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

export const jsonBody = (o: unknown) => ({ body: JSON.stringify(o), headers: { 'content-type': 'application/json' } });

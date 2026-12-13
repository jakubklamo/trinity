import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { join } from 'node:path';
import os from 'node:os';
import { generate } from 'selfsigned';
import { config } from './config.ts';
import { log } from './log.ts';

export interface TlsInfo { source: 'env' | 'folder' | 'self-signed'; certPath: string; keyPath: string; names: string[]; expires: Date; issuer: string; selfSigned: boolean }
export interface Tls { cert: Buffer; key: Buffer; info: TlsInfo }

const certDir = () => join(config.dataDir, 'certs');
/** File pairs picked up automatically from /data/certs (first match wins). */
const PAIRS: [string, string][] = [
  ['fullchain.pem', 'privkey.pem'], // certbot / acme.sh / Nginx Proxy Manager exports
  ['cert.pem', 'key.pem'],
  ['tls.crt', 'tls.key'],
  ['custom.crt', 'custom.key'],
];

function describe(cert: Buffer, key: Buffer, source: TlsInfo['source'], certPath: string, keyPath: string): TlsInfo {
  const x = new X509Certificate(cert);
  if (!x.checkPrivateKey(createPrivateKey(key))) throw new Error(`${keyPath} does not belong to ${certPath}`);
  const names = (x.subjectAltName ?? '').split(/,\s*/).map((s) => s.replace(/^(DNS|IP Address):/, '')).filter(Boolean);
  const cn = /CN=([^\n,]+)/.exec(x.subject)?.[1];
  return {
    source, certPath, keyPath, names: names.length ? names : cn ? [cn] : [], expires: new Date(x.validTo),
    issuer: /O=([^\n,]+)/.exec(x.issuer)?.[1] ?? /CN=([^\n,]+)/.exec(x.issuer)?.[1] ?? x.issuer, selfSigned: x.issuer === x.subject,
  };
}

async function load(certPath: string, keyPath: string, source: TlsInfo['source']): Promise<Tls> {
  const [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  return { cert, key, info: describe(cert, key, source, certPath, keyPath) };
}

async function selfSigned(): Promise<Tls> {
  const dir = certDir();
  const certPath = join(dir, 'trinity.crt');
  const keyPath = join(dir, 'trinity.key');
  const namesPath = join(dir, 'trinity.names');
  const names = [...new Set(['localhost', os.hostname(), 'trinity', ...config.tlsNames])];
  const wanted = names.join(',');
  const current = existsSync(namesPath) ? (await readFile(namesPath, 'utf8')).trim() : null;
  if (!existsSync(certPath) || !existsSync(keyPath) || (current !== null && current !== wanted)) {
    await mkdir(dir, { recursive: true });
    const ipRe = /^(\d{1,3}\.){3}\d{1,3}$|:/;
    const alt = [
      ...names.filter((n) => !ipRe.test(n)).map((value) => ({ type: 2 as const, value })),
      ...['127.0.0.1', '::1', ...names.filter((n) => ipRe.test(n))].map((ip) => ({ type: 7 as const, ip })),
    ];
    const pems = await generate([{ name: 'commonName', value: 'Trinity' }, { name: 'organizationName', value: 'Trinity self-signed' }], {
      keyType: 'ec', curve: 'P-256', algorithm: 'sha256', notAfterDate: new Date(Date.now() + 825 * 86_400_000),
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames: alt },
      ],
    });
    await writeFile(certPath, pems.cert);
    await writeFile(keyPath, pems.private, { mode: 0o600 });
    await writeFile(namesPath, wanted);
    log.info(`Generated a self-signed certificate for ${names.join(', ')}`);
  }
  return load(certPath, keyPath, 'self-signed');
}

/** TRINITY_TLS_CERT/KEY, else a known pair in /data/certs, else a generated self-signed certificate. */
export async function loadTls(): Promise<Tls> {
  if (config.tlsCert || config.tlsKey) {
    if (!config.tlsCert || !config.tlsKey) throw new Error('Set both TRINITY_TLS_CERT and TRINITY_TLS_KEY');
    return load(config.tlsCert, config.tlsKey, 'env');
  }
  for (const [c, k] of PAIRS) {
    const cp = join(certDir(), c), kp = join(certDir(), k);
    if (!existsSync(cp) || !existsSync(kp)) continue;
    try { return await load(cp, kp, 'folder'); } catch (e) { log.error(`Ignoring ${c}/${k}: ${(e as Error).message}`); }
  }
  return selfSigned();
}

/** Re-reads the certificate when its files change (e.g. a renewed Let's Encrypt cert) and calls `apply`. */
export function watchTls(current: Tls, apply: (t: Tls) => void) {
  const stamp = () => [current.info.certPath, current.info.keyPath].map((p) => { try { return statSync(p).mtimeMs; } catch { return 0; } }).join();
  let last = stamp();
  setInterval(async () => {
    const now = stamp();
    if (now === last) return;
    last = now;
    try {
      const next = await load(current.info.certPath, current.info.keyPath, current.info.source);
      current = next;
      apply(next);
      log.ok(`TLS certificate reloaded (${next.info.names.join(', ')}, valid until ${next.info.expires.toISOString().slice(0, 10)})`);
    } catch (e) { log.error('TLS reload failed, keeping the old certificate:', (e as Error).message); }
  }, 60_000).unref();
}

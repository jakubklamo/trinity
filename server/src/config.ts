import { resolve } from 'node:path';

const env = process.env;
const int = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);

export const config = {
  version: '1.2.0',
  dataDir: resolve(env.TRINITY_DATA_DIR ?? './data'),
  stacksDir: resolve(env.TRINITY_STACKS_DIR ?? '/opt/stacks'),
  httpPort: int(env.TRINITY_HTTP_PORT, 6482),
  httpsPort: int(env.TRINITY_HTTPS_PORT, 6483),
  host: env.TRINITY_HOST ?? '0.0.0.0',
  tlsCert: env.TRINITY_TLS_CERT,
  tlsKey: env.TRINITY_TLS_KEY,
  /** Comma separated extra host names / IPs for the generated self-signed certificate. */
  tlsNames: (env.TRINITY_TLS_NAMES ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  /** Optional: pin the WebAuthn relying-party id (domain). By default it follows the host the browser used. */
  rpId: env.TRINITY_RP_ID || undefined,
  /**
   * "true" believes X-Forwarded-* only from private addresses (the proxy in front), so a visitor cannot make up
   * an address. Or name the proxies: "203.0.113.7, 10.0.0.0/8".
   */
  trustProxy: env.TRINITY_TRUST_PROXY === 'true' ? ['loopback', 'linklocal', 'uniquelocal'] : (env.TRINITY_TRUST_PROXY ?? 'false') === 'false' ? false : env.TRINITY_TRUST_PROXY!.split(',').map((s) => s.trim()).filter(Boolean),
  sessionDays: int(env.TRINITY_SESSION_DAYS, 14),
  autoSnapshotKeep: int(env.TRINITY_AUTO_SNAPSHOTS_KEEP, 15),
  /** How many queued jobs (compose actions) run at the same time. */
  jobConcurrency: Math.max(1, int(env.TRINITY_JOB_CONCURRENCY, 1)),
  webDir: resolve(env.TRINITY_WEB_DIR ?? '../web/dist'),
  dev: env.NODE_ENV === 'development',
  /** Set on a server that another Trinity manages remotely (multi-host). At least 24 characters. */
  agentToken: (env.TRINITY_AGENT_TOKEN ?? '').length >= 24 ? env.TRINITY_AGENT_TOKEN! : '',
};

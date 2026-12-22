import nodemailer from 'nodemailer';
import { http, jsonBody } from '../http.ts';
import { settings } from '../db.ts';

export type Level = 'info' | 'success' | 'warning' | 'error';
export interface Message { title: string; body?: string; level: Level; link?: string; event: string }
interface Field { key: string; label: string; type?: 'text' | 'password' | 'number' | 'bool' | 'textarea'; required?: boolean; placeholder?: string; help?: string }
interface ChannelType { label: string; fields: Field[]; send(cfg: Record<string, string>, m: Message): Promise<void> }

const ok = async (p: Promise<{ status: number; text: string }>) => {
  const r = await p;
  if (r.status >= 300) throw new Error(`HTTP ${r.status}: ${r.text.slice(0, 200)}`);
};
const color: Record<Level, number> = { info: 0xd0d0d0, success: 0x5bd68a, warning: 0xf5b84b, error: 0xff6464 };
const emoji: Record<Level, string> = { info: 'ℹ️', success: '✅', warning: '⚠️', error: '🛑' };
const esc = (s = '') => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plain = (m: Message) => [m.body, m.link].filter(Boolean).join('\n\n');

export const CHANNELS: Record<string, ChannelType> = {
  discord: {
    label: 'Discord',
    fields: [{ key: 'url', label: 'Webhook URL', type: 'password', required: true, placeholder: 'https://discord.com/api/webhooks/…' }],
    send: (c, m) => ok(http(c.url, { method: 'POST', ...jsonBody({
      username: 'Trinity',
      embeds: [{ title: m.title.slice(0, 250), description: (m.body ?? '').slice(0, 3900), color: color[m.level], url: m.link, footer: { text: `Trinity · ${m.event}` }, timestamp: new Date().toISOString() }],
    }), insecure: false })),
  },
  telegram: {
    label: 'Telegram',
    fields: [
      { key: 'botToken', label: 'Bot token', type: 'password', required: true, help: 'Create a bot with @BotFather' },
      { key: 'chatId', label: 'Chat ID', required: true, help: 'Your user or group id (e.g. via @userinfobot)' },
    ],
    send: (c, m) => ok(http(`https://api.telegram.org/bot${c.botToken}/sendMessage`, { method: 'POST', insecure: false, ...jsonBody({
      chat_id: c.chatId, parse_mode: 'HTML', disable_web_page_preview: true,
      text: `${emoji[m.level]} <b>${esc(m.title)}</b>${m.body ? `\n${esc(m.body)}` : ''}${m.link ? `\n<a href="${esc(m.link)}">Open in Trinity</a>` : ''}`,
    }) })),
  },
  slack: {
    label: 'Slack / Mattermost',
    fields: [{ key: 'url', label: 'Incoming webhook URL', type: 'password', required: true }],
    send: (c, m) => ok(http(c.url, { method: 'POST', ...jsonBody({ text: `${emoji[m.level]} *${m.title}*${m.body ? `\n${m.body}` : ''}${m.link ? `\n<${m.link}|Open in Trinity>` : ''}` }) })),
  },
  ntfy: {
    label: 'ntfy',
    fields: [
      { key: 'server', label: 'Server', placeholder: 'https://ntfy.sh' },
      { key: 'topic', label: 'Topic', required: true },
      { key: 'token', label: 'Access token', type: 'password', help: 'Only for protected topics' },
    ],
    send: (c, m) => ok(http(`${(c.server || 'https://ntfy.sh').replace(/\/$/, '')}/${encodeURIComponent(c.topic)}`, {
      method: 'POST', body: m.body || m.title,
      headers: {
        Title: /^[\x20-\x7e]*$/.test(m.title) ? m.title : `=?UTF-8?B?${Buffer.from(m.title).toString('base64')}?=`, Priority: m.level === 'error' ? '5' : m.level === 'warning' ? '4' : '3',
        Tags: m.level === 'error' ? 'rotating_light' : m.level === 'warning' ? 'warning' : m.level === 'success' ? 'white_check_mark' : 'information_source',
        ...(m.link ? { Click: m.link } : {}), ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}),
      },
    })),
  },
  gotify: {
    label: 'Gotify',
    fields: [{ key: 'url', label: 'Server URL', required: true }, { key: 'token', label: 'App token', type: 'password', required: true }],
    send: (c, m) => ok(http(`${c.url.replace(/\/$/, '')}/message`, { method: 'POST', ...jsonBody({
      title: m.title, message: plain(m), priority: m.level === 'error' ? 8 : m.level === 'warning' ? 6 : 4,
      extras: m.link ? { 'client::notification': { click: { url: m.link } } } : undefined,
    }), headers: { 'content-type': 'application/json', 'X-Gotify-Key': c.token } })),
  },
  pushover: {
    label: 'Pushover',
    fields: [{ key: 'user', label: 'User key', type: 'password', required: true }, { key: 'appToken', label: 'Application token', type: 'password', required: true }],
    send: (c, m) => ok(http('https://api.pushover.net/1/messages.json', { method: 'POST', insecure: false, ...jsonBody({
      token: c.appToken, user: c.user, title: m.title, message: m.body || m.title, url: m.link, priority: m.level === 'error' ? 1 : 0,
    }) })),
  },
  email: {
    label: 'Email',
    fields: [{ key: 'to', label: 'To', required: true, help: 'Comma separated. Uses the server from Settings → SMTP.' }],
    async send(c, m) {
      await sendMail({
        to: c.to, subject: `[Trinity] ${m.title}`, text: plain(m),
        html: `<div style="font-family:system-ui,sans-serif;background:#000;color:#ededed;padding:24px;border-radius:10px">
          <div style="letter-spacing:.4em;font-size:12px;color:#888">TRINITY</div>
          <h2 style="font-weight:500;margin:14px 0 8px">${esc(m.title)}</h2>
          <pre style="white-space:pre-wrap;font-family:ui-monospace,monospace;color:#bbb;margin:0">${esc(m.body)}</pre>
          ${m.link ? `<p style="margin-top:18px"><a style="color:#fff" href="${esc(m.link)}">Open in Trinity -></a></p>` : ''}</div>`,
      }, c.host ? c : undefined);
    },
  },
  webhook: {
    label: 'Webhook (JSON)',
    fields: [{ key: 'url', label: 'URL', required: true }, { key: 'headers', label: 'Extra headers', type: 'textarea', placeholder: 'Authorization: Bearer …' }],
    send: (c, m) => {
      const extra = Object.fromEntries((c.headers ?? '').split('\n').map((l) => l.split(/:(.*)/s).map((x) => x.trim())).filter(([k, v]) => k && v));
      return ok(http(c.url, { method: 'POST', body: JSON.stringify({ ...m, source: 'trinity', ts: new Date().toISOString() }), headers: { 'content-type': 'application/json', ...extra } }));
    },
  },
};

export interface Smtp { host: string; port?: string; secure?: string; user?: string; pass?: string; from: string }
export const getSmtp = () => settings.get<Smtp | null>('smtp', null);

/** Sends through the SMTP server from Settings → SMTP (older email channels may carry their own). */
export async function sendMail(msg: { to: string; subject: string; text: string; html?: string }, override?: Record<string, string>) {
  const s = (override as unknown as Smtp | undefined) ?? getSmtp();
  if (!s?.host) throw new Error('SMTP is not configured (Settings → SMTP)');
  const t = nodemailer.createTransport({
    host: s.host, port: Number(s.port) || 587, secure: s.secure === 'true',
    auth: s.user ? { user: s.user, pass: s.pass } : undefined, tls: { rejectUnauthorized: false },
  });
  await t.sendMail({ from: s.from, ...msg });
}

export const SECRET_FIELDS = new Set(Object.values(CHANNELS).flatMap((t) => t.fields.filter((f) => f.type === 'password').map((f) => f.key)));
export const MASK = '••••••••';

export const channelTypes = () => Object.entries(CHANNELS).map(([id, t]) => ({ id, label: t.label, fields: t.fields }));

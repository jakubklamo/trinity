// Console output in the Trinity style: monochrome 24-bit greys, one signal colour for errors.
// Colours are on by default (docker logs, Dockge and Portainer render them); NO_COLOR=1 or
// TRINITY_LOG_COLOR=false turns them off.
const COLOR = !process.env.NO_COLOR && process.env.TRINITY_LOG_COLOR !== 'false';
const esc = (code: string, s: string) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const grey = (v: number, s: string) => esc(`38;2;${v};${v};${v}`, s);
export const c = {
  grey,
  bold: (s: string) => esc('1', s),
  white: (s: string) => grey(240, s),
  dim: (s: string) => grey(110, s),
  faint: (s: string) => grey(70, s),
  red: (s: string) => esc('38;2;255;100;100', s),
};

const ts = () => {
  const d = new Date();
  return c.faint(`${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 8)}`);
};
const fmt = (a: unknown[]) => a.map((x) => (x instanceof Error ? (x.stack ?? x.message) : typeof x === 'string' ? x : JSON.stringify(x))).join(' ');

const LOGO = [
  '████████╗██████╗ ██╗███╗   ██╗██╗████████╗██╗   ██╗',
  '╚══██╔══╝██╔══██╗██║████╗  ██║██║╚══██╔══╝╚██╗ ██╔╝',
  '   ██║   ██████╔╝██║██╔██╗ ██║██║   ██║    ╚████╔╝ ',
  '   ██║   ██╔══██╗██║██║╚██╗██║██║   ██║     ╚██╔╝  ',
  '   ██║   ██║  ██║██║██║ ╚████║██║   ██║      ██║   ',
  '   ╚═╝   ╚═╝  ╚═╝╚═╝╚═╝  ╚═══╝╚═╝   ╚═╝      ╚═╝   ',
];
const WIDTH = LOGO[0].length;
const visible = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').length;

export const log = {
  info: (...a: unknown[]) => console.log(`${ts()} ${c.dim('INFO ')} ${grey(205, fmt(a))}`),
  ok: (...a: unknown[]) => console.log(`${ts()} ${c.white('  OK ')} ${c.white(fmt(a))}`),
  warn: (...a: unknown[]) => console.warn(`${ts()} ${c.bold(c.white('WARN '))} ${c.white(fmt(a))}`),
  error: (...a: unknown[]) => console.error(`${ts()} ${c.red('ERROR')} ${c.red(fmt(a))}`),

  /** Big gradient wordmark, light at the top fading to grey. */
  logo(version: string) {
    const steps = LOGO.length - 1;
    const out = LOGO.map((line, i) => '  ' + grey(Math.round(245 - (i / steps) * 150), line));
    const tag = 'docker · dashboard · homelab';
    const v = `v${version}`;
    out.push('', '  ' + c.dim(tag) + ' '.repeat(Math.max(1, WIDTH - tag.length - v.length)) + c.white(v), '');
    console.log(['', ...out].join('\n'));
  },

  /** Aligned key/value block between two thin rules. */
  summary(rows: [string, string][]) {
    const rule = '  ' + c.faint('─'.repeat(WIDTH));
    const key = Math.max(...rows.map(([k]) => k.length));
    console.log([rule, ...rows.map(([k, v]) => `  ${c.faint('▸')} ${c.dim(k.padEnd(key))}   ${v}`), rule, ''].join('\n'));
  },

  /** A framed block that stands out in `docker logs`. The title stays plain text so grep finds it. */
  banner(title: string, lines: string[]) {
    const inner = Math.max(title.length + 4, ...lines.map((l) => visible(l) + 4), 56);
    const pad = (s: string) => s + ' '.repeat(Math.max(0, inner - 4 - visible(s)));
    const b = (s: string) => c.grey(150, s);
    console.log([
      '',
      '  ' + b('┌' + '─'.repeat(inner - 2) + '┐'),
      '  ' + b('│ ') + pad(c.bold(c.white(title))) + b(' │'),
      '  ' + b('├' + '─'.repeat(inner - 2) + '┤'),
      ...lines.map((l) => '  ' + b('│ ') + pad(l) + b(' │')),
      '  ' + b('└' + '─'.repeat(inner - 2) + '┘'),
      '',
    ].join('\n'));
  },
};

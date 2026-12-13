export const THEMES = [
  { id: 'monochrome', label: 'Monochrome', hint: 'Default. Black, white and quiet status colours', swatch: ['#000', '#ededed', '#4fd18b'] },
  { id: 'pure', label: 'Pure monochrome', hint: 'No colour at all, status by shape only', swatch: ['#000', '#ededed', '#fff'] },
  { id: 'paper', label: 'Paper', hint: 'Light', swatch: ['#f4f4f2', '#141414', '#17924f'] },
  { id: 'midnight', label: 'Midnight', hint: 'Blue-black with a cold accent', swatch: ['#04060c', '#8ab4ff', '#4fd1a0'] },
  { id: 'nord', label: 'Nord', hint: 'Arctic pastel', swatch: ['#2e3440', '#88c0d0', '#a3be8c'] },
  { id: 'mocha', label: 'Mocha', hint: 'Catppuccin', swatch: ['#11111b', '#cba6f7', '#a6e3a1'] },
  { id: 'amber', label: 'Amber terminal', hint: 'Retro phosphor', swatch: ['#0a0700', '#ffb000', '#b6f06a'] },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

const KEY = 'trinity.theme';
export const currentTheme = (): ThemeId => (localStorage.getItem(KEY) as ThemeId) || 'monochrome';
export function applyTheme(id: ThemeId = currentTheme()) {
  if (id === 'monochrome') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = id;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#000');
}
export function setTheme(id: ThemeId, sync = true) {
  localStorage.setItem(KEY, id);
  if (sync) import('./prefs.ts').then((m) => m.savePrefs({ theme: id }));
  document.documentElement.classList.add('theme-switch');
  applyTheme(id);
  setTimeout(() => document.documentElement.classList.remove('theme-switch'), 400);
}

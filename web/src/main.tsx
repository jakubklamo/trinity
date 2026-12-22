import { loadLang } from './i18n.ts';

// the language first: texts are also used in constants, which are read when their file loads
await loadLang();
await import('./start.tsx');

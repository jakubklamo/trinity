import { fileURLToPath } from 'node:url';
import { transform } from './transform.mjs';

const runtime = fileURLToPath(new URL('../src/i18n.ts', import.meta.url)).replace(/\\/g, '/');
/** Vite plugin: wraps the texts of the interface in t(). catalog.ts is data; its texts are translated where they are shown. */
export const translate = () => ({
  name: 'trinity-translate',
  enforce: 'pre',
  transform(code, id) {
    const file = id.replace(/\\/g, '/').split('?')[0];
    if (!/\/web\/src\/.*\.tsx?$/.test(file) || /\/(i18n|catalog)\.ts$/.test(file)) return null;
    const r = transform(code, file);
    return r.found.length ? { code: `import { t as __t } from ${JSON.stringify(runtime)};\n${r.code}`, map: null } : null;
  },
});

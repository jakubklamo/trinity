// Assembles the two sites: dist/www (trinityapp.dev) and dist/docs (docs.trinityapp.dev), each with its own copy
// of the shared styles, script, fonts and icons, so they can be deployed separately.
import { cp, rm, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
await rm(here('dist'), { recursive: true, force: true });
for (const site of ['www', 'docs']) {
  await mkdir(here(`dist/${site}`), { recursive: true });
  await cp(here(site), here(`dist/${site}`), { recursive: true });
  await cp(here('shared'), here(`dist/${site}/assets`), { recursive: true });
}
console.log('Built site/dist/www and site/dist/docs');

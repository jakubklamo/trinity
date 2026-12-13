# Trinity websites

Two static sites without a framework:

- `www/` - trinityapp.dev: intro, comparison, install, security, FAQ
- `docs/` - docs.trinityapp.dev: the documentation
- `shared/` - styles, script, fonts and icons used by both

`node site/build.mjs` copies everything into `site/dist/www` and `site/dist/docs`, each self-contained.

## Preview

```bash
node site/serve.mjs   # www on http://localhost:6490, docs on http://localhost:6491
```

## Publish (Cloudflare Pages)

Create two Pages projects from this repository, framework preset **None**, build command `node site/build.mjs`:

| Project | Output directory | Custom domain |
|---|---|---|
| trinity-www | `site/dist/www` | `trinityapp.dev` |
| trinity-docs | `site/dist/docs` | `docs.trinityapp.dev` |

Links between the two sites are set in `shared/site.js` (`LINKS`).

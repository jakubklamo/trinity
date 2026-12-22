<p align="center"><img src="assets/brand/png/trinity-icon-256.png" width="120" alt="Trinity"></p>
<h1 align="center">Trinity</h1>
<p align="center">Docker manager + homelab dashboard in one container.</p>
<p align="center"><a href="https://trinityapp.dev">Website</a> · <a href="https://docs.trinityapp.dev">Docs</a></p>

Trinity replaces a Dockge/Portainer + Homarr/Dashy setup with a single, monochrome web app.

## Features

**Docker**
- Stacks from a folder (`/opt/stacks/<name>/compose.yaml`), also nested (`media/jellyfin`) and grouped by folder; compose projects started elsewhere and standalone containers
- Start · Stop · Restart · **Update & start** (pull + up) · **Update only** (pull) · Down - per stack or per service, plus **Pull all / Update all** across stacks
- **Task queue**: every action is queued on the server and runs in order (`TRINITY_JOB_CONCURRENCY`, never two on one stack). Click update on several services and walk away; the queue survives page reloads, queued tasks can be cancelled
- **Update watcher**: checks registries for newer images (every 6 h by default, or on demand), marks stacks/services with updates, notifies you
- **Recreate** (down + up) for stuck or restart-looping stacks; Trinity points it out when a container loops
- Hide stacks you do not care about, collapse cards to one line or switch the whole list to compact; stacks started outside the stacks folder get their own section
- Live logs (stack or container): colour by level (ERROR / WARN / INFO / DEBUG …, any case), IP and MAC addresses highlighted, filter, timestamps, follow, download
- Compose editor with colours, autocomplete for compose keys and values, an explanation on hover, validation (`docker compose config`), Save & deploy; new stacks in any sub-folder, from a pasted `docker run` command, or from a Git repository
- **Git**: clone a repository into the stacks folder or connect an existing stack; Trinity shows new commits, pulls them (also as part of an update) and keeps your local changes unless the same file changed on both sides
- `.env` editor: hidden by default, opens only after re-entering your password (5 min), per-user permission, every read is audited
- **Terminal** in a container (bash or sh): the first admin (owner) always, other operators and admins only when the owner allows it; asks for the password first and every session is audited
- **Snapshots & rollback**: compose, `.env` and other top-level files plus a tag on every running image. Taken automatically before every update/edit/rollback; one click rolls back files *and* images. Compare any snapshot with the current files or with another snapshot first. Databases, logs and other data files are never rolled back
- **Apps** (sidebar): one-click catalog of 160+ popular self-hosted apps (media, photos, passwords, files, DNS, proxy, notifications, home automation, AI, web…) with a deploy form that fills ports (clash check), paths, time zone and generated secrets; pick the server, add environment variables, limits (capped at the server's cores and memory) and a domain, or create without starting; cards show where an app already runs; save your own stacks as templates
- **Images, volumes, networks**: sizes and what uses them (running and stopped containers, stacks' compose files, snapshot rollbacks), pull (with Docker Hub search), create, safe removal and clean-up that never touches anything still needed; connect / disconnect containers to networks; create bridge, macvlan, ipvlan and overlay networks
- **Security scans**: known vulnerabilities in your images with [Trivy](https://trivy.dev) (runs as a throwaway container), optionally after every update with a notification
- **Domains** (sidebar): Nginx Proxy Manager proxy hosts and Traefik / Caddy label routes mapped to their containers, certificate expiry warnings, add a domain (with Let's Encrypt or any certificate in NPM, custom ones too) for a container in a few clicks, edit proxy hosts and switch them on or off, a list of all certificates; local DNS records (listed, editable) in AdGuard Home or Pi-hole (v6) are added with it, so the name resolves inside your LAN
- **Log search & alerts**: search the logs of every container at once; rules that notify you when a live log line matches (plus out-of-memory kills)
- **What's new**: release notes for available updates from the image's GitHub repository, with a warning for new major versions
- **Limits**: memory / CPU limits per service, written into the compose file; a warning at 90% of a memory limit; tells you how to turn on kernel support when Docker cannot enforce limits
- **Network map**: every network as a box with its containers, links to their other networks, IPs and published ports
- **System**: Docker disk usage, guided clean-up, live event log
- **Multi-host**: manage Docker on other machines through the same UI, an overview of all servers (load, containers, updates, problems) and one backup setup for all of them; **move a stack** with its data to another server; older Trinity versions are pointed out and updated from here (see below)
- **Self-protection**: Trinity cannot stop, take down or delete itself. Updating or restarting its own stack is handed to a short-lived helper container, so the update finishes even though Trinity restarts.

**Dashboard**
- Right click a tile to jump to its stack or container (users with Docker access)
- **Machines**: is it on, and a Wake-on-LAN button; **Top containers**: who uses the most memory / CPU; **Weather** (Open-Meteo)
- **Wall view** for a tablet or a TV: chosen boards without menus, changing by themselves
- Multiple boards, sections, drag & drop tiles: app/link (live status + latency), container (state + quick actions), stack, system (CPU, RAM used/total, disk), clock, search, bookmarks, note
- **Integrations** (credentials stay on the server, services can run on any host, Trinity reaches them by URL). Services already running in Docker are found and filled in (address, and the API key of the *arr apps), also from their stack page:
  - downloads: qBittorrent, Transmission, Deluge, SABnzbd, NZBGet, autobrr, slskd, Tdarr
  - media: Jellyfin, Emby, Plex, Tautulli, Jellystat, Overseerr, Jellyseerr, Immich, PhotoPrism, Audiobookshelf, Navidrome, Komga, Kavita, RomM, Frigate
  - *arr: Sonarr, Radarr, Lidarr, Readarr, Prowlarr, Bazarr
  - network: Pi-hole (v5 + v6), AdGuard Home, Technitium DNS, UniFi, OPNsense, pfSense, Tailscale, Cloudflare Tunnels, WireGuard Easy, Nginx Proxy Manager, Traefik, CrowdSec, NetAlertX
  - servers & storage: Proxmox VE and Backup Server, TrueNAS, Synology DSM, Glances, Scrutiny, Kopia
  - home & tools: Home Assistant, OctoPrint, Spoolman, Traccar, Nextcloud, Paperless-ngx, Syncthing, Linkding, Linkwarden, Karakeep, changedetection.io, Forgejo / Gitea, Jenkins, Mealie, Tandoor, Grocy, Homebox, Vikunja, Firefly III, Wallos, FreshRSS, Miniflux, mailcow, Umami, authentik, Crafty
  - monitoring & AI: Grafana, Prometheus, Zabbix, Beszel, Netdata, Uptime Kuma, Healthchecks, Speedtest Tracker, MySpeed, Ollama
  - **Custom JSON API** for anything else: pick values by path (`Temperature = data.sensors.0.value`)
  - actions from the widget: pause / resume downloads, pause DNS blocking for 5 minutes, RSS sync / search missing in *arr, test Prowlarr indexers, toggle Home Assistant entities
- Icons from [dashboard-icons](https://github.com/homarr-labs/dashboard-icons), cached on the server; optional monochrome mode
- **Import from Docker**: tiles from running containers; http/https is detected by probing the port. Control with labels:
  `trinity.name`, `trinity.url`, `trinity.icon` (e.g. `di:jellyfin`), `trinity.group`, `trinity.description`, `trinity.enable=false`
- **Import** dashboards from Homarr, Homepage, Dashy, Homer, Heimdall and Flame, and monitors from Uptime Kuma and Gatus

**Monitor** (the third pillar)
- Uptime checks: HTTP(S) with status codes and keywords, TCP port, ping, DNS records, TLS certificate expiry, Docker container (running + healthy), Trinity server (up, Docker answering, disk and memory; one click from Docker → Servers), push / heartbeat URL for cron jobs and scripts
- Retries before “down”, history, response time charts, 24 h / 7 d / 30 d / 90 d uptime, 90-day bars, state changes
- Alerts through every notification channel (down, back up, certificate expiring)
- **Maintenance**: silence alerts of everything, or of chosen stacks and monitors, while you work
- **UPS** through NUT: charge, load and time left; stops chosen stacks before the battery runs out and starts them again afterwards
- Public **status pages** (`/status/<name>`, no login) with the monitors you pick
- Create monitors from dashboard app tiles in one click; dashboard tile with a group of monitors

**Metrics**
- Per container: CPU, memory and network history (up to 30 days), and the top consumers over a day, a week or a month
- Host CPU, memory and disk every 30 s, every container every minute; 48 h in full detail, 35 days in 10-minute steps
- Charts per host and container, containers sorted by CPU or memory, alert limits (e.g. memory over 90 % for 5 minutes)

**Automation** (Docker → Automation)
- Cron schedules: update stacks (all, only those with updates, or chosen ones) with a health check and **automatic rollback**, restart / recreate / pull a stack, check for updates, prune images, back up stacks, run a command in a container (first admin only)
- Every run is a task in the queue; failures notify you. Times follow `TZ` from `compose.yaml`.

**Backups** (Docker → Backups)
- restic repositories: a folder on the host (NAS mount), S3 compatible, Backblaze B2 or a restic REST server
- Backs up the stack folder, every named volume of its containers and the folders outside the stack you include, optionally with the stack stopped; retention (daily / weekly / monthly)
- Restore a whole stack, or browse a backup and take a single folder or file out of it; the state before a restore is backed up first, so it can be undone
- **Tests**: reads the newest backup of every stack from start to end, now or every week. A backup missed while the server was off is caught up
- Trinity's own database is included when its stack is backed up, and can be downloaded and restored as one file
- restic runs in short-lived helper containers built from Trinity's image, so it can read any host path or volume

**Languages**: English, Slovak, Czech, German, Polish, Italian, Spanish and French. Each browser picks its own (Appearance); messages sent to your channels are in English.

**Notifications**
- Discord, Telegram, Slack/Mattermost, ntfy, Gotify, Pushover, Email (SMTP), JSON webhook - as many channels as you like, each with its own events
- Events: image updates, container crashed or unhealthy, task failed, security (failed sign-ins, user changes), monitors, resources and power cuts, backups
- **Summary**: one message a day or a week with outages, waiting updates, backups and disk space
- **Notifications** page in the sidebar, split into Updates / Containers / Tasks / Security; email goes through one SMTP server set in Settings → SMTP

**Look**
- Monochrome by default; themes: Pure monochrome, Paper (light), Midnight, Nord, Mocha, Amber terminal

**Accounts**
- Multi-user with roles: `viewer` (read), `operator` (actions, editing), `admin` (everything), plus per user: **Docker access** (off = dashboard only) and `.env` access
- Profile pictures; theme, hidden and collapsed stacks follow the account to every device
- Two-factor: TOTP (authenticator app) and passkeys (also password-less sign-in), recovery codes. Mandatory for admins, optional for everyone else (or enforce globally)
- **Single sign-on** with OpenID Connect (Authentik, Authelia, Pocket ID, Keycloak…), optional account creation and group → role mapping
- Audit log, session list, CSRF protection, login throttling
- **Export / import** of the whole configuration as JSON (Settings → System)

## Install

Docker with the compose plugin on Linux, x86-64 or ARM64 (Raspberry Pi 4/5 included):

```bash
mkdir trinity && cd trinity
curl -fsSLO https://raw.githubusercontent.com/jakubklamo/trinity/main/compose.yaml
docker compose up -d
docker logs trinity 2>&1 | grep -A8 "INITIAL ADMIN"
```

Open `http://<server>:6482` (or `https://<server>:6483`), sign in as `admin` with the temporary password from the log, choose a new password and set up two-factor.

> Passkeys need HTTPS (or `localhost`). Use port 6483 or put Trinity behind your reverse proxy.

### Updating

```bash
docker compose pull && docker compose up -d
```

Or update its stack from inside Trinity. The `./data` folder keeps everything. Releases: [GitHub releases](https://github.com/jakubklamo/trinity/releases).

To build from source instead, clone this repository and replace `image:` in `compose.yaml` with `build: .`.

### HTTPS / certificates

Trinity picks its certificate in this order:

1. `TRINITY_TLS_CERT` + `TRINITY_TLS_KEY`
2. the first pair found in `/data/certs`: `fullchain.pem`+`privkey.pem`, `cert.pem`+`key.pem`, `tls.crt`+`tls.key`, `custom.crt`+`custom.key`
3. a generated self-signed certificate (`/data/certs/trinity.crt`), regenerated when `TRINITY_TLS_NAMES` changes

The certificate in use, its names and expiry are printed at startup. Changed files are reloaded within a minute, no restart needed.

### Behind Nginx Proxy Manager

The proxy terminates HTTPS, Trinity speaks plain HTTP behind it:

- **Details:** scheme `http`, forward host = server IP, port `6482`, *Websockets Support* on (harmless; live updates use SSE)
- **SSL tab:** pick a certificate (Let's Encrypt, or *Custom* for an internal domain), enable *Force SSL*
- set `TRINITY_TRUST_PROXY: "true"` in `compose.yaml`. It trusts proxies with a private address (your LAN and Docker networks); for a proxy with a public address write that address instead, e.g. `"203.0.113.7"`

`ERR_SSL_UNRECOGNIZED_NAME_ALERT` from the proxy means the proxy host has **no certificate** on its SSL tab: NPM rejects HTTPS for names it holds no certificate for. A `502` means the scheme and port do not match (`https` must go to 6483, `http` to 6482).

### Configuration

| Variable | Default | |
|---|---|---|
| `TRINITY_STACKS_DIR` | `/opt/stacks` | Stacks folder. Mount it at the **same path** as on the host. |
| `TRINITY_DATA_DIR` | `/data` | Database, snapshots, certificates, icon cache |
| `TRINITY_HTTP_PORT` / `TRINITY_HTTPS_PORT` | `6482` / `6483` | `0` disables HTTPS |
| `TRINITY_TLS_CERT` / `TRINITY_TLS_KEY` | - | Your own certificate (PEM). Otherwise a self-signed one is generated. |
| `TRINITY_TLS_NAMES` | - | Extra host names/IPs for the self-signed certificate |
| `TRINITY_RP_ID` | host of the request | Pin the passkey domain (e.g. `trinity.home.lan`) |
| `TRINITY_TRUST_PROXY` | `false` | `true` behind a reverse proxy in your own network, or the proxy's addresses, separated by commas |
| `NO_COLOR` / `TRINITY_LOG_COLOR=false` | - | Plain log output without colours |
| `TRINITY_SESSION_DAYS` | `14` | Session lifetime |
| `TRINITY_AUTO_SNAPSHOTS_KEEP` | `15` | Automatic snapshots kept per stack (manual ones are never pruned) |
| `TRINITY_JOB_CONCURRENCY` | `1` | Queued tasks running at the same time |
| `TRINITY_AGENT_TOKEN` | - | Lets another Trinity manage this server (multi-host) |

### Stacks outside /opt/stacks

`docker compose` runs inside Trinity, but the Docker daemon resolves relative bind mounts (`./config`) on the **host**.
The stacks folder must therefore have the same path on the host and in the container. For stacks in `/home/user/docker`:

```yaml
    environment:
      TRINITY_STACKS_DIR: /home/user/docker
    volumes:
      - /home/user/docker:/home/user/docker
```

Mounting it under another path (e.g. `/home/user/docker:/opt/stacks`) makes containers start with empty or old data.
Trinity detects this at startup (red `MOUNT MISMATCH` line in the log) and shows a warning in the web UI.

### More Docker servers (multi-host)

Install Trinity on the other machine as usual and give it an agent token (at least 24 characters):

```yaml
    environment:
      TRINITY_AGENT_TOKEN: "<long random token>"
```

Then add it in **Settings → Servers** of your main Trinity (the page generates a token and the snippet). A server picker appears in the sidebar under Docker; stacks, containers, logs, images, networks, metrics, automation and backups then work on the chosen machine. Docker → Servers shows every server side by side, and Backups → *Set up on other servers* copies a repository and a nightly schedule to all of them. **Move to another server** in a stack's menu takes the stack with its data there, through a backup repository both servers reach; the original stays stopped until you delete it. Your user's role and `.env` permission are enforced on every server. The token gives full control of Docker on that machine: reach it over HTTPS (port 6483) or a private network.

### Locked out?

```bash
docker exec -it trinity trinity list-users
docker exec -it trinity trinity reset-password admin   # prints a new temporary password
docker exec -it trinity trinity reset-mfa admin        # removes TOTP/passkeys, asks to enrol again
```

## Website

`site/` holds the project website (intro, comparison, docs). Preview with `node site/serve.mjs`; see `site/README.md` to publish it.

## Development

```bash
cd server && npm i && TRINITY_DATA_DIR=../tmp-data TRINITY_STACKS_DIR=../tmp-stacks npm run dev   # :6482
cd web && npm i && npm run dev                                                                     # :5173, proxies /api
```

The server is TypeScript run directly by Node 24 (type stripping, no build step); `npm run check` type-checks it.
Icons: edit the SVG masters in `assets/brand/svg`, then `cd tools/icons && npm i && node generate.mjs` regenerates every set (web, Android, Apple, Windows) into `assets/icons` and `web/public`.

## License

[AGPL-3.0](LICENSE). You may use, change and share Trinity freely; if you run a modified version for other people, share your changes under the same license.

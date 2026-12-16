// Built-in app catalog for one-click stacks. Values use ${VAR:-default}, which the deploy form fills in.
export interface Template { id: string; name: string; category: string; icon: string; description: string; compose: string; note?: string; env?: string; guide?: string[] }

export const CATALOG: Template[] = [
 {
  "id": "jellyfin",
  "name": "Jellyfin",
  "category": "Media",
  "icon": "jellyfin",
  "description": "Stream your movies, shows and music to any device.",
  "compose": "services:\n  jellyfin:\n    image: jellyfin/jellyfin:latest\n    container_name: jellyfin\n    restart: unless-stopped\n    ports:\n      - \"${JELLYFIN_PORT:-8096}:8096\"\n    volumes:\n      - ./config:/config\n      - ./cache:/cache\n      - ${MEDIA_DIR:-/srv/media}:/media:ro\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n"
 },
 {
  "id": "plex",
  "name": "Plex",
  "category": "Media",
  "icon": "plex",
  "description": "Media server with apps for every TV and phone.",
  "compose": "services:\n  plex:\n    image: lscr.io/linuxserver/plex:latest\n    container_name: plex\n    restart: unless-stopped\n    network_mode: host\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      VERSION: docker\n      PLEX_CLAIM: ${PLEX_CLAIM:-}\n    volumes:\n      - ./config:/config\n      - ${MEDIA_DIR:-/srv/media}:/media\n",
  "note": "Uses host networking (port 32400). Get a claim token at plex.tv/claim within 4 minutes of deploying."
 },
 {
  "id": "sonarr",
  "name": "Sonarr",
  "category": "Media",
  "icon": "sonarr",
  "description": "Finds and downloads TV episodes automatically.",
  "compose": "services:\n  sonarr:\n    image: lscr.io/linuxserver/sonarr:latest\n    container_name: sonarr\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${SONARR_PORT:-8989}:8989\"\n    volumes:\n      - ./config:/config\n      - ${TV_DIR:-/srv/media/tv}:/tv\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n"
 },
 {
  "id": "radarr",
  "name": "Radarr",
  "category": "Media",
  "icon": "radarr",
  "description": "Finds and downloads movies automatically.",
  "compose": "services:\n  radarr:\n    image: lscr.io/linuxserver/radarr:latest\n    container_name: radarr\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${RADARR_PORT:-7878}:7878\"\n    volumes:\n      - ./config:/config\n      - ${MOVIES_DIR:-/srv/media/movies}:/movies\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n"
 },
 {
  "id": "prowlarr",
  "name": "Prowlarr",
  "category": "Media",
  "icon": "prowlarr",
  "description": "One place for indexers, synced to Sonarr and Radarr.",
  "compose": "services:\n  prowlarr:\n    image: lscr.io/linuxserver/prowlarr:latest\n    container_name: prowlarr\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${PROWLARR_PORT:-9696}:9696\"\n    volumes:\n      - ./config:/config\n"
 },
 {
  "id": "bazarr",
  "name": "Bazarr",
  "category": "Media",
  "icon": "bazarr",
  "description": "Subtitles for your shows and movies.",
  "compose": "services:\n  bazarr:\n    image: lscr.io/linuxserver/bazarr:latest\n    container_name: bazarr\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${BAZARR_PORT:-6767}:6767\"\n    volumes:\n      - ./config:/config\n      - ${MEDIA_DIR:-/srv/media}:/media\n"
 },
 {
  "id": "qbittorrent",
  "name": "qBittorrent",
  "category": "Media",
  "icon": "qbittorrent",
  "description": "Torrent client with a web UI. The first password is printed in its log.",
  "compose": "services:\n  qbittorrent:\n    image: lscr.io/linuxserver/qbittorrent:latest\n    container_name: qbittorrent\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      WEBUI_PORT: 8080\n      TORRENTING_PORT: 6881\n    ports:\n      - \"${QBITTORRENT_PORT:-8080}:8080\"\n      - \"6881:6881\"\n      - \"6881:6881/udp\"\n    volumes:\n      - ./config:/config\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n"
 },
 {
  "id": "jellyseerr",
  "name": "Jellyseerr",
  "category": "Media",
  "icon": "jellyseerr",
  "description": "Request movies and shows for Jellyfin, Plex, Sonarr and Radarr.",
  "compose": "services:\n  jellyseerr:\n    image: fallenbagel/jellyseerr:latest\n    container_name: jellyseerr\n    restart: unless-stopped\n    ports:\n      - \"${JELLYSEERR_PORT:-5055}:5055\"\n    volumes:\n      - ./config:/app/config\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n"
 },
 {
  "id": "audiobookshelf",
  "name": "Audiobookshelf",
  "category": "Media",
  "icon": "audiobookshelf",
  "description": "Audiobook and podcast server with mobile apps.",
  "compose": "services:\n  audiobookshelf:\n    image: ghcr.io/advplyr/audiobookshelf:latest\n    container_name: audiobookshelf\n    restart: unless-stopped\n    ports:\n      - \"${AUDIOBOOKSHELF_PORT:-13378}:80\"\n    volumes:\n      - ${AUDIOBOOKS_DIR:-/srv/media/audiobooks}:/audiobooks\n      - ${PODCASTS_DIR:-/srv/media/podcasts}:/podcasts\n      - ./config:/config\n      - ./metadata:/metadata\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n"
 },
 {
  "id": "navidrome",
  "name": "Navidrome",
  "category": "Media",
  "icon": "navidrome",
  "description": "Music streaming server, works with Subsonic apps.",
  "compose": "services:\n  navidrome:\n    image: deluan/navidrome:latest\n    container_name: navidrome\n    restart: unless-stopped\n    ports:\n      - \"${NAVIDROME_PORT:-4533}:4533\"\n    volumes:\n      - ./data:/data\n      - ${MUSIC_DIR:-/srv/media/music}:/music:ro\n"
 },
 {
  "id": "immich",
  "name": "Immich",
  "category": "Photos",
  "icon": "immich",
  "description": "Google Photos alternative: backup from your phone, faces, search.",
  "compose": "# Based on the official compose file: https://immich.app/docs/install/docker-compose\nservices:\n  immich-server:\n    image: ghcr.io/immich-app/immich-server:${IMMICH_VERSION:-release}\n    container_name: immich_server\n    restart: unless-stopped\n    volumes:\n      - ${UPLOAD_LOCATION:-./library}:/data\n      - /etc/localtime:/etc/localtime:ro\n    environment:\n      DB_HOSTNAME: database\n      DB_USERNAME: postgres\n      DB_PASSWORD: ${DB_PASSWORD:-}\n      DB_DATABASE_NAME: immich\n      REDIS_HOSTNAME: redis\n    ports:\n      - \"${IMMICH_PORT:-2283}:2283\"\n    depends_on:\n      - redis\n      - database\n\n  immich-machine-learning:\n    image: ghcr.io/immich-app/immich-machine-learning:${IMMICH_VERSION:-release}\n    container_name: immich_machine_learning\n    restart: unless-stopped\n    volumes:\n      - model-cache:/cache\n\n  redis:\n    image: docker.io/valkey/valkey:8-bookworm\n    container_name: immich_redis\n    restart: unless-stopped\n\n  database:\n    image: ghcr.io/immich-app/postgres:14-vectorchord0.4.3-pgvectors0.2.0\n    container_name: immich_postgres\n    restart: unless-stopped\n    environment:\n      POSTGRES_PASSWORD: ${DB_PASSWORD:-}\n      POSTGRES_USER: postgres\n      POSTGRES_DB: immich\n      POSTGRES_INITDB_ARGS: --data-checksums\n    volumes:\n      - ${DB_DATA_LOCATION:-./postgres}:/var/lib/postgresql/data\n    shm_size: 128mb\n\nvolumes:\n  model-cache:\n",
  "note": "Immich changes its compose file now and then; compare with the official one before big upgrades."
 },
 {
  "id": "vaultwarden",
  "name": "Vaultwarden",
  "category": "Security",
  "icon": "vaultwarden",
  "description": "Bitwarden-compatible password manager. Needs HTTPS (reverse proxy) for the apps.",
  "compose": "services:\n  vaultwarden:\n    image: vaultwarden/server:latest\n    container_name: vaultwarden\n    restart: unless-stopped\n    ports:\n      - \"${VAULTWARDEN_PORT:-8040}:80\"\n    volumes:\n      - ./data:/data\n    environment:\n      DOMAIN: ${DOMAIN:-https://vault.example.com}\n      SIGNUPS_ALLOWED: ${SIGNUPS_ALLOWED:-true}\n",
  "note": "Turn SIGNUPS_ALLOWED off once your accounts exist."
 },
 {
  "id": "npm",
  "name": "Nginx Proxy Manager",
  "category": "Network",
  "icon": "nginx-proxy-manager",
  "description": "Reverse proxy with free Let’s Encrypt certificates and a web UI.",
  "compose": "services:\n  npm:\n    image: jc21/nginx-proxy-manager:latest\n    container_name: nginx-proxy-manager\n    restart: unless-stopped\n    ports:\n      - \"80:80\"\n      - \"443:443\"\n      - \"${NPM_ADMIN_PORT:-81}:81\"\n    volumes:\n      - ./data:/data\n      - ./letsencrypt:/etc/letsencrypt\n",
  "note": "Takes ports 80 and 443 on this machine."
 },
 {
  "id": "adguard",
  "name": "AdGuard Home",
  "category": "Network",
  "icon": "adguard-home",
  "description": "Network-wide ad and tracker blocking DNS server.",
  "compose": "services:\n  adguardhome:\n    image: adguard/adguardhome:latest\n    container_name: adguardhome\n    restart: unless-stopped\n    ports:\n      - \"53:53/tcp\"\n      - \"53:53/udp\"\n      - \"${ADGUARD_SETUP_PORT:-3000}:3000\"\n      - \"${ADGUARD_PORT:-8053}:80\"\n    volumes:\n      - ./work:/opt/adguardhome/work\n      - ./conf:/opt/adguardhome/conf\n",
  "note": "Takes DNS port 53. On Ubuntu, systemd-resolved may already use it."
 },
 {
  "id": "pihole",
  "name": "Pi-hole",
  "category": "Network",
  "icon": "pi-hole",
  "description": "DNS sinkhole that blocks ads for the whole network.",
  "compose": "services:\n  pihole:\n    image: pihole/pihole:latest\n    container_name: pihole\n    restart: unless-stopped\n    ports:\n      - \"53:53/tcp\"\n      - \"53:53/udp\"\n      - \"${PIHOLE_PORT:-8053}:80\"\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n      FTLCONF_webserver_api_password: ${WEB_PASSWORD:-}\n    volumes:\n      - ./etc-pihole:/etc/pihole\n",
  "note": "Takes DNS port 53. On Ubuntu, systemd-resolved may already use it."
 },
 {
  "id": "nextcloud",
  "name": "Nextcloud",
  "category": "Files",
  "icon": "nextcloud",
  "description": "Files, calendar, contacts and office in your own cloud.",
  "compose": "services:\n  nextcloud:\n    image: nextcloud:apache\n    container_name: nextcloud\n    restart: unless-stopped\n    ports:\n      - \"${NEXTCLOUD_PORT:-8081}:80\"\n    volumes:\n      - ./html:/var/www/html\n      - ${DATA_DIR:-./data}:/var/www/html/data\n    environment:\n      MYSQL_HOST: db\n      MYSQL_DATABASE: nextcloud\n      MYSQL_USER: nextcloud\n      MYSQL_PASSWORD: ${DB_PASSWORD:-}\n      REDIS_HOST: redis\n    depends_on:\n      - db\n      - redis\n\n  db:\n    image: mariadb:11\n    container_name: nextcloud-db\n    restart: unless-stopped\n    command: --transaction-isolation=READ-COMMITTED\n    volumes:\n      - ./db:/var/lib/mysql\n    environment:\n      MARIADB_ROOT_PASSWORD: ${DB_ROOT_PASSWORD:-}\n      MARIADB_DATABASE: nextcloud\n      MARIADB_USER: nextcloud\n      MARIADB_PASSWORD: ${DB_PASSWORD:-}\n\n  redis:\n    image: redis:7-alpine\n    container_name: nextcloud-redis\n    restart: unless-stopped\n"
 },
 {
  "id": "paperless",
  "name": "Paperless-ngx",
  "category": "Files",
  "icon": "paperless-ngx",
  "description": "Scan, OCR and search all your paper documents.",
  "compose": "services:\n  paperless:\n    image: ghcr.io/paperless-ngx/paperless-ngx:latest\n    container_name: paperless\n    restart: unless-stopped\n    ports:\n      - \"${PAPERLESS_PORT:-8000}:8000\"\n    volumes:\n      - ./data:/usr/src/paperless/data\n      - ./media:/usr/src/paperless/media\n      - ./export:/usr/src/paperless/export\n      - ${CONSUME_DIR:-./consume}:/usr/src/paperless/consume\n    environment:\n      PAPERLESS_REDIS: redis://redis:6379\n      PAPERLESS_DBHOST: db\n      PAPERLESS_DBPASS: ${DB_PASSWORD:-}\n      PAPERLESS_SECRET_KEY: ${SECRET_KEY:-}\n      PAPERLESS_TIME_ZONE: ${TZ:-Etc/UTC}\n      PAPERLESS_OCR_LANGUAGE: ${OCR_LANGUAGE:-eng}\n      PAPERLESS_URL: ${PAPERLESS_URL:-}\n    depends_on:\n      - db\n      - redis\n\n  db:\n    image: postgres:16\n    container_name: paperless-db\n    restart: unless-stopped\n    volumes:\n      - ./pgdata:/var/lib/postgresql/data\n    environment:\n      POSTGRES_DB: paperless\n      POSTGRES_USER: paperless\n      POSTGRES_PASSWORD: ${DB_PASSWORD:-}\n\n  redis:\n    image: redis:7-alpine\n    container_name: paperless-redis\n    restart: unless-stopped\n",
  "note": "Create the admin with: docker compose exec paperless createsuperuser."
 },
 {
  "id": "syncthing",
  "name": "Syncthing",
  "category": "Files",
  "icon": "syncthing",
  "description": "Continuous file sync between your devices, no cloud.",
  "compose": "services:\n  syncthing:\n    image: syncthing/syncthing:latest\n    container_name: syncthing\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n    ports:\n      - \"${SYNCTHING_PORT:-8384}:8384\"\n      - \"22000:22000/tcp\"\n      - \"22000:22000/udp\"\n      - \"21027:21027/udp\"\n    volumes:\n      - ${SYNC_DIR:-./sync}:/var/syncthing\n"
 },
 {
  "id": "mealie",
  "name": "Mealie",
  "category": "Home",
  "icon": "mealie",
  "description": "Recipe manager and meal planner with shopping lists.",
  "compose": "services:\n  mealie:\n    image: ghcr.io/mealie-recipes/mealie:latest\n    container_name: mealie\n    restart: unless-stopped\n    ports:\n      - \"${MEALIE_PORT:-9925}:9000\"\n    volumes:\n      - ./data:/app/data\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n      ALLOW_SIGNUP: \"false\"\n      BASE_URL: ${BASE_URL:-http://localhost:9925}\n"
 },
 {
  "id": "homeassistant",
  "name": "Home Assistant",
  "category": "Home",
  "icon": "home-assistant",
  "description": "Home automation hub for thousands of devices.",
  "compose": "services:\n  homeassistant:\n    image: ghcr.io/home-assistant/home-assistant:stable\n    container_name: homeassistant\n    restart: unless-stopped\n    network_mode: host\n    privileged: true\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/config\n      - /etc/localtime:/etc/localtime:ro\n      - /run/dbus:/run/dbus:ro\n",
  "note": "Uses host networking (port 8123) so device discovery works."
 },
 {
  "id": "actual",
  "name": "Actual Budget",
  "category": "Home",
  "icon": "actual-budget",
  "description": "Envelope budgeting app, fast and private.",
  "compose": "services:\n  actual:\n    image: actualbudget/actual-server:latest\n    container_name: actual\n    restart: unless-stopped\n    ports:\n      - \"${ACTUAL_PORT:-5006}:5006\"\n    volumes:\n      - ./data:/data\n",
  "note": "Browsers need HTTPS for Actual to work outside localhost."
 },
 {
  "id": "memos",
  "name": "Memos",
  "category": "Home",
  "icon": "memos",
  "description": "Lightweight notes and journaling.",
  "compose": "services:\n  memos:\n    image: neosmemo/memos:stable\n    container_name: memos\n    restart: unless-stopped\n    ports:\n      - \"${MEMOS_PORT:-5230}:5230\"\n    volumes:\n      - ./data:/var/opt/memos\n"
 },
 {
  "id": "linkding",
  "name": "Linkding",
  "category": "Home",
  "icon": "linkding",
  "description": "Minimal bookmark manager.",
  "compose": "services:\n  linkding:\n    image: sissbruecker/linkding:latest\n    container_name: linkding\n    restart: unless-stopped\n    ports:\n      - \"${LINKDING_PORT:-9090}:9090\"\n    volumes:\n      - ./data:/etc/linkding/data\n    environment:\n      LD_SUPERUSER_NAME: ${ADMIN_USER:-admin}\n      LD_SUPERUSER_PASSWORD: ${ADMIN_PASSWORD:-}\n"
 },
 {
  "id": "freshrss",
  "name": "FreshRSS",
  "category": "Home",
  "icon": "freshrss",
  "description": "RSS reader, works with mobile apps.",
  "compose": "services:\n  freshrss:\n    image: freshrss/freshrss:latest\n    container_name: freshrss\n    restart: unless-stopped\n    ports:\n      - \"${FRESHRSS_PORT:-8082}:80\"\n    volumes:\n      - ./data:/var/www/FreshRSS/data\n      - ./extensions:/var/www/FreshRSS/extensions\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n      CRON_MIN: \"*/20\"\n"
 },
 {
  "id": "forgejo",
  "name": "Forgejo",
  "category": "Development",
  "icon": "forgejo",
  "description": "Lightweight self-hosted Git forge.",
  "compose": "services:\n  forgejo:\n    image: codeberg.org/forgejo/forgejo:${FORGEJO_VERSION:-11}\n    container_name: forgejo\n    restart: unless-stopped\n    environment:\n      USER_UID: ${PUID:-1000}\n      USER_GID: ${PGID:-1000}\n    ports:\n      - \"${FORGEJO_PORT:-3000}:3000\"\n      - \"${FORGEJO_SSH_PORT:-2222}:22\"\n    volumes:\n      - ./data:/data\n      - /etc/localtime:/etc/localtime:ro\n"
 },
 {
  "id": "code-server",
  "name": "code-server",
  "category": "Development",
  "icon": "code-server",
  "description": "VS Code in the browser.",
  "compose": "services:\n  code-server:\n    image: lscr.io/linuxserver/code-server:latest\n    container_name: code-server\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      PASSWORD: ${PASSWORD:-}\n    ports:\n      - \"${CODE_SERVER_PORT:-8443}:8443\"\n    volumes:\n      - ./config:/config\n      - ${PROJECTS_DIR:-./projects}:/config/workspace\n"
 },
 {
  "id": "n8n",
  "name": "n8n",
  "category": "Development",
  "icon": "n8n",
  "description": "Workflow automation with hundreds of integrations.",
  "compose": "services:\n  n8n:\n    image: docker.n8n.io/n8nio/n8n:latest\n    container_name: n8n\n    restart: unless-stopped\n    ports:\n      - \"${N8N_PORT:-5678}:5678\"\n    volumes:\n      - n8n-data:/home/node/.n8n\n    environment:\n      GENERIC_TIMEZONE: ${TZ:-Etc/UTC}\n      TZ: ${TZ:-Etc/UTC}\n      N8N_SECURE_COOKIE: ${SECURE_COOKIE:-false}\n\nvolumes:\n  n8n-data:\n",
  "note": "Set SECURE_COOKIE to true once n8n is behind HTTPS."
 },
 {
  "id": "it-tools",
  "name": "IT Tools",
  "category": "Tools",
  "icon": "it-tools",
  "description": "Handy developer utilities: converters, generators, formatters.",
  "compose": "services:\n  it-tools:\n    image: corentinth/it-tools:latest\n    container_name: it-tools\n    restart: unless-stopped\n    ports:\n      - \"${IT_TOOLS_PORT:-8084}:80\"\n"
 },
 {
  "id": "stirling-pdf",
  "name": "Stirling PDF",
  "category": "Tools",
  "icon": "stirling-pdf",
  "description": "Merge, split, convert, OCR and sign PDFs locally.",
  "compose": "services:\n  stirling-pdf:\n    image: stirlingtools/stirling-pdf:latest\n    container_name: stirling-pdf\n    restart: unless-stopped\n    ports:\n      - \"${STIRLING_PORT:-8083}:8080\"\n    volumes:\n      - ./configs:/configs\n"
 },
 {
  "id": "changedetection",
  "name": "changedetection.io",
  "category": "Tools",
  "icon": "changedetection",
  "description": "Get notified when web pages change.",
  "compose": "services:\n  changedetection:\n    image: ghcr.io/dgtlmoon/changedetection.io:latest\n    container_name: changedetection\n    restart: unless-stopped\n    ports:\n      - \"${CHANGEDETECTION_PORT:-5000}:5000\"\n    volumes:\n      - ./datastore:/datastore\n"
 },
 {
  "id": "grafana",
  "name": "Grafana",
  "category": "Tools",
  "icon": "grafana",
  "description": "Dashboards for metrics from Prometheus, InfluxDB and more.",
  "compose": "services:\n  grafana:\n    image: grafana/grafana:latest\n    container_name: grafana\n    restart: unless-stopped\n    ports:\n      - \"${GRAFANA_PORT:-3001}:3000\"\n    volumes:\n      - grafana-data:/var/lib/grafana\n    environment:\n      GF_SECURITY_ADMIN_PASSWORD: ${ADMIN_PASSWORD:-}\n\nvolumes:\n  grafana-data:\n",
  "note": "Sign in as admin with the generated password."
 },
 {
  "id": "open-webui",
  "name": "Open WebUI + Ollama",
  "category": "AI",
  "icon": "open-webui",
  "description": "Chat with local AI models, ChatGPT-like UI.",
  "compose": "services:\n  ollama:\n    image: ollama/ollama:latest\n    container_name: ollama\n    restart: unless-stopped\n    volumes:\n      - ollama:/root/.ollama\n    # GPU: uncomment for NVIDIA (needs nvidia-container-toolkit)\n    # deploy:\n    #   resources:\n    #     reservations:\n    #       devices:\n    #         - driver: nvidia\n    #           count: all\n    #           capabilities: [gpu]\n\n  open-webui:\n    image: ghcr.io/open-webui/open-webui:main\n    container_name: open-webui\n    restart: unless-stopped\n    ports:\n      - \"${OPEN_WEBUI_PORT:-3002}:8080\"\n    volumes:\n      - open-webui:/app/backend/data\n    environment:\n      OLLAMA_BASE_URL: http://ollama:11434\n    depends_on:\n      - ollama\n\nvolumes:\n  ollama:\n  open-webui:\n"
 },
 {
  "id": "lidarr",
  "name": "Lidarr",
  "category": "Media",
  "icon": "lidarr",
  "description": "Finds and downloads music automatically.",
  "compose": "services:\n  lidarr:\n    image: lscr.io/linuxserver/lidarr:latest\n    container_name: lidarr\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${LIDARR_PORT:-8686}:8686\"\n    volumes:\n      - ./config:/config\n      - ${MUSIC_DIR:-/srv/media/music}:/music\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n"
 },
 {
  "id": "tautulli",
  "name": "Tautulli",
  "category": "Media",
  "icon": "tautulli",
  "description": "Statistics and history for Plex.",
  "compose": "services:\n  tautulli:\n    image: lscr.io/linuxserver/tautulli:latest\n    container_name: tautulli\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${TAUTULLI_PORT:-8181}:8181\"\n    volumes:\n      - ./config:/config\n"
 },
 {
  "id": "calibre-web",
  "name": "Calibre-Web",
  "category": "Media",
  "icon": "calibre-web",
  "description": "Read and manage an existing Calibre e-book library in the browser.",
  "compose": "services:\n  calibre-web:\n    image: lscr.io/linuxserver/calibre-web:latest\n    container_name: calibre-web\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${CALIBRE_WEB_PORT:-8086}:8083\"\n    volumes:\n      - ./config:/config\n      - ${BOOKS_DIR:-/srv/media/books}:/books\n",
  "note": "Point it at a folder with a Calibre library (metadata.db). Default login admin / admin123: change it."
 },
 {
  "id": "kavita",
  "name": "Kavita",
  "category": "Media",
  "icon": "kavita",
  "description": "Reader for comics, manga and e-books.",
  "compose": "services:\n  kavita:\n    image: jvmilazz0/kavita:latest\n    container_name: kavita\n    restart: unless-stopped\n    ports:\n      - \"${KAVITA_PORT:-5002}:5000\"\n    volumes:\n      - ./config:/kavita/config\n      - ${BOOKS_DIR:-/srv/media/books}:/books\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n"
 },
 {
  "id": "gotify",
  "name": "Gotify",
  "category": "Notifications",
  "icon": "gotify",
  "description": "Self-hosted push notifications with an Android app.",
  "compose": "services:\n  gotify:\n    image: gotify/server:latest\n    container_name: gotify\n    restart: unless-stopped\n    ports:\n      - \"${GOTIFY_PORT:-8070}:80\"\n    volumes:\n      - ./data:/app/data\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n      GOTIFY_DEFAULTUSER_PASS: ${ADMIN_PASSWORD:-}\n",
  "note": "Sign in as admin with the generated password. Trinity can send its notifications to Gotify."
 },
 {
  "id": "ntfy",
  "name": "ntfy",
  "category": "Notifications",
  "icon": "ntfy",
  "description": "Push notifications over simple HTTP, apps for Android and iOS.",
  "compose": "services:\n  ntfy:\n    image: binwiederhier/ntfy:latest\n    container_name: ntfy\n    restart: unless-stopped\n    command: serve\n    ports:\n      - \"${NTFY_PORT:-8071}:80\"\n    volumes:\n      - ./cache:/var/cache/ntfy\n      - ./etc:/etc/ntfy\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n      NTFY_BASE_URL: ${BASE_URL:-http://localhost:8071}\n      NTFY_CACHE_FILE: /var/cache/ntfy/cache.db\n",
  "note": "Trinity can send its notifications to ntfy."
 },
 {
  "id": "vikunja",
  "name": "Vikunja",
  "category": "Home",
  "icon": "vikunja",
  "description": "To-do lists and projects with kanban, Gantt and sharing.",
  "compose": "services:\n  vikunja:\n    image: vikunja/vikunja:latest\n    container_name: vikunja\n    restart: unless-stopped\n    ports:\n      - \"${VIKUNJA_PORT:-3456}:3456\"\n    volumes:\n      - ./files:/app/vikunja/files\n      - ./db:/db\n    environment:\n      VIKUNJA_SERVICE_PUBLICURL: ${PUBLIC_URL:-http://localhost:3456}\n      VIKUNJA_SERVICE_JWTSECRET: ${JWT_SECRET:-}\n      VIKUNJA_DATABASE_TYPE: sqlite\n      VIKUNJA_DATABASE_PATH: /db/vikunja.db\n",
  "note": "The folders must be writable by user 1000: run chown 1000 on ./files and ./db if it does not start."
 },
 {
  "id": "homebox",
  "name": "Homebox",
  "category": "Home",
  "icon": "homebox",
  "description": "Inventory of everything at home: where it is, warranty, receipts.",
  "compose": "services:\n  homebox:\n    image: ghcr.io/sysadminsmedia/homebox:latest\n    container_name: homebox\n    restart: unless-stopped\n    ports:\n      - \"${HOMEBOX_PORT:-7745}:7745\"\n    volumes:\n      - ./data:/data\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n      HBOX_OPTIONS_ALLOW_REGISTRATION: ${ALLOW_REGISTRATION:-true}\n",
  "note": "Turn ALLOW_REGISTRATION off once your account exists."
 },
 {
  "id": "searxng",
  "name": "SearXNG",
  "category": "Tools",
  "icon": "searxng",
  "description": "Private metasearch engine without tracking.",
  "compose": "services:\n  searxng:\n    image: searxng/searxng:latest\n    container_name: searxng\n    restart: unless-stopped\n    ports:\n      - \"${SEARXNG_PORT:-8074}:8080\"\n    volumes:\n      - ./config:/etc/searxng\n    environment:\n      SEARXNG_BASE_URL: ${BASE_URL:-http://localhost:8074/}\n"
 },
 {
  "id": "excalidraw",
  "name": "Excalidraw",
  "category": "Tools",
  "icon": "excalidraw",
  "description": "Hand-drawn style whiteboard for diagrams and sketches.",
  "compose": "services:\n  excalidraw:\n    image: excalidraw/excalidraw:latest\n    container_name: excalidraw\n    restart: unless-stopped\n    ports:\n      - \"${EXCALIDRAW_PORT:-8072}:80\"\n"
 },
 {
  "id": "drawio",
  "name": "draw.io",
  "category": "Tools",
  "icon": "draw-io",
  "description": "Diagram editor (flowcharts, network diagrams), files stay in your browser.",
  "compose": "services:\n  drawio:\n    image: jgraph/drawio:latest\n    container_name: drawio\n    restart: unless-stopped\n    ports:\n      - \"${DRAWIO_PORT:-8073}:8080\"\n"
 },
 {
  "id": "node-red",
  "name": "Node-RED",
  "category": "Home",
  "icon": "node-red",
  "description": "Flow-based automation, popular with Home Assistant and MQTT.",
  "compose": "services:\n  node-red:\n    image: nodered/node-red:latest\n    container_name: node-red\n    restart: unless-stopped\n    ports:\n      - \"${NODE_RED_PORT:-1880}:1880\"\n    volumes:\n      - ./data:/data\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n",
  "note": "The data folder must be writable by user 1000 (chown 1000 ./data)."
 },
 {
  "id": "mosquitto",
  "name": "Mosquitto",
  "category": "Home",
  "icon": "mosquitto",
  "description": "MQTT broker for sensors, Zigbee2MQTT and Home Assistant.",
  "compose": "services:\n  mosquitto:\n    image: eclipse-mosquitto:2\n    container_name: mosquitto\n    restart: unless-stopped\n    ports:\n      - \"${MQTT_PORT:-1883}:1883\"\n    volumes:\n      - ./config:/mosquitto/config\n      - ./data:/mosquitto/data\n      - ./log:/mosquitto/log\n",
  "note": "Mosquitto 2 only accepts local clients until config/mosquitto.conf has a listener, e.g. \"listener 1883\" and \"allow_anonymous true\" (or a password file)."
 },
 {
  "id": "wallos",
  "name": "Wallos",
  "category": "Home",
  "icon": "wallos",
  "description": "Track subscriptions and what they cost each month.",
  "compose": "services:\n  wallos:\n    image: bellamy/wallos:latest\n    container_name: wallos\n    restart: unless-stopped\n    ports:\n      - \"${WALLOS_PORT:-8282}:80\"\n    volumes:\n      - ./db:/var/www/html/db\n      - ./logos:/var/www/html/images/uploads/logos\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n"
 },
 {
  "id": "transmission",
  "name": "Transmission",
  "category": "Media",
  "icon": "transmission",
  "description": "Lightweight torrent client with a web UI.",
  "compose": "services:\n  transmission:\n    image: lscr.io/linuxserver/transmission:latest\n    container_name: transmission\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      USER: ${WEB_USER:-admin}\n      PASS: ${WEB_PASSWORD:-}\n    ports:\n      - \"${TRANSMISSION_PORT:-9091}:9091\"\n      - \"51413:51413\"\n      - \"51413:51413/udp\"\n    volumes:\n      - ./config:/config\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n"
 },
 {
  "id": "deluge",
  "name": "Deluge",
  "category": "Media",
  "icon": "deluge",
  "description": "Torrent client with plugins. Default web password: deluge.",
  "compose": "services:\n  deluge:\n    image: lscr.io/linuxserver/deluge:latest\n    container_name: deluge\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${DELUGE_PORT:-8112}:8112\"\n    volumes:\n      - ./config:/config\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n",
  "note": "Change the default web password (deluge) after the first sign-in."
 },
 {
  "id": "sabnzbd",
  "name": "SABnzbd",
  "category": "Media",
  "icon": "sabnzbd",
  "description": "Usenet downloader.",
  "compose": "services:\n  sabnzbd:\n    image: lscr.io/linuxserver/sabnzbd:latest\n    container_name: sabnzbd\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${SABNZBD_PORT:-8085}:8080\"\n    volumes:\n      - ./config:/config\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n"
 },
 {
  "id": "komga",
  "name": "Komga",
  "category": "Media",
  "icon": "komga",
  "description": "Comics and manga server with a reader and OPDS.",
  "compose": "services:\n  komga:\n    image: gotson/komga:latest\n    container_name: komga\n    restart: unless-stopped\n    ports:\n      - \"${KOMGA_PORT:-25600}:25600\"\n    volumes:\n      - ./config:/config\n      - ${BOOKS_DIR:-/srv/media/comics}:/data\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n"
 },
 {
  "id": "metube",
  "name": "MeTube",
  "category": "Media",
  "icon": "metube",
  "description": "Download videos from YouTube and many other sites (yt-dlp) in the browser.",
  "compose": "services:\n  metube:\n    image: ghcr.io/alexta69/metube:latest\n    container_name: metube\n    restart: unless-stopped\n    ports:\n      - \"${METUBE_PORT:-8091}:8081\"\n    volumes:\n      - ${DOWNLOADS_DIR:-./downloads}:/downloads\n"
 },
 {
  "id": "photoprism",
  "name": "PhotoPrism",
  "category": "Photos",
  "icon": "photoprism",
  "description": "Photo library with AI tagging, places and faces.",
  "compose": "services:\n  photoprism:\n    image: photoprism/photoprism:latest\n    container_name: photoprism\n    restart: unless-stopped\n    ports:\n      - \"${PHOTOPRISM_PORT:-2342}:2342\"\n    environment:\n      PHOTOPRISM_ADMIN_USER: admin\n      PHOTOPRISM_ADMIN_PASSWORD: ${ADMIN_PASSWORD:-}\n      PHOTOPRISM_DATABASE_DRIVER: sqlite\n      PHOTOPRISM_SITE_URL: ${SITE_URL:-http://localhost:2342/}\n      PHOTOPRISM_ORIGINALS_LIMIT: 5000\n    volumes:\n      - ${PHOTOS_DIR:-/srv/photos}:/photoprism/originals\n      - ./storage:/photoprism/storage\n",
  "note": "Large libraries are faster with MariaDB; SQLite is fine to start."
 },
 {
  "id": "duplicati",
  "name": "Duplicati",
  "category": "Backup",
  "icon": "duplicati",
  "description": "Encrypted backups of folders to cloud storage, with a web UI.",
  "compose": "services:\n  duplicati:\n    image: lscr.io/linuxserver/duplicati:latest\n    container_name: duplicati\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      SETTINGS_ENCRYPTION_KEY: ${ENCRYPTION_KEY:-}\n      DUPLICATI__WEBSERVICE_PASSWORD: ${WEB_PASSWORD:-}\n    ports:\n      - \"${DUPLICATI_PORT:-8200}:8200\"\n    volumes:\n      - ./config:/config\n      - ${BACKUP_SOURCE:-/srv}:/source:ro\n      - ${BACKUP_TARGET:-/srv/backups}:/backups\n",
  "note": "Trinity backs up stacks and volumes itself (Backups); Duplicati is for other folders."
 },
 {
  "id": "glances",
  "name": "Glances",
  "category": "Monitoring",
  "icon": "glances",
  "description": "System monitor in the browser; Trinity can show it as an integration.",
  "compose": "services:\n  glances:\n    image: nicolargo/glances:latest-full\n    container_name: glances\n    restart: unless-stopped\n    pid: host\n    ports:\n      - \"${GLANCES_PORT:-61208}:61208\"\n    environment:\n      GLANCES_OPT: -w\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock:ro\n      - /etc/os-release:/etc/os-release:ro\n"
 },
 {
  "id": "netdata",
  "name": "Netdata",
  "category": "Monitoring",
  "icon": "netdata",
  "description": "Real-time metrics for everything on the machine, thousands of charts.",
  "compose": "services:\n  netdata:\n    image: netdata/netdata:stable\n    container_name: netdata\n    restart: unless-stopped\n    pid: host\n    network_mode: host\n    cap_add:\n      - SYS_PTRACE\n      - SYS_ADMIN\n    security_opt:\n      - apparmor:unconfined\n    volumes:\n      - netdataconfig:/etc/netdata\n      - netdatalib:/var/lib/netdata\n      - netdatacache:/var/cache/netdata\n      - /:/host/root:ro,rslave\n      - /etc/passwd:/host/etc/passwd:ro\n      - /etc/group:/host/etc/group:ro\n      - /etc/localtime:/etc/localtime:ro\n      - /proc:/host/proc:ro\n      - /sys:/host/sys:ro\n      - /etc/os-release:/host/etc/os-release:ro\n      - /var/run/docker.sock:/var/run/docker.sock:ro\n\nvolumes:\n  netdataconfig:\n  netdatalib:\n  netdatacache:\n",
  "note": "Uses host networking: the UI is on port 19999."
 },
 {
  "id": "beszel",
  "name": "Beszel",
  "category": "Monitoring",
  "icon": "beszel",
  "description": "Lightweight server monitoring hub with history and alerts.",
  "compose": "services:\n  beszel:\n    image: henrygd/beszel:latest\n    container_name: beszel\n    restart: unless-stopped\n    ports:\n      - \"${BESZEL_PORT:-8090}:8090\"\n    volumes:\n      - ./data:/beszel_data\n",
  "note": "Add an agent on each machine from the hub (it shows the compose snippet)."
 },
 {
  "id": "scrutiny",
  "name": "Scrutiny",
  "category": "Monitoring",
  "icon": "scrutiny",
  "description": "Hard drive S.M.A.R.T. health with history and failure prediction.",
  "compose": "services:\n  scrutiny:\n    image: ghcr.io/analogj/scrutiny:master-omnibus\n    container_name: scrutiny\n    restart: unless-stopped\n    cap_add:\n      - SYS_RAWIO\n    ports:\n      - \"${SCRUTINY_PORT:-8087}:8080\"\n    volumes:\n      - /run/udev:/run/udev:ro\n      - ./config:/opt/scrutiny/config\n      - ./influxdb:/opt/scrutiny/influxdb\n    devices:\n      - ${DISK_1:-/dev/sda}:${DISK_1:-/dev/sda}\n",
  "note": "List each disk under devices (one line per disk, e.g. /dev/sdb, /dev/nvme0)."
 },
 {
  "id": "wikijs",
  "name": "Wiki.js",
  "category": "Docs",
  "icon": "wikijs",
  "description": "Modern wiki with a visual and Markdown editor.",
  "compose": "services:\n  wiki:\n    image: ghcr.io/requarks/wiki:2\n    container_name: wikijs\n    restart: unless-stopped\n    ports:\n      - \"${WIKI_PORT:-3010}:3000\"\n    environment:\n      DB_TYPE: postgres\n      DB_HOST: db\n      DB_PORT: 5432\n      DB_USER: wikijs\n      DB_PASS: ${DB_PASSWORD:-}\n      DB_NAME: wiki\n    depends_on:\n      - db\n\n  db:\n    image: postgres:16-alpine\n    container_name: wikijs-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: wiki\n      POSTGRES_USER: wikijs\n      POSTGRES_PASSWORD: ${DB_PASSWORD:-}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n"
 },
 {
  "id": "kanboard",
  "name": "Kanboard",
  "category": "Docs",
  "icon": "kanboard",
  "description": "Simple kanban board for projects. Default login admin / admin.",
  "compose": "services:\n  kanboard:\n    image: kanboard/kanboard:latest\n    container_name: kanboard\n    restart: unless-stopped\n    ports:\n      - \"${KANBOARD_PORT:-8089}:80\"\n    volumes:\n      - ./data:/var/www/app/data\n      - ./plugins:/var/www/app/plugins\n",
  "note": "Change the default admin / admin password right away."
 },
 {
  "id": "gitea",
  "name": "Gitea",
  "category": "Development",
  "icon": "gitea",
  "description": "Self-hosted Git service with issues, pull requests and CI.",
  "compose": "services:\n  gitea:\n    image: gitea/gitea:latest\n    container_name: gitea\n    restart: unless-stopped\n    environment:\n      USER_UID: ${PUID:-1000}\n      USER_GID: ${PGID:-1000}\n    ports:\n      - \"${GITEA_PORT:-3020}:3000\"\n      - \"${GITEA_SSH_PORT:-2223}:22\"\n    volumes:\n      - ./data:/data\n      - /etc/localtime:/etc/localtime:ro\n"
 },
 {
  "id": "grocy",
  "name": "Grocy",
  "category": "Home",
  "icon": "grocy",
  "description": "Groceries, household chores and stock at home. Default login admin / admin.",
  "compose": "services:\n  grocy:\n    image: lscr.io/linuxserver/grocy:latest\n    container_name: grocy\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${GROCY_PORT:-9283}:80\"\n    volumes:\n      - ./config:/config\n",
  "note": "Change the default admin / admin password right away."
 },
 {
  "id": "homebridge",
  "name": "Homebridge",
  "category": "Home",
  "icon": "homebridge",
  "description": "Brings devices without HomeKit support into Apple Home.",
  "compose": "services:\n  homebridge:\n    image: homebridge/homebridge:latest\n    container_name: homebridge\n    restart: unless-stopped\n    network_mode: host\n    volumes:\n      - ./data:/homebridge\n",
  "note": "Uses host networking: the UI is on port 8581."
 },
 {
  "id": "esphome",
  "name": "ESPHome",
  "category": "Home",
  "icon": "esphome",
  "description": "Firmware for ESP32 / ESP8266 sensors, managed from the browser.",
  "compose": "services:\n  esphome:\n    image: ghcr.io/esphome/esphome:latest\n    container_name: esphome\n    restart: unless-stopped\n    network_mode: host\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/config\n      - /etc/localtime:/etc/localtime:ro\n",
  "note": "Uses host networking: the UI is on port 6052."
 },
 {
  "id": "zigbee2mqtt",
  "name": "Zigbee2MQTT",
  "category": "Home",
  "icon": "zigbee2mqtt",
  "description": "Zigbee devices without the vendor hubs, over MQTT.",
  "compose": "services:\n  zigbee2mqtt:\n    image: koenkk/zigbee2mqtt:latest\n    container_name: zigbee2mqtt\n    restart: unless-stopped\n    ports:\n      - \"${Z2M_PORT:-8088}:8080\"\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./data:/app/data\n      - /run/udev:/run/udev:ro\n    devices:\n      - ${ZIGBEE_ADAPTER:-/dev/ttyUSB0}:/dev/ttyACM0\n",
  "note": "Needs an MQTT broker (e.g. the Mosquitto app) and your Zigbee adapter path. Use /dev/serial/by-id/... for a stable name."
 },
 {
  "id": "cloudflared",
  "name": "Cloudflare Tunnel",
  "category": "Network",
  "icon": "cloudflare",
  "description": "Publish services through Cloudflare without opening ports.",
  "compose": "services:\n  cloudflared:\n    image: cloudflare/cloudflared:latest\n    container_name: cloudflared\n    restart: unless-stopped\n    command: tunnel --no-autoupdate run\n    environment:\n      TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL:-}\n",
  "note": "Create a tunnel in the Cloudflare dashboard (Zero Trust → Networks → Tunnels) and paste its token."
 },
 {
  "id": "tailscale",
  "name": "Tailscale",
  "category": "Network",
  "icon": "tailscale",
  "description": "Reach your homelab from anywhere over WireGuard, with subnet routing.",
  "compose": "services:\n  tailscale:\n    image: tailscale/tailscale:latest\n    container_name: tailscale\n    restart: unless-stopped\n    network_mode: host\n    cap_add:\n      - NET_ADMIN\n      - NET_RAW\n    devices:\n      - /dev/net/tun:/dev/net/tun\n    environment:\n      TS_AUTHKEY: ${TAILSCALE_AUTH:-}\n      TS_HOSTNAME: ${TS_HOSTNAME:-homelab}\n      TS_STATE_DIR: /var/lib/tailscale\n      TS_ROUTES: ${TS_ROUTES:-}\n      TS_EXTRA_ARGS: ${TS_EXTRA_ARGS:-}\n    volumes:\n      - ./state:/var/lib/tailscale\n",
  "note": "Create an auth key in the Tailscale admin console. TS_ROUTES (e.g. 192.168.1.0/24) shares your LAN; approve it in the console."
 },
 {
  "id": "wg-easy",
  "name": "WireGuard (wg-easy)",
  "category": "Network",
  "icon": "wireguard",
  "description": "WireGuard VPN with a web UI for clients and QR codes.",
  "compose": "services:\n  wg-easy:\n    image: ghcr.io/wg-easy/wg-easy:15\n    container_name: wg-easy\n    restart: unless-stopped\n    environment:\n      INSECURE: ${INSECURE:-true}\n    ports:\n      - \"51820:51820/udp\"\n      - \"${WG_UI_PORT:-51821}:51821/tcp\"\n    cap_add:\n      - NET_ADMIN\n      - SYS_MODULE\n    sysctls:\n      net.ipv4.ip_forward: 1\n      net.ipv4.conf.all.src_valid_mark: 1\n    volumes:\n      - ./etc_wireguard:/etc/wireguard\n      - /lib/modules:/lib/modules:ro\n",
  "note": "Forward UDP 51820 on your router. Set INSECURE to false once the UI is behind HTTPS."
 },
 {
  "id": "rustdesk",
  "name": "RustDesk Server",
  "category": "Network",
  "icon": "rustdesk",
  "description": "Your own relay for RustDesk remote desktop.",
  "compose": "services:\n  hbbs:\n    image: rustdesk/rustdesk-server:latest\n    container_name: rustdesk-hbbs\n    restart: unless-stopped\n    command: hbbs\n    network_mode: host\n    volumes:\n      - ./data:/root\n    depends_on:\n      - hbbr\n\n  hbbr:\n    image: rustdesk/rustdesk-server:latest\n    container_name: rustdesk-hbbr\n    restart: unless-stopped\n    command: hbbr\n    network_mode: host\n    volumes:\n      - ./data:/root\n",
  "note": "Open TCP 21115-21117 and UDP 21116. The client key is in data/id_ed25519.pub."
 },
 {
  "id": "minecraft",
  "name": "Minecraft server",
  "category": "Games",
  "icon": "minecraft",
  "description": "Java Edition server (Paper), with automatic downloads and updates.",
  "compose": "services:\n  minecraft:\n    image: itzg/minecraft-server:latest\n    container_name: minecraft\n    restart: unless-stopped\n    tty: true\n    stdin_open: true\n    ports:\n      - \"${MINECRAFT_PORT:-25565}:25565\"\n    environment:\n      EULA: \"TRUE\"\n      TYPE: ${SERVER_TYPE:-PAPER}\n      VERSION: ${MC_VERSION:-LATEST}\n      MEMORY: ${MEMORY:-2G}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./data:/data\n",
  "note": "Deploying accepts the Minecraft EULA (minecraft.net/eula)."
 },
 {
  "id": "passbolt",
  "name": "Passbolt",
  "category": "Security",
  "icon": "passbolt",
  "description": "Password manager for teams and families, end-to-end encrypted with OpenPGP.",
  "compose": "services:\n  db:\n    image: mariadb:11\n    container_name: passbolt-db\n    restart: unless-stopped\n    environment:\n      MYSQL_RANDOM_ROOT_PASSWORD: \"true\"\n      MYSQL_DATABASE: passbolt\n      MYSQL_USER: passbolt\n      MYSQL_PASSWORD: ${DB_PASSWORD:-}\n    volumes:\n      - ./db:/var/lib/mysql\n\n  passbolt:\n    image: passbolt/passbolt:latest-ce\n    container_name: passbolt\n    restart: unless-stopped\n    depends_on:\n      - db\n    environment:\n      APP_FULL_BASE_URL: ${BASE_URL:-https://passbolt.example.com}\n      DATASOURCES_DEFAULT_HOST: db\n      DATASOURCES_DEFAULT_USERNAME: passbolt\n      DATASOURCES_DEFAULT_PASSWORD: ${DB_PASSWORD:-}\n      DATASOURCES_DEFAULT_DATABASE: passbolt\n      EMAIL_DEFAULT_FROM: ${MAIL_FROM:-passbolt@example.com}\n      EMAIL_TRANSPORT_DEFAULT_HOST: ${SMTP_HOST:-}\n      EMAIL_TRANSPORT_DEFAULT_PORT: ${SMTP_PORT:-587}\n      EMAIL_TRANSPORT_DEFAULT_USERNAME: ${SMTP_USER:-}\n      EMAIL_TRANSPORT_DEFAULT_PASSWORD: ${SMTP_PASSWORD:-}\n      EMAIL_TRANSPORT_DEFAULT_TLS: \"true\"\n    volumes:\n      - ./gpg:/etc/passbolt/gpg\n      - ./jwt:/etc/passbolt/jwt\n    command: [\"/usr/bin/wait-for.sh\", \"-t\", \"0\", \"db:3306\", \"--\", \"/docker-entrypoint.sh\"]\n    ports:\n      - \"${PASSBOLT_HTTP_PORT:-8095}:80\"\n      - \"${PASSBOLT_PORT:-8445}:443\"\n",
  "note": "BASE_URL must be the address you will use (behind HTTPS). Create the first admin on the host: docker exec passbolt su -m -c \"/usr/share/php/passbolt/bin/cake passbolt register_user -u you@example.com -f First -l Last -r admin\" -s /bin/sh www-data"
 },
 {
  "id": "crafty",
  "name": "Crafty Controller",
  "category": "Games",
  "icon": "crafty-controller",
  "description": "Run and manage many Minecraft servers (Java and Bedrock) from a web panel.",
  "compose": "services:\n  crafty:\n    image: registry.gitlab.com/crafty-controller/crafty-4:latest\n    container_name: crafty\n    restart: unless-stopped\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${CRAFTY_PORT:-8444}:8443\"\n      - \"19132:19132/udp\"\n      - \"25500-25600:25500-25600\"\n    volumes:\n      - ./backups:/crafty/backups\n      - ./logs:/crafty/logs\n      - ./servers:/crafty/servers\n      - ./config:/crafty/app/config\n      - ./import:/crafty/import\n",
  "note": "The panel is HTTPS on its port. The first login is in config/default-creds.txt; Minecraft servers use ports 25500-25600."
 },
 {
  "id": "matrix",
  "name": "Matrix (Synapse + Element)",
  "category": "Chat",
  "icon": "matrix-light",
  "description": "Your own Matrix chat server with the Element web client.",
  "compose": "services:\n  synapse-init:\n    image: matrixdotorg/synapse:latest\n    container_name: synapse-init\n    entrypoint: [\"/bin/sh\", \"-c\", \"[ -f /data/homeserver.yaml ] || /start.py generate\"]\n    environment:\n      SYNAPSE_SERVER_NAME: ${SERVER_NAME:-matrix.example.com}\n      SYNAPSE_REPORT_STATS: \"no\"\n    volumes:\n      - ./data:/data\n\n  synapse:\n    image: matrixdotorg/synapse:latest\n    container_name: synapse\n    restart: unless-stopped\n    depends_on:\n      synapse-init:\n        condition: service_completed_successfully\n    ports:\n      - \"${SYNAPSE_PORT:-8008}:8008\"\n    volumes:\n      - ./data:/data\n\n  element:\n    image: vectorim/element-web:latest\n    container_name: element\n    restart: unless-stopped\n    ports:\n      - \"${ELEMENT_PORT:-8180}:80\"\n",
  "note": "SERVER_NAME is the domain in user names (@you:SERVER_NAME) and cannot change later. Registration is off: create users on the host with docker exec -it synapse register_new_matrix_user -c /data/homeserver.yaml http://localhost:8008. In Element, choose \"Edit\" homeserver and enter yours."
 },
 {
  "id": "livekit",
  "name": "LiveKit (Element Call)",
  "category": "Chat",
  "icon": "element",
  "description": "Voice and video calls for Matrix / Element Call: LiveKit server and its token service.",
  "compose": "services:\n  livekit:\n    image: livekit/livekit-server:latest\n    container_name: livekit\n    restart: unless-stopped\n    network_mode: host\n    environment:\n      LIVEKIT_KEYS: \"${LIVEKIT_KEY:-trinity}: ${LIVEKIT_SECRET:-}\"\n\n  lk-jwt:\n    image: ghcr.io/element-hq/lk-jwt-service:latest\n    container_name: lk-jwt\n    restart: unless-stopped\n    ports:\n      - \"${JWT_PORT:-8092}:8080\"\n    environment:\n      LIVEKIT_URL: ${LIVEKIT_URL:-wss://livekit.example.com}\n      LIVEKIT_KEY: ${LIVEKIT_KEY:-trinity}\n      LIVEKIT_SECRET: ${LIVEKIT_SECRET:-}\n",
  "note": "LiveKit uses host networking: port 7880 (put it behind your proxy as LIVEKIT_URL), TCP 7881 and UDP 50000-60000 open on the router. Then announce it in .well-known/matrix/client as org.matrix.msc4143.rtc_foci with the lk-jwt address."
 },
 {
  "id": "ketesa",
  "name": "Ketesa",
  "category": "Chat",
  "icon": "synapse-light",
  "description": "Admin panel for Synapse: users, rooms, media (the successor of Synapse Admin).",
  "compose": "services:\n  ketesa:\n    image: etkecc/ketesa:latest\n    container_name: ketesa\n    restart: unless-stopped\n    ports:\n      - \"${KETESA_PORT:-8182}:80\"\n",
  "note": "Sign in with a Synapse admin account; the panel needs /_matrix and /_synapse/admin of your homeserver."
 },
 {
  "id": "ollama",
  "name": "Ollama",
  "category": "AI",
  "icon": "ollama",
  "description": "Run large language models on your own hardware.",
  "compose": "services:\n  ollama:\n    image: ollama/ollama:latest\n    container_name: ollama\n    restart: unless-stopped\n    ports:\n      - \"${OLLAMA_PORT:-11434}:11434\"\n    volumes:\n      - ./ollama:/root/.ollama\n",
  "note": "CPU only as it is. For an NVIDIA GPU, open it in the editor and add a GPU reservation. Open WebUI connects with OLLAMA_BASE_URL=http://<this server>:11434."
 },
 {
  "id": "wordpress",
  "name": "WordPress",
  "category": "Web",
  "icon": "wordpress",
  "description": "Websites and blogs, with a MariaDB database.",
  "compose": "services:\n  wordpress:\n    image: wordpress:latest\n    container_name: wordpress\n    restart: unless-stopped\n    ports:\n      - \"${WORDPRESS_PORT:-8080}:80\"\n    environment:\n      WORDPRESS_DB_HOST: wordpress-db\n      WORDPRESS_DB_USER: wordpress\n      WORDPRESS_DB_PASSWORD: ${DB_PASSWORD}\n      WORDPRESS_DB_NAME: wordpress\n    volumes:\n      - ./html:/var/www/html\n    depends_on:\n      - wordpress-db\n  wordpress-db:\n    image: mariadb:11\n    container_name: wordpress-db\n    restart: unless-stopped\n    environment:\n      MARIADB_DATABASE: wordpress\n      MARIADB_USER: wordpress\n      MARIADB_PASSWORD: ${DB_PASSWORD}\n      MARIADB_RANDOM_ROOT_PASSWORD: \"1\"\n    volumes:\n      - ./db:/var/lib/mysql\n"
 },
 {
  "id": "umami",
  "name": "Umami",
  "category": "Web",
  "icon": "umami",
  "description": "Simple, private website analytics.",
  "compose": "services:\n  umami:\n    image: ghcr.io/umami-software/umami:postgresql-latest\n    container_name: umami\n    restart: unless-stopped\n    ports:\n      - \"${UMAMI_PORT:-3000}:3000\"\n    environment:\n      DATABASE_URL: postgresql://umami:${DB_PASSWORD}@umami-db:5432/umami\n      APP_SECRET: ${APP_SECRET}\n    depends_on:\n      umami-db:\n        condition: service_healthy\n  umami-db:\n    image: postgres:16-alpine\n    container_name: umami-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: umami\n      POSTGRES_USER: umami\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U umami -d umami\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "Sign in as admin / umami and change the password right away."
 },
 {
  "id": "jackett",
  "name": "Jackett",
  "category": "Media",
  "icon": "jackett",
  "description": "Indexer proxy for torrent trackers, used by the *arr apps.",
  "compose": "services:\n  jackett:\n    image: lscr.io/linuxserver/jackett:latest\n    container_name: jackett\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${JACKETT_PORT:-9117}:9117\"\n    volumes:\n      - ./config:/config\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/downloads\n"
 },
 {
  "id": "flaresolverr",
  "name": "FlareSolverr",
  "category": "Media",
  "icon": "flaresolverr",
  "description": "Gets past Cloudflare checks for Prowlarr and Jackett.",
  "compose": "services:\n  flaresolverr:\n    image: ghcr.io/flaresolverr/flaresolverr:latest\n    container_name: flaresolverr\n    restart: unless-stopped\n    environment:\n      LOG_LEVEL: info\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${FLARESOLVERR_PORT:-8191}:8191\"\n",
  "note": "In Prowlarr: Settings → Indexers → add FlareSolverr with http://<this server>:8191 and a tag."
 },
 {
  "id": "jdownloader",
  "name": "JDownloader 2",
  "category": "Media",
  "icon": "jdownloader",
  "description": "Download manager with a web interface.",
  "compose": "services:\n  jdownloader:\n    image: jlesage/jdownloader-2:latest\n    container_name: jdownloader\n    restart: unless-stopped\n    environment:\n      USER_ID: ${PUID:-1000}\n      GROUP_ID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${JDOWNLOADER_PORT:-5800}:5800\"\n    volumes:\n      - ./config:/config\n      - ${DOWNLOADS_DIR:-/srv/downloads}:/output\n"
 },
 {
  "id": "pinchflat",
  "name": "Pinchflat",
  "category": "Media",
  "icon": "pinchflat",
  "description": "Downloads YouTube channels and playlists for your media server.",
  "compose": "services:\n  pinchflat:\n    image: ghcr.io/kieraneglin/pinchflat:latest\n    container_name: pinchflat\n    restart: unless-stopped\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${PINCHFLAT_PORT:-8945}:8945\"\n    volumes:\n      - ./config:/config\n      - ${DOWNLOADS_DIR:-/srv/media/youtube}:/downloads\n"
 },
 {
  "id": "privatebin",
  "name": "PrivateBin",
  "category": "Tools",
  "icon": "privatebin",
  "description": "Encrypted pastebin: the server never sees what you paste.",
  "compose": "services:\n  privatebin:\n    image: privatebin/nginx-fpm-alpine:latest\n    container_name: privatebin\n    restart: unless-stopped\n    read_only: true\n    ports:\n      - \"${PRIVATEBIN_PORT:-8080}:8080\"\n    volumes:\n      - privatebin-data:/srv/data\n\nvolumes:\n  privatebin-data:\n"
 },
 {
  "id": "pairdrop",
  "name": "PairDrop",
  "category": "Files",
  "icon": "pairdrop",
  "description": "Send files between your devices in the browser, like AirDrop.",
  "compose": "services:\n  pairdrop:\n    image: lscr.io/linuxserver/pairdrop:latest\n    container_name: pairdrop\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    ports:\n      - \"${PAIRDROP_PORT:-3000}:3000\"\n",
  "note": "Browsers allow it only over HTTPS (or localhost): put it behind a domain."
 },
 {
  "id": "readeck",
  "name": "Readeck",
  "category": "Docs",
  "icon": "readeck",
  "description": "Save web pages to read later, with highlights and e-book export.",
  "compose": "services:\n  readeck:\n    image: codeberg.org/readeck/readeck:latest\n    container_name: readeck\n    restart: unless-stopped\n    ports:\n      - \"${READECK_PORT:-8000}:8000\"\n    volumes:\n      - readeck-data:/readeck\n\nvolumes:\n  readeck-data:\n"
 },
 {
  "id": "lubelogger",
  "name": "LubeLogger",
  "category": "Home",
  "icon": "lubelogger",
  "description": "Vehicle maintenance and fuel log.",
  "compose": "services:\n  lubelogger:\n    image: ghcr.io/hargata/lubelogger:latest\n    container_name: lubelogger\n    restart: unless-stopped\n    ports:\n      - \"${LUBELOGGER_PORT:-8080}:8080\"\n    volumes:\n      - ./data:/App/data\n      - ./keys:/root/.aspnet/DataProtection-Keys\n"
 },
 {
  "id": "rest-server",
  "name": "Restic REST server",
  "category": "Backup",
  "icon": "restic",
  "description": "A backup target on another machine for Trinity backups.",
  "compose": "services:\n  rest-server:\n    image: restic/rest-server:latest\n    container_name: rest-server\n    restart: unless-stopped\n    ports:\n      - \"${REST_PORT:-8000}:8000\"\n    environment:\n      DISABLE_AUTHENTICATION: \"1\"\n    volumes:\n      - ${BACKUP_DIR:-/srv/backups/restic}:/data\n",
  "note": "No login as it is: keep it inside your network. In Trinity, add a repository of type REST with http://<this machine>:8000/<name>."
 },
 {
  "id": "mailcow",
  "name": "mailcow",
  "category": "Mail",
  "icon": "mailcow",
  "description": "Complete mail server: Postfix, Dovecot, SOGo webmail, spam filter, antivirus.",
  "compose": "",
  "guide": [
   "mailcow installs with its own script, so Trinity cannot fill in a template. On the Docker host:",
   "cd /opt/stacks (your stacks folder) && git clone https://github.com/mailcow/mailcow-dockerized && cd mailcow-dockerized",
   "./generate_config.sh  (enter the mail host name, e.g. mail.example.com, and the time zone)",
   "docker compose pull && docker compose up -d",
   "Open https://<mail host> and sign in as admin / moohoo, then change that password right away.",
   "It then shows up in Docker as the stack \"mailcow-dockerized\". Update it with mailcow's own ./update.sh rather than the update button.",
   "Needs ports 25, 80, 443, 465, 587, 993 and 995, and DNS records (MX, SPF, DKIM, DMARC): see docs.mailcow.email."
  ]
 }
];

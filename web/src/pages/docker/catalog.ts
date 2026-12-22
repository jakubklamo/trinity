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
 },
 {
  "id": "emby",
  "name": "Emby",
  "category": "Media",
  "icon": "emby",
  "description": "Media server for movies, shows, music and live TV.",
  "compose": "services:\n  emby:\n    image: lscr.io/linuxserver/emby:latest\n    container_name: emby\n    restart: unless-stopped\n    ports:\n      - \"${EMBY_PORT:-8097}:8096\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/config\n      - ${MEDIA_DIR:-/srv/media}:/media\n"
 },
 {
  "id": "seerr",
  "name": "Seerr",
  "category": "Media",
  "icon": "seerr",
  "description": "Requests for Jellyfin, Plex and Emby. The successor of Overseerr and Jellyseerr.",
  "compose": "services:\n  seerr:\n    image: ghcr.io/seerr-team/seerr:latest\n    container_name: seerr\n    restart: unless-stopped\n    ports:\n      - \"${SEERR_PORT:-5056}:5055\"\n    init: true\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - seerr-config:/app/config\n\nvolumes:\n  seerr-config:\n",
  "note": "Coming from Jellyseerr or Overseerr: copy its config folder into the volume, Seerr takes the data over."
 },
 {
  "id": "maintainerr",
  "name": "Maintainerr",
  "category": "Media",
  "icon": "maintainerr",
  "description": "Cleans up a media library by rules: old, unwatched, too large.",
  "compose": "services:\n  maintainerr:\n    image: ghcr.io/maintainerr/maintainerr:latest\n    container_name: maintainerr\n    restart: unless-stopped\n    ports:\n      - \"${MAINTAINERR_PORT:-6246}:6246\"\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - maintainerr-data:/opt/data\n\nvolumes:\n  maintainerr-data:\n"
 },
 {
  "id": "wizarr",
  "name": "Wizarr",
  "category": "Media",
  "icon": "wizarr",
  "description": "Invitations for Plex, Jellyfin and Emby: a link, and the guest is set up.",
  "compose": "services:\n  wizarr:\n    image: ghcr.io/wizarrrr/wizarr:latest\n    container_name: wizarr\n    restart: unless-stopped\n    ports:\n      - \"${WIZARR_PORT:-5690}:5690\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./database:/data/database\n      - ./wizard:/data/wizard_steps\n"
 },
 {
  "id": "jellystat",
  "name": "Jellystat",
  "category": "Media",
  "icon": "jellystat",
  "description": "Statistics for Jellyfin: who watched what, when and for how long.",
  "compose": "services:\n  jellystat:\n    image: cyfershepard/jellystat:latest\n    container_name: jellystat\n    restart: unless-stopped\n    ports:\n      - \"${JELLYSTAT_PORT:-3021}:3000\"\n    environment:\n      POSTGRES_USER: jellystat\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n      POSTGRES_IP: jellystat-db\n      POSTGRES_PORT: 5432\n      JWT_SECRET: ${JWT_SECRET}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./backup:/app/backend/backup-data\n    depends_on:\n      jellystat-db:\n        condition: service_healthy\n\n  jellystat-db:\n    image: postgres:17-alpine\n    container_name: jellystat-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: jellystat\n      POSTGRES_USER: jellystat\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U jellystat -d jellystat\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "Needs a Jellyfin API key: Dashboard, API Keys."
 },
 {
  "id": "tdarr",
  "name": "Tdarr",
  "category": "Media",
  "icon": "tdarr",
  "description": "Converts a media library to smaller formats, with rules and a queue.",
  "compose": "services:\n  tdarr:\n    image: ghcr.io/haveagitgat/tdarr:latest\n    container_name: tdarr\n    restart: unless-stopped\n    ports:\n      - \"${TDARR_PORT:-8265}:8265\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      serverIP: 0.0.0.0\n      serverPort: 8266\n      webUIPort: 8265\n      internalNode: \"true\"\n      inContainer: \"true\"\n      nodeName: InternalNode\n    volumes:\n      - ./server:/app/server\n      - ./configs:/app/configs\n      - ./logs:/app/logs\n      - ${MEDIA_DIR:-/srv/media}:/media\n      - ${CACHE_DIR:-./cache}:/temp\n",
  "note": "It rewrites files in the media folder. Try it on a copy first. For hardware encoding pass /dev/dri or the GPU to the container."
 },
 {
  "id": "autobrr",
  "name": "autobrr",
  "category": "Media",
  "icon": "autobrr",
  "description": "Watches indexers and sends new releases to your download client within seconds.",
  "compose": "services:\n  autobrr:\n    image: ghcr.io/autobrr/autobrr:latest\n    container_name: autobrr\n    restart: unless-stopped\n    ports:\n      - \"${AUTOBRR_PORT:-7474}:7474\"\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/config\n"
 },
 {
  "id": "slskd",
  "name": "slskd",
  "category": "Media",
  "icon": "slskd",
  "description": "Soulseek client with a web interface, for finding rare music.",
  "compose": "services:\n  slskd:\n    image: slskd/slskd:latest\n    container_name: slskd\n    restart: unless-stopped\n    ports:\n      - \"${SLSKD_PORT:-5030}:5030\"\n      - \"50300:50300\"\n    environment:\n      SLSKD_REMOTE_CONFIGURATION: \"true\"\n      SLSKD_SHARED_DIR: /music\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./app:/app\n      - ${MUSIC_DIR:-/srv/media/music}:/music:ro\n",
  "note": "Sign in as slskd / slskd and change it in the options. Forward port 50300 on your router."
 },
 {
  "id": "calibre-web-automated",
  "name": "Calibre-Web Automated",
  "category": "Media",
  "icon": "calibre-web",
  "description": "Calibre-Web that also imports, converts and tidies up books put into a folder.",
  "compose": "services:\n  calibre-web-automated:\n    image: crocodilestick/calibre-web-automated:latest\n    container_name: calibre-web-automated\n    restart: unless-stopped\n    ports:\n      - \"${CWA_PORT:-8098}:8083\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/config\n      - ${INGEST_DIR:-./ingest}:/cwa-book-ingest\n      - ${BOOKS_DIR:-./library}:/calibre-library\n",
  "note": "Sign in as admin / admin123 and change the password. Files in the ingest folder are deleted after they were imported."
 },
 {
  "id": "romm",
  "name": "RomM",
  "category": "Games",
  "icon": "romm",
  "description": "Library for your game ROMs, with covers and playing in the browser.",
  "compose": "services:\n  romm:\n    image: rommapp/romm:latest\n    container_name: romm\n    restart: unless-stopped\n    ports:\n      - \"${ROMM_PORT:-8099}:8080\"\n    environment:\n      DB_HOST: romm-db\n      DB_NAME: romm\n      DB_USER: romm\n      DB_PASSWD: ${DB_PASSWORD}\n      ROMM_AUTH_SECRET_KEY: ${AUTH_SECRET_KEY}\n    volumes:\n      - ./resources:/romm/resources\n      - ./redis:/redis-data\n      - ./assets:/romm/assets\n      - ./config:/romm/config\n      - ${ROMS_DIR:-/srv/media/roms}:/romm/library\n    depends_on:\n      romm-db:\n        condition: service_healthy\n\n  romm-db:\n    image: mariadb:11\n    container_name: romm-db\n    restart: unless-stopped\n    environment:\n      MARIADB_RANDOM_ROOT_PASSWORD: \"yes\"\n      MARIADB_DATABASE: romm\n      MARIADB_USER: romm\n      MARIADB_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/mysql\n    healthcheck:\n      test: [\"CMD\", \"healthcheck.sh\", \"--connect\", \"--innodb_initialized\"]\n      start_period: 30s\n      interval: 10s\n      timeout: 5s\n      retries: 10\n"
 },
 {
  "id": "music-assistant",
  "name": "Music Assistant",
  "category": "Media",
  "icon": "music-assistant",
  "description": "Plays music from streaming services and your own files on any speaker in the house.",
  "compose": "services:\n  music-assistant:\n    image: ghcr.io/music-assistant/server:latest\n    container_name: music-assistant\n    restart: unless-stopped\n    network_mode: host\n    volumes:\n      - ./data:/data\n      - ${MUSIC_DIR:-/srv/media/music}:/media:ro\n",
  "note": "Opens on port 8095. Uses host networking to find the speakers."
 },
 {
  "id": "trilium",
  "name": "Trilium Notes",
  "category": "Docs",
  "icon": "trilium",
  "description": "Notes in a tree, with links, code and encryption. For large personal knowledge bases.",
  "compose": "services:\n  trilium:\n    image: triliumnext/trilium:latest\n    container_name: trilium\n    restart: unless-stopped\n    ports:\n      - \"${TRILIUM_PORT:-8101}:8080\"\n    volumes:\n      - ./data:/home/node/trilium-data\n"
 },
 {
  "id": "karakeep",
  "name": "Karakeep",
  "category": "Docs",
  "icon": "karakeep",
  "description": "Bookmarks, notes and pictures, tagged by AI and searchable. Formerly Hoarder.",
  "compose": "services:\n  karakeep:\n    image: ghcr.io/karakeep-app/karakeep:release\n    container_name: karakeep\n    restart: unless-stopped\n    ports:\n      - \"${KARAKEEP_PORT:-3022}:3000\"\n    environment:\n      NEXTAUTH_URL: ${PUBLIC_URL:-http://localhost:3022}\n      NEXTAUTH_SECRET: ${AUTH_SECRET}\n      MEILI_ADDR: http://karakeep-search:7700\n      MEILI_MASTER_KEY: ${SEARCH_KEY}\n      BROWSER_WEB_URL: http://karakeep-chrome:9222\n      DATA_DIR: /data\n    volumes:\n      - ./data:/data\n    depends_on:\n      - karakeep-search\n      - karakeep-chrome\n\n  karakeep-search:\n    image: getmeili/meilisearch:v1.55.0\n    container_name: karakeep-search\n    restart: unless-stopped\n    environment:\n      MEILI_MASTER_KEY: ${SEARCH_KEY}\n      MEILI_NO_ANALYTICS: \"true\"\n    volumes:\n      - ./search:/meili_data\n\n  karakeep-chrome:\n    image: ghcr.io/karakeep-app/karakeep-chrome:release\n    container_name: karakeep-chrome\n    restart: unless-stopped\n    init: true\n    command:\n      - --disable-gpu\n      - --disable-dev-shm-usage\n      - --hide-scrollbars\n",
  "note": "PUBLIC_URL is the address you open it at. The first account you create is the admin."
 },
 {
  "id": "linkwarden",
  "name": "Linkwarden",
  "category": "Docs",
  "icon": "linkwarden",
  "description": "Bookmarks for teams that keep a copy of every page.",
  "compose": "services:\n  linkwarden:\n    image: ghcr.io/linkwarden/linkwarden:latest\n    container_name: linkwarden\n    restart: unless-stopped\n    ports:\n      - \"${LINKWARDEN_PORT:-3023}:3000\"\n    environment:\n      DATABASE_URL: postgresql://linkwarden:${DB_PASSWORD}@linkwarden-db:5432/linkwarden\n      NEXTAUTH_SECRET: ${AUTH_SECRET}\n      NEXTAUTH_URL: ${PUBLIC_URL:-http://localhost:3023}/api/v1/auth\n    volumes:\n      - ./data:/data/data\n    depends_on:\n      linkwarden-db:\n        condition: service_healthy\n\n  linkwarden-db:\n    image: postgres:16-alpine\n    container_name: linkwarden-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: linkwarden\n      POSTGRES_USER: linkwarden\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U linkwarden -d linkwarden\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "PUBLIC_URL is the address you open it at, without a slash at the end."
 },
 {
  "id": "wallabag",
  "name": "wallabag",
  "category": "Docs",
  "icon": "wallabag",
  "description": "Save articles and read them later without the clutter.",
  "compose": "services:\n  wallabag:\n    image: wallabag/wallabag:latest\n    container_name: wallabag\n    restart: unless-stopped\n    ports:\n      - \"${WALLABAG_PORT:-8102}:80\"\n    environment:\n      SYMFONY__ENV__DOMAIN_NAME: ${PUBLIC_URL:-http://localhost:8102}\n    volumes:\n      - ./data:/var/www/wallabag/data\n      - ./images:/var/www/wallabag/web/assets/images\n",
  "note": "PUBLIC_URL is the address you open it at. Sign in as wallabag / wallabag and change the password."
 },
 {
  "id": "planka",
  "name": "Planka",
  "category": "Docs",
  "icon": "planka",
  "description": "Kanban boards for projects, in the style of Trello.",
  "compose": "services:\n  planka:\n    image: ghcr.io/plankanban/planka:latest\n    container_name: planka\n    restart: unless-stopped\n    ports:\n      - \"${PLANKA_PORT:-3024}:1337\"\n    environment:\n      BASE_URL: ${PUBLIC_URL:-http://localhost:3024}\n      DATABASE_URL: postgresql://planka:${DB_PASSWORD}@planka-db:5432/planka\n      SECRET_KEY: ${SECRET_KEY}\n      DEFAULT_ADMIN_EMAIL: ${ADMIN_EMAIL:-admin@example.com}\n      DEFAULT_ADMIN_PASSWORD: ${ADMIN_PASSWORD}\n      DEFAULT_ADMIN_NAME: Admin\n      DEFAULT_ADMIN_USERNAME: admin\n    volumes:\n      - planka-data:/app/data\n    depends_on:\n      planka-db:\n        condition: service_healthy\n\n  planka-db:\n    image: postgres:16-alpine\n    container_name: planka-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: planka\n      POSTGRES_USER: planka\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U planka -d planka\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n\nvolumes:\n  planka-data:\n",
  "note": "PUBLIC_URL must be the address you open it at. Sign in as admin with ADMIN_PASSWORD."
 },
 {
  "id": "nocodb",
  "name": "NocoDB",
  "category": "Docs",
  "icon": "nocodb",
  "description": "Turns databases into smart spreadsheets. An alternative to Airtable.",
  "compose": "services:\n  nocodb:\n    image: nocodb/nocodb:latest\n    container_name: nocodb\n    restart: unless-stopped\n    ports:\n      - \"${NOCODB_PORT:-8103}:8080\"\n    volumes:\n      - ./data:/usr/app/data\n"
 },
 {
  "id": "docmost",
  "name": "Docmost",
  "category": "Docs",
  "icon": "docmost",
  "description": "Wiki for teams with editing together in real time.",
  "compose": "services:\n  docmost:\n    image: docmost/docmost:latest\n    container_name: docmost\n    restart: unless-stopped\n    ports:\n      - \"${DOCMOST_PORT:-3025}:3000\"\n    environment:\n      APP_URL: ${PUBLIC_URL:-http://localhost:3025}\n      APP_SECRET: ${APP_SECRET}-${APP_SECRET}\n      DATABASE_URL: postgresql://docmost:${DB_PASSWORD}@docmost-db:5432/docmost\n      REDIS_URL: redis://docmost-redis:6379\n    volumes:\n      - docmost-storage:/app/data/storage\n    depends_on:\n      docmost-db:\n        condition: service_healthy\n      docmost-redis:\n        condition: service_started\n\n  docmost-redis:\n    image: redis:8-alpine\n    container_name: docmost-redis\n    restart: unless-stopped\n    command: [\"redis-server\", \"--appendonly\", \"yes\"]\n    volumes:\n      - ./redis:/data\n\n  docmost-db:\n    image: postgres:17-alpine\n    container_name: docmost-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: docmost\n      POSTGRES_USER: docmost\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U docmost -d docmost\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n\nvolumes:\n  docmost-storage:\n",
  "note": "PUBLIC_URL is the address you open it at."
 },
 {
  "id": "docuseal",
  "name": "DocuSeal",
  "category": "Docs",
  "icon": "docuseal",
  "description": "Fill in and sign PDF documents online. An alternative to DocuSign.",
  "compose": "services:\n  docuseal:\n    image: docuseal/docuseal:latest\n    container_name: docuseal\n    restart: unless-stopped\n    ports:\n      - \"${DOCUSEAL_PORT:-3026}:3000\"\n    volumes:\n      - ./data:/data\n"
 },
 {
  "id": "miniflux",
  "name": "Miniflux",
  "category": "Docs",
  "icon": "miniflux",
  "description": "Small and fast RSS reader.",
  "compose": "services:\n  miniflux:\n    image: miniflux/miniflux:latest\n    container_name: miniflux\n    restart: unless-stopped\n    ports:\n      - \"${MINIFLUX_PORT:-8134}:8080\"\n    environment:\n      DATABASE_URL: postgres://miniflux:${DB_PASSWORD}@miniflux-db/miniflux?sslmode=disable\n      RUN_MIGRATIONS: \"1\"\n      CREATE_ADMIN: \"1\"\n      ADMIN_USERNAME: admin\n      ADMIN_PASSWORD: ${ADMIN_PASSWORD}\n    depends_on:\n      miniflux-db:\n        condition: service_healthy\n\n  miniflux-db:\n    image: postgres:17-alpine\n    container_name: miniflux-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: miniflux\n      POSTGRES_USER: miniflux\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U miniflux -d miniflux\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "Sign in as admin with ADMIN_PASSWORD."
 },
 {
  "id": "kimai",
  "name": "Kimai",
  "category": "Home",
  "icon": "kimai",
  "description": "Time tracking with projects, customers and invoices.",
  "compose": "services:\n  kimai:\n    image: kimai/kimai2:apache\n    container_name: kimai\n    restart: unless-stopped\n    ports:\n      - \"${KIMAI_PORT:-8104}:8001\"\n    environment:\n      DATABASE_URL: mysql://kimai:${DB_PASSWORD}@kimai-db/kimai?charset=utf8mb4&serverVersion=11.4.0-MariaDB\n      ADMINMAIL: ${ADMIN_EMAIL:-admin@example.com}\n      ADMINPASS: ${ADMIN_PASSWORD}\n    volumes:\n      - kimai-data:/opt/kimai/var/data\n      - kimai-plugins:/opt/kimai/var/plugins\n    depends_on:\n      kimai-db:\n        condition: service_healthy\n\n  kimai-db:\n    image: mariadb:11\n    container_name: kimai-db\n    restart: unless-stopped\n    environment:\n      MARIADB_RANDOM_ROOT_PASSWORD: \"yes\"\n      MARIADB_DATABASE: kimai\n      MARIADB_USER: kimai\n      MARIADB_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/mysql\n    healthcheck:\n      test: [\"CMD\", \"healthcheck.sh\", \"--connect\", \"--innodb_initialized\"]\n      start_period: 30s\n      interval: 10s\n      timeout: 5s\n      retries: 10\n\nvolumes:\n  kimai-data:\n  kimai-plugins:\n",
  "note": "Sign in as admin with ADMIN_PASSWORD (at least 8 characters)."
 },
 {
  "id": "firefly",
  "name": "Firefly III",
  "category": "Home",
  "icon": "firefly-iii",
  "description": "Personal finance: accounts, budgets, bills and reports.",
  "compose": "services:\n  firefly:\n    image: fireflyiii/core:latest\n    container_name: firefly\n    restart: unless-stopped\n    ports:\n      - \"${FIREFLY_PORT:-8105}:8080\"\n    environment:\n      APP_KEY: ${FIREFLY_KEY}-trinity\n      APP_URL: ${PUBLIC_URL:-http://localhost:8105}\n      TRUSTED_PROXIES: \"**\"\n      TZ: ${TZ:-Etc/UTC}\n      DB_CONNECTION: mysql\n      DB_HOST: firefly-db\n      DB_PORT: 3306\n      DB_DATABASE: firefly\n      DB_USERNAME: firefly\n      DB_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - firefly-upload:/var/www/html/storage/upload\n    depends_on:\n      firefly-db:\n        condition: service_healthy\n\n  firefly-db:\n    image: mariadb:11\n    container_name: firefly-db\n    restart: unless-stopped\n    environment:\n      MARIADB_RANDOM_ROOT_PASSWORD: \"yes\"\n      MARIADB_DATABASE: firefly\n      MARIADB_USER: firefly\n      MARIADB_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/mysql\n    healthcheck:\n      test: [\"CMD\", \"healthcheck.sh\", \"--connect\", \"--innodb_initialized\"]\n      start_period: 30s\n      interval: 10s\n      timeout: 5s\n      retries: 10\n\nvolumes:\n  firefly-upload:\n",
  "note": "FIREFLY_KEY must have exactly 24 characters, as generated. Keep it: without it the data cannot be read."
 },
 {
  "id": "ghostfolio",
  "name": "Ghostfolio",
  "category": "Home",
  "icon": "ghostfolio",
  "description": "Keeps track of stocks, funds and crypto in one place.",
  "compose": "services:\n  ghostfolio:\n    image: ghostfolio/ghostfolio:latest\n    container_name: ghostfolio\n    restart: unless-stopped\n    ports:\n      - \"${GHOSTFOLIO_PORT:-3333}:3333\"\n    init: true\n    environment:\n      ACCESS_TOKEN_SALT: ${SALT_SECRET}\n      JWT_SECRET_KEY: ${JWT_SECRET}\n      DATABASE_URL: postgresql://ghostfolio:${DB_PASSWORD}@ghostfolio-db:5432/ghostfolio?connect_timeout=300&sslmode=prefer\n      REDIS_HOST: ghostfolio-redis\n      REDIS_PORT: 6379\n      REDIS_PASSWORD: ${REDIS_PASSWORD}\n    depends_on:\n      ghostfolio-db:\n        condition: service_healthy\n      ghostfolio-redis:\n        condition: service_started\n\n  ghostfolio-redis:\n    image: redis:8-alpine\n    container_name: ghostfolio-redis\n    restart: unless-stopped\n    command: [\"redis-server\", \"--requirepass\", \"${REDIS_PASSWORD}\"]\n\n  ghostfolio-db:\n    image: postgres:16-alpine\n    container_name: ghostfolio-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: ghostfolio\n      POSTGRES_USER: ghostfolio\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U ghostfolio -d ghostfolio\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n"
 },
 {
  "id": "tandoor",
  "name": "Tandoor Recipes",
  "category": "Home",
  "icon": "tandoor-recipes",
  "description": "Recipes, meal plans and shopping lists for the whole family.",
  "compose": "services:\n  tandoor:\n    image: vabene1111/recipes:latest\n    container_name: tandoor\n    restart: unless-stopped\n    ports:\n      - \"${TANDOOR_PORT:-8106}:80\"\n    environment:\n      SECRET_KEY: ${SECRET_KEY}${SECRET_KEY}\n      DB_ENGINE: django.db.backends.postgresql\n      POSTGRES_HOST: tandoor-db\n      POSTGRES_PORT: 5432\n      POSTGRES_DB: tandoor\n      POSTGRES_USER: tandoor\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - tandoor-static:/opt/recipes/staticfiles\n      - ./media:/opt/recipes/mediafiles\n    depends_on:\n      tandoor-db:\n        condition: service_healthy\n\n  tandoor-db:\n    image: postgres:16-alpine\n    container_name: tandoor-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: tandoor\n      POSTGRES_USER: tandoor\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U tandoor -d tandoor\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n\nvolumes:\n  tandoor-static:\n"
 },
 {
  "id": "kitchenowl",
  "name": "KitchenOwl",
  "category": "Home",
  "icon": "kitchenowl",
  "description": "Shared shopping lists and recipes, with apps for the phone.",
  "compose": "services:\n  kitchenowl:\n    image: tombursch/kitchenowl:latest\n    container_name: kitchenowl\n    restart: unless-stopped\n    ports:\n      - \"${KITCHENOWL_PORT:-8133}:8080\"\n    environment:\n      JWT_SECRET_KEY: ${JWT_SECRET}\n    volumes:\n      - ./data:/data\n"
 },
 {
  "id": "traccar",
  "name": "Traccar",
  "category": "Home",
  "icon": "traccar",
  "description": "GPS tracking for phones, cars and trackers of more than 200 protocols.",
  "compose": "services:\n  traccar:\n    image: traccar/traccar:latest\n    container_name: traccar\n    restart: unless-stopped\n    ports:\n      - \"${TRACCAR_PORT:-8113}:8082\"\n      - \"5055:5055\"\n    volumes:\n      - ./data:/opt/traccar/data\n      - ./logs:/opt/traccar/logs\n",
  "note": "Phones with Traccar Client send to port 5055. Other trackers need their own port, see traccar.org/devices."
 },
 {
  "id": "spoolman",
  "name": "Spoolman",
  "category": "Home",
  "icon": "spoolman",
  "description": "Keeps track of the filament spools for your 3D printer.",
  "compose": "services:\n  spoolman:\n    image: ghcr.io/donkie/spoolman:latest\n    container_name: spoolman\n    restart: unless-stopped\n    ports:\n      - \"${SPOOLMAN_PORT:-8114}:8000\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./data:/home/app/.local/share/spoolman\n"
 },
 {
  "id": "frigate",
  "name": "Frigate",
  "category": "Home",
  "icon": "frigate",
  "description": "Records cameras and recognises people, cars and animals, all on your own machine.",
  "compose": "services:\n  frigate:\n    image: ghcr.io/blakeblackshear/frigate:stable\n    container_name: frigate\n    restart: unless-stopped\n    ports:\n      - \"${FRIGATE_PORT:-8971}:8971\"\n      - \"8554:8554\"\n      - \"8555:8555/tcp\"\n      - \"8555:8555/udp\"\n    shm_size: ${SHM_SIZE:-256mb}\n    volumes:\n      - ./config:/config\n      - ${RECORDINGS_DIR:-./storage}:/media/frigate\n      - /etc/localtime:/etc/localtime:ro\n    tmpfs:\n      - /tmp/cache:size=1g\n",
  "note": "The admin password is in the logs of the first start; the page uses https with its own certificate. Add the cameras in the config editor. For a Coral or a GPU pass the device to the container."
 },
 {
  "id": "scrypted",
  "name": "Scrypted",
  "category": "Home",
  "icon": "scrypted",
  "description": "Brings cameras of many brands to HomeKit, Google Home and Alexa.",
  "compose": "services:\n  scrypted:\n    image: ghcr.io/koush/scrypted:latest\n    container_name: scrypted\n    restart: unless-stopped\n    network_mode: host\n    volumes:\n      - ./volume:/server/volume\n",
  "note": "Opens on https port 10443. Uses host networking to find the cameras."
 },
 {
  "id": "filebrowser",
  "name": "File Browser",
  "category": "Files",
  "icon": "filebrowser",
  "description": "Upload, share and edit the files of a folder in the browser.",
  "compose": "services:\n  filebrowser:\n    image: filebrowser/filebrowser:latest\n    container_name: filebrowser\n    restart: unless-stopped\n    ports:\n      - \"${FILEBROWSER_PORT:-8108}:80\"\n    user: ${PUID:-1000}:${PGID:-1000}\n    volumes:\n      - ${FILES_DIR:-/srv/files}:/srv\n      - filebrowser-database:/database\n      - filebrowser-config:/config\n\nvolumes:\n  filebrowser-database:\n  filebrowser-config:\n",
  "note": "The admin password is in the logs of the first start. The files must belong to PUID and PGID."
 },
 {
  "id": "baikal",
  "name": "Baïkal",
  "category": "Files",
  "icon": "baikal",
  "description": "Calendar and contacts server (CalDAV and CardDAV) for phones and computers.",
  "compose": "services:\n  baikal:\n    image: ckulka/baikal:nginx\n    container_name: baikal\n    restart: unless-stopped\n    ports:\n      - \"${BAIKAL_PORT:-8107}:80\"\n    volumes:\n      - ./config:/var/www/baikal/config\n      - ./data:/var/www/baikal/Specific\n"
 },
 {
  "id": "convertx",
  "name": "ConvertX",
  "category": "Tools",
  "icon": "convertx",
  "description": "Converts more than 1000 file formats: pictures, video, documents, e-books.",
  "compose": "services:\n  convertx:\n    image: ghcr.io/c4illin/convertx:latest\n    container_name: convertx\n    restart: unless-stopped\n    ports:\n      - \"${CONVERTX_PORT:-3027}:3000\"\n    environment:\n      JWT_SECRET: ${JWT_SECRET}\n      HTTP_ALLOWED: ${HTTP_ALLOWED:-true}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./data:/app/data\n",
  "note": "Set HTTP_ALLOWED to false once it runs behind https. The first account you create is the only one until you allow more."
 },
 {
  "id": "cyberchef",
  "name": "CyberChef",
  "category": "Tools",
  "icon": "cyberchef",
  "description": "Encode, decode, compress, hash and analyse data right in the browser.",
  "compose": "services:\n  cyberchef:\n    image: ghcr.io/gchq/cyberchef:latest\n    container_name: cyberchef\n    restart: unless-stopped\n    ports:\n      - \"${CYBERCHEF_PORT:-8109}:8080\"\n"
 },
 {
  "id": "webtop",
  "name": "Webtop",
  "category": "Tools",
  "icon": "webtop",
  "description": "A whole Linux desktop in the browser.",
  "compose": "services:\n  webtop:\n    image: lscr.io/linuxserver/webtop:latest\n    container_name: webtop\n    restart: unless-stopped\n    ports:\n      - \"${WEBTOP_PORT:-3033}:3001\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      CUSTOM_USER: ${WEBTOP_USER:-admin}\n      PASSWORD: ${WEBTOP_PASSWORD}\n    volumes:\n      - ./config:/config\n    shm_size: 1gb\n",
  "note": "Opens over https with its own certificate. Whoever signs in has a terminal in the container."
 },
 {
  "id": "authentik",
  "name": "authentik",
  "category": "Security",
  "icon": "authentik",
  "description": "One sign-in for all your apps: OIDC, SAML, LDAP and a proxy for apps without accounts.",
  "compose": "services:\n  authentik:\n    image: ghcr.io/goauthentik/server:${AUTHENTIK_VERSION:-2026.11}\n    container_name: authentik\n    restart: unless-stopped\n    command: server\n    ports:\n      - \"${AUTHENTIK_PORT:-9000}:9000\"\n      - \"${AUTHENTIK_HTTPS_PORT:-9443}:9443\"\n    environment: &env\n      AUTHENTIK_SECRET_KEY: ${SECRET_KEY}${SECRET_KEY}\n      AUTHENTIK_POSTGRESQL__HOST: authentik-db\n      AUTHENTIK_POSTGRESQL__NAME: authentik\n      AUTHENTIK_POSTGRESQL__USER: authentik\n      AUTHENTIK_POSTGRESQL__PASSWORD: ${DB_PASSWORD}\n    shm_size: 512mb\n    volumes:\n      - ./data:/data\n      - ./templates:/templates\n    depends_on:\n      authentik-db:\n        condition: service_healthy\n\n  authentik-worker:\n    image: ghcr.io/goauthentik/server:${AUTHENTIK_VERSION:-2026.11}\n    container_name: authentik-worker\n    restart: unless-stopped\n    command: worker\n    user: root\n    environment: *env\n    shm_size: 512mb\n    volumes:\n      - ./data:/data\n      - ./certs:/certs\n      - ./templates:/templates\n    depends_on:\n      authentik-db:\n        condition: service_healthy\n\n  authentik-db:\n    image: postgres:16-alpine\n    container_name: authentik-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: authentik\n      POSTGRES_USER: authentik\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U authentik -d authentik\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "Open /if/flow/initial-setup/ (with the slash at the end) to set the password of akadmin. Raise AUTHENTIK_VERSION one release at a time."
 },
 {
  "id": "pocket-id",
  "name": "Pocket ID",
  "category": "Security",
  "icon": "pocket-id",
  "description": "Sign in to your apps with a passkey instead of a password (OIDC).",
  "compose": "services:\n  pocket-id:\n    image: ghcr.io/pocket-id/pocket-id:v3\n    container_name: pocket-id\n    restart: unless-stopped\n    ports:\n      - \"${POCKET_ID_PORT:-1411}:1411\"\n    environment:\n      APP_URL: ${PUBLIC_URL:-https://id.example.com}\n      ENCRYPTION_KEY: ${ENCRYPTION_KEY}\n      TRUST_PROXY: \"true\"\n    volumes:\n      - pocket-id-data:/app/data\n\nvolumes:\n  pocket-id-data:\n",
  "note": "Passkeys need https: put it behind a reverse proxy and set PUBLIC_URL to that address. Then open /setup."
 },
 {
  "id": "lldap",
  "name": "LLDAP",
  "category": "Security",
  "icon": "lldap",
  "description": "Small LDAP server with a simple page for users and groups.",
  "compose": "services:\n  lldap:\n    image: lldap/lldap:stable\n    container_name: lldap\n    restart: unless-stopped\n    ports:\n      - \"${LLDAP_PORT:-17170}:17170\"\n      - \"${LDAP_PORT:-3890}:3890\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      LLDAP_JWT_SECRET: ${JWT_SECRET}\n      LLDAP_KEY_SEED: ${SEED_KEY}\n      LLDAP_LDAP_BASE_DN: ${BASE_DN:-dc=example,dc=com}\n      LLDAP_LDAP_USER_PASS: ${ADMIN_PASSWORD}\n    volumes:\n      - ./data:/data\n",
  "note": "Sign in as admin with ADMIN_PASSWORD."
 },
 {
  "id": "keycloak",
  "name": "Keycloak",
  "category": "Security",
  "icon": "keycloak",
  "description": "Identity server for larger setups: OIDC, SAML, realms and federation.",
  "compose": "services:\n  keycloak:\n    image: quay.io/keycloak/keycloak:latest\n    container_name: keycloak\n    restart: unless-stopped\n    ports:\n      - \"${KEYCLOAK_PORT:-8115}:8080\"\n    command: start\n    environment:\n      KC_HOSTNAME: ${PUBLIC_URL:-https://auth.example.com}\n      KC_HTTP_ENABLED: \"true\"\n      KC_PROXY_HEADERS: xforwarded\n      KC_DB: postgres\n      KC_DB_URL: jdbc:postgresql://keycloak-db:5432/keycloak\n      KC_DB_USERNAME: keycloak\n      KC_DB_PASSWORD: ${DB_PASSWORD}\n      KC_BOOTSTRAP_ADMIN_USERNAME: admin\n      KC_BOOTSTRAP_ADMIN_PASSWORD: ${ADMIN_PASSWORD}\n    depends_on:\n      keycloak-db:\n        condition: service_healthy\n\n  keycloak-db:\n    image: postgres:17-alpine\n    container_name: keycloak-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: keycloak\n      POSTGRES_USER: keycloak\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U keycloak -d keycloak\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "Meant to run behind a reverse proxy with https. PUBLIC_URL is that address."
 },
 {
  "id": "prometheus",
  "name": "Prometheus + node exporter",
  "category": "Monitoring",
  "icon": "prometheus",
  "description": "Collects metrics of this server and of anything else that offers them.",
  "compose": "services:\n  prometheus:\n    image: prom/prometheus:latest\n    container_name: prometheus\n    restart: unless-stopped\n    ports:\n      - \"${PROMETHEUS_PORT:-9092}:9090\"\n    command:\n      - --config.file=/etc/prometheus/prometheus.yml\n      - --storage.tsdb.retention.time=${RETENTION:-30d}\n    configs:\n      - source: prometheus\n        target: /etc/prometheus/prometheus.yml\n    volumes:\n      - prometheus-data:/prometheus\n\n  node-exporter:\n    image: prom/node-exporter:latest\n    container_name: node-exporter\n    restart: unless-stopped\n    pid: host\n    command:\n      - --path.rootfs=/host\n    volumes:\n      - /:/host:ro,rslave\n\nvolumes:\n  prometheus-data:\n\nconfigs:\n  prometheus:\n    content: |\n      global:\n        scrape_interval: 30s\n      scrape_configs:\n        - job_name: prometheus\n          static_configs:\n            - targets: [\"localhost:9090\"]\n        - job_name: server\n          static_configs:\n            - targets: [\"node-exporter:9100\"]\n",
  "note": "Add more targets under configs in the compose file. In Grafana use http://prometheus:9090 when both share a network."
 },
 {
  "id": "influxdb",
  "name": "InfluxDB",
  "category": "Monitoring",
  "icon": "influxdb",
  "description": "Database for measurements over time: sensors, Home Assistant, Proxmox.",
  "compose": "services:\n  influxdb:\n    image: influxdb:2\n    container_name: influxdb\n    restart: unless-stopped\n    ports:\n      - \"${INFLUXDB_PORT:-8116}:8086\"\n    environment:\n      DOCKER_INFLUXDB_INIT_MODE: setup\n      DOCKER_INFLUXDB_INIT_USERNAME: admin\n      DOCKER_INFLUXDB_INIT_PASSWORD: ${ADMIN_PASSWORD}\n      DOCKER_INFLUXDB_INIT_ORG: ${ORG:-home}\n      DOCKER_INFLUXDB_INIT_BUCKET: ${BUCKET:-home}\n      DOCKER_INFLUXDB_INIT_ADMIN_TOKEN: ${ADMIN_TOKEN}\n    volumes:\n      - ./data:/var/lib/influxdb2\n      - ./config:/etc/influxdb2\n",
  "note": "Sign in as admin with ADMIN_PASSWORD. Apps that write into it use ADMIN_TOKEN."
 },
 {
  "id": "healthchecks",
  "name": "Healthchecks",
  "category": "Monitoring",
  "icon": "healthchecks",
  "description": "Tells you when a cron job or a script did not run.",
  "compose": "services:\n  healthchecks:\n    image: lscr.io/linuxserver/healthchecks:latest\n    container_name: healthchecks\n    restart: unless-stopped\n    ports:\n      - \"${HEALTHCHECKS_PORT:-8117}:8000\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      SITE_ROOT: ${PUBLIC_URL:-http://localhost:8117}\n      SITE_NAME: Healthchecks\n      SUPERUSER_EMAIL: ${ADMIN_EMAIL:-admin@example.com}\n      SUPERUSER_PASSWORD: ${ADMIN_PASSWORD}\n      SECRET_KEY: ${SECRET_KEY}\n    volumes:\n      - ./config:/config\n",
  "note": "PUBLIC_URL is the address the scripts will call."
 },
 {
  "id": "myspeed",
  "name": "MySpeed",
  "category": "Monitoring",
  "icon": "myspeed",
  "description": "Measures your internet connection regularly and draws a chart.",
  "compose": "services:\n  myspeed:\n    image: germannewsmaker/myspeed:latest\n    container_name: myspeed\n    restart: unless-stopped\n    ports:\n      - \"${MYSPEED_PORT:-5216}:5216\"\n    volumes:\n      - ./data:/myspeed/data\n"
 },
 {
  "id": "librespeed",
  "name": "LibreSpeed",
  "category": "Network",
  "icon": "librespeed",
  "description": "Speed test between your device and this server, for checking Wi-Fi and cables.",
  "compose": "services:\n  librespeed:\n    image: lscr.io/linuxserver/librespeed:latest\n    container_name: librespeed\n    restart: unless-stopped\n    ports:\n      - \"${LIBRESPEED_PORT:-8118}:80\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/config\n"
 },
 {
  "id": "netalertx",
  "name": "NetAlertX",
  "category": "Network",
  "icon": "netalertx",
  "description": "Shows every device in your network and tells you about new ones.",
  "compose": "services:\n  netalertx:\n    image: ghcr.io/netalertx/netalertx:latest\n    container_name: netalertx\n    restart: unless-stopped\n    network_mode: host\n    cap_drop:\n      - ALL\n    cap_add:\n      - NET_ADMIN\n      - NET_RAW\n      - NET_BIND_SERVICE\n      - CHOWN\n      - SETUID\n      - SETGID\n    environment:\n      PORT: ${NETALERTX_PORT:-20211}\n    volumes:\n      - netalertx-data:/data\n      - /etc/localtime:/etc/localtime:ro\n    tmpfs:\n      - /tmp:mode=1700\n\nvolumes:\n  netalertx-data:\n",
  "note": "Set the network to scan (SCAN_SUBNETS) in its settings."
 },
 {
  "id": "traefik",
  "name": "Traefik",
  "category": "Network",
  "icon": "traefik",
  "description": "Reverse proxy that finds containers by their labels and gets certificates by itself.",
  "compose": "services:\n  traefik:\n    image: traefik:v3\n    container_name: traefik\n    restart: unless-stopped\n    command:\n      - --providers.docker=true\n      - --providers.docker.exposedbydefault=false\n      - --providers.docker.network=proxy\n      - --entrypoints.web.address=:80\n      - --entrypoints.web.http.redirections.entrypoint.to=websecure\n      - --entrypoints.websecure.address=:443\n      - --entrypoints.websecure.http.tls.certresolver=le\n      - --certificatesresolvers.le.acme.email=${ACME_EMAIL:-you@example.com}\n      - --certificatesresolvers.le.acme.storage=/letsencrypt/acme.json\n      - --certificatesresolvers.le.acme.tlschallenge=true\n      - --api.insecure=true\n    ports:\n      - \"80:80\"\n      - \"443:443\"\n      - \"127.0.0.1:${TRAEFIK_DASHBOARD_PORT:-8119}:8080\"\n    volumes:\n      - ./letsencrypt:/letsencrypt\n      - /var/run/docker.sock:/var/run/docker.sock:ro\n    networks:\n      - proxy\n\nnetworks:\n  proxy:\n    name: proxy\n",
  "note": "Put an app on the network \"proxy\" and give it the labels traefik.enable=true and traefik.http.routers.NAME.rule=Host(`app.example.com`). The dashboard listens only on the server itself."
 },
 {
  "id": "caddy",
  "name": "Caddy",
  "category": "Network",
  "icon": "caddy",
  "description": "Web server and reverse proxy with automatic https and a very short configuration.",
  "compose": "services:\n  caddy:\n    image: caddy:2\n    container_name: caddy\n    restart: unless-stopped\n    ports:\n      - \"80:80\"\n      - \"443:443\"\n      - \"443:443/udp\"\n    configs:\n      - source: caddyfile\n        target: /etc/caddy/Caddyfile\n    volumes:\n      - ./data:/data\n      - ./state:/config\n      - ./site:/srv\n\nconfigs:\n  caddyfile:\n    content: |\n      # app.example.com {\n      #   reverse_proxy 192.168.1.10:8096\n      # }\n      :80 {\n        root * /srv\n        file_server\n      }\n",
  "note": "The Caddyfile is at the end of the compose file. Change it there and deploy again."
 },
 {
  "id": "technitium",
  "name": "Technitium DNS",
  "category": "Network",
  "icon": "technitium",
  "description": "Full DNS server with ad blocking, own zones and DNS over https.",
  "compose": "services:\n  technitium:\n    image: technitium/dns-server:latest\n    container_name: technitium\n    restart: unless-stopped\n    ports:\n      - \"${TECHNITIUM_PORT:-5380}:5380\"\n      - \"53:53/tcp\"\n      - \"53:53/udp\"\n    environment:\n      DNS_SERVER_DOMAIN: ${DNS_NAME:-dns-server}\n      DNS_SERVER_ADMIN_PASSWORD: ${ADMIN_PASSWORD}\n    volumes:\n      - ./config:/etc/dns\n",
  "note": "Sign in as admin with ADMIN_PASSWORD. Port 53 must be free: on Ubuntu switch off the stub listener of systemd-resolved."
 },
 {
  "id": "ddns-updater",
  "name": "DDNS Updater",
  "category": "Network",
  "icon": "ddns-updater",
  "description": "Keeps DNS records pointing at your home address when it changes. More than 50 providers.",
  "compose": "services:\n  ddns-updater:\n    image: qmcgaw/ddns-updater:latest\n    container_name: ddns-updater\n    restart: unless-stopped\n    ports:\n      - \"${DDNS_PORT:-8121}:8000\"\n    environment:\n      CONFIG: '{\"settings\":[{\"provider\":\"cloudflare\",\"zone_identifier\":\"${ZONE_ID:-}\",\"domain\":\"${DOMAIN:-home.example.com}\",\"ttl\":600,\"token\":\"${CLOUDFLARE_API:-}\",\"ip_version\":\"ipv4\"}]}'\n      PERIOD: ${PERIOD:-5m}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ddns-data:/updater/data\n\nvolumes:\n  ddns-data:\n",
  "note": "CLOUDFLARE_API is an API token that may edit the DNS of the zone, ZONE_ID is on the overview page of the domain. The settings of other providers are on github.com/qdm12/ddns-updater."
 },
 {
  "id": "omada",
  "name": "Omada Controller",
  "category": "Network",
  "icon": "omada",
  "description": "Manages TP-Link Omada access points, switches and gateways.",
  "compose": "services:\n  omada:\n    image: mbentley/omada-controller:latest\n    container_name: omada\n    restart: unless-stopped\n    network_mode: host\n    stop_grace_period: 60s\n    ulimits:\n      nofile:\n        soft: 4096\n        hard: 8192\n    environment:\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - omada-data:/opt/tplink/EAPController/data\n      - omada-logs:/opt/tplink/EAPController/logs\n\nvolumes:\n  omada-data:\n  omada-logs:\n",
  "note": "Opens on https port 8043. Back up before a new major version and read its notes, some cannot be skipped."
 },
 {
  "id": "unifi",
  "name": "UniFi Network Application",
  "category": "Network",
  "icon": "unifi",
  "description": "Controller for Ubiquiti UniFi access points and switches.",
  "compose": "services:\n  unifi:\n    image: lscr.io/linuxserver/unifi-network-application:latest\n    container_name: unifi\n    restart: unless-stopped\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      TZ: ${TZ:-Etc/UTC}\n      MONGO_USER: unifi\n      MONGO_PASS: ${DB_PASSWORD}\n      MONGO_HOST: unifi-db\n      MONGO_PORT: 27017\n      MONGO_DBNAME: unifi\n      MONGO_AUTHSOURCE: admin\n    ports:\n      - \"${UNIFI_PORT:-8443}:8443\"\n      - \"8080:8080\"\n      - \"3478:3478/udp\"\n      - \"10001:10001/udp\"\n    volumes:\n      - ./config:/config\n    depends_on:\n      - unifi-db\n\n  unifi-db:\n    image: mongo:8.0\n    container_name: unifi-db\n    restart: unless-stopped\n    environment:\n      MONGO_INITDB_ROOT_USERNAME: root\n      MONGO_INITDB_ROOT_PASSWORD: ${ROOT_PASSWORD}\n      MONGO_PASS: ${DB_PASSWORD}\n    configs:\n      - source: init\n        target: /docker-entrypoint-initdb.d/init-mongo.sh\n    volumes:\n      - ./db:/data/db\n\nconfigs:\n  init:\n    content: |\n      mongosh <<EOF\n      use admin\n      db.auth(\"$${MONGO_INITDB_ROOT_USERNAME}\", \"$${MONGO_INITDB_ROOT_PASSWORD}\")\n      db.createUser({ user: \"unifi\", pwd: \"$${MONGO_PASS}\", roles: [\n        \"clusterMonitor\",\n        { db: \"unifi\", role: \"dbOwner\" }, { db: \"unifi_stat\", role: \"dbOwner\" },\n        { db: \"unifi_audit\", role: \"dbOwner\" }, { db: \"unifi_restore\", role: \"dbOwner\" } ] })\n      EOF\n",
  "note": "Opens over https. Set Inform Host to the address of this server, otherwise access points do not find it. MongoDB needs a processor with AVX."
 },
 {
  "id": "postgresql",
  "name": "PostgreSQL",
  "category": "Development",
  "icon": "postgresql",
  "description": "The database most apps ask for.",
  "compose": "services:\n  postgresql:\n    image: postgres:17-alpine\n    container_name: postgresql\n    restart: unless-stopped\n    ports:\n      - \"${POSTGRES_PORT:-5432}:5432\"\n    environment:\n      POSTGRES_USER: ${DB_USER:-postgres}\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n      POSTGRES_DB: ${DB_NAME:-postgres}\n    volumes:\n      - ./data:/var/lib/postgresql/data\n",
  "note": "A new major version cannot read the old files: dump the data before changing 17 to a higher number."
 },
 {
  "id": "mariadb",
  "name": "MariaDB",
  "category": "Development",
  "icon": "mariadb",
  "description": "Database compatible with MySQL.",
  "compose": "services:\n  mariadb:\n    image: mariadb:11\n    container_name: mariadb\n    restart: unless-stopped\n    ports:\n      - \"${MARIADB_PORT:-3306}:3306\"\n    environment:\n      MARIADB_ROOT_PASSWORD: ${ROOT_PASSWORD}\n      MARIADB_DATABASE: ${DB_NAME:-app}\n      MARIADB_USER: ${DB_USER:-app}\n      MARIADB_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./data:/var/lib/mysql\n"
 },
 {
  "id": "mongodb",
  "name": "MongoDB",
  "category": "Development",
  "icon": "mongodb",
  "description": "Document database.",
  "compose": "services:\n  mongodb:\n    image: mongo:8.0\n    container_name: mongodb\n    restart: unless-stopped\n    ports:\n      - \"${MONGODB_PORT:-27017}:27017\"\n    environment:\n      MONGO_INITDB_ROOT_USERNAME: ${DB_USER:-root}\n      MONGO_INITDB_ROOT_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./data:/data/db\n",
  "note": "Needs a processor with AVX."
 },
 {
  "id": "valkey",
  "name": "Valkey",
  "category": "Development",
  "icon": "valkey",
  "description": "Very fast key-value store and cache, compatible with Redis.",
  "compose": "services:\n  valkey:\n    image: valkey/valkey:8-alpine\n    container_name: valkey\n    restart: unless-stopped\n    ports:\n      - \"${VALKEY_PORT:-6379}:6379\"\n    command: [\"valkey-server\", \"--requirepass\", \"${DB_PASSWORD}\", \"--appendonly\", \"yes\"]\n    volumes:\n      - ./data:/data\n"
 },
 {
  "id": "adminer",
  "name": "Adminer",
  "category": "Development",
  "icon": "adminer",
  "description": "Look into PostgreSQL, MySQL, SQLite and other databases in the browser.",
  "compose": "services:\n  adminer:\n    image: adminer:latest\n    container_name: adminer\n    restart: unless-stopped\n    ports:\n      - \"${ADMINER_PORT:-8122}:8080\"\n",
  "note": "The server is the name of the database container when both share a network, otherwise the address of this server."
 },
 {
  "id": "phpmyadmin",
  "name": "phpMyAdmin",
  "category": "Development",
  "icon": "phpmyadmin",
  "description": "Manage MySQL and MariaDB in the browser.",
  "compose": "services:\n  phpmyadmin:\n    image: phpmyadmin:latest\n    container_name: phpmyadmin\n    restart: unless-stopped\n    ports:\n      - \"${PHPMYADMIN_PORT:-8124}:80\"\n    environment:\n      PMA_ARBITRARY: 1\n"
 },
 {
  "id": "cloudbeaver",
  "name": "CloudBeaver",
  "category": "Development",
  "icon": "cloudbeaver",
  "description": "Database client for the browser, by the makers of DBeaver.",
  "compose": "services:\n  cloudbeaver:\n    image: dbeaver/cloudbeaver:latest\n    container_name: cloudbeaver\n    restart: unless-stopped\n    ports:\n      - \"${CLOUDBEAVER_PORT:-8978}:8978\"\n    volumes:\n      - cloudbeaver-workspace:/opt/cloudbeaver/workspace\n\nvolumes:\n  cloudbeaver-workspace:\n"
 },
 {
  "id": "registry",
  "name": "Docker Registry",
  "category": "Development",
  "icon": "docker",
  "description": "Your own registry for container images, with a page to look through it.",
  "compose": "services:\n  registry:\n    image: registry:3\n    container_name: registry\n    restart: unless-stopped\n    ports:\n      - \"${REGISTRY_PORT:-5001}:5000\"\n    environment:\n      REGISTRY_STORAGE_DELETE_ENABLED: \"true\"\n    volumes:\n      - ./data:/var/lib/registry\n\n  registry-ui:\n    image: joxit/docker-registry-ui:latest\n    container_name: registry-ui\n    restart: unless-stopped\n    ports:\n      - \"${REGISTRY_UI_PORT:-8125}:80\"\n    environment:\n      SINGLE_REGISTRY: \"true\"\n      REGISTRY_TITLE: Registry\n      NGINX_PROXY_PASS_URL: http://registry:5000\n      DELETE_IMAGES: \"true\"\n    depends_on:\n      - registry\n",
  "note": "It has no password: keep it inside your network. Docker needs https for a registry on another machine, or an entry in insecure-registries."
 },
 {
  "id": "jenkins",
  "name": "Jenkins",
  "category": "Development",
  "icon": "jenkins",
  "description": "Builds, tests and deploys software automatically.",
  "compose": "services:\n  jenkins:\n    image: jenkins/jenkins:lts\n    container_name: jenkins\n    restart: unless-stopped\n    ports:\n      - \"${JENKINS_PORT:-8126}:8080\"\n      - \"50000:50000\"\n    volumes:\n      - jenkins-home:/var/jenkins_home\n\nvolumes:\n  jenkins-home:\n",
  "note": "The first password is in the logs."
 },
 {
  "id": "mailpit",
  "name": "Mailpit",
  "category": "Development",
  "icon": "mailpit",
  "description": "Catches the emails of apps you are testing and shows them, nothing is delivered.",
  "compose": "services:\n  mailpit:\n    image: axllent/mailpit:latest\n    container_name: mailpit\n    restart: unless-stopped\n    ports:\n      - \"${MAILPIT_PORT:-8025}:8025\"\n      - \"${SMTP_PORT:-1025}:1025\"\n    environment:\n      MP_DATABASE: /data/mailpit.db\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./data:/data\n"
 },
 {
  "id": "anythingllm",
  "name": "AnythingLLM",
  "category": "AI",
  "icon": "anything-llm",
  "description": "Chat with your documents, using local or online language models.",
  "compose": "services:\n  anythingllm:\n    image: mintplexlabs/anythingllm:latest\n    container_name: anythingllm\n    restart: unless-stopped\n    ports:\n      - \"${ANYTHINGLLM_PORT:-3031}:3001\"\n    cap_add:\n      - SYS_ADMIN\n    environment:\n      STORAGE_DIR: /app/server/storage\n    volumes:\n      - anythingllm-storage:/app/server/storage\n\nvolumes:\n  anythingllm-storage:\n"
 },
 {
  "id": "localai",
  "name": "LocalAI",
  "category": "AI",
  "icon": "localai",
  "description": "Runs language, picture and speech models with the API of OpenAI.",
  "compose": "services:\n  localai:\n    image: localai/localai:latest\n    container_name: localai\n    restart: unless-stopped\n    ports:\n      - \"${LOCALAI_PORT:-8127}:8080\"\n    volumes:\n      - ./models:/models\n      - ./backends:/backends\n      - ./configuration:/configuration\n      - ./data:/data\n",
  "note": "This image uses the processor. For a graphics card choose another tag, see localai.io."
 },
 {
  "id": "flowise",
  "name": "Flowise",
  "category": "AI",
  "icon": "flowise",
  "description": "Build AI agents and chat flows by connecting blocks.",
  "compose": "services:\n  flowise:\n    image: flowiseai/flowise:latest\n    container_name: flowise\n    restart: unless-stopped\n    ports:\n      - \"${FLOWISE_PORT:-3032}:3000\"\n    user: root\n    environment:\n      DATABASE_PATH: /data\n      SECRETKEY_PATH: /data\n      LOG_PATH: /data/logs\n      BLOB_STORAGE_PATH: /data/storage\n    volumes:\n      - ./data:/data\n"
 },
 {
  "id": "ghost",
  "name": "Ghost",
  "category": "Web",
  "icon": "ghost",
  "description": "Publish a blog or a newsletter, with members and subscriptions.",
  "compose": "services:\n  ghost:\n    image: ghost:6-alpine\n    container_name: ghost\n    restart: unless-stopped\n    ports:\n      - \"${GHOST_PORT:-2368}:2368\"\n    environment:\n      url: ${PUBLIC_URL:-http://localhost:2368}\n      database__client: mysql\n      database__connection__host: ghost-db\n      database__connection__user: ghost\n      database__connection__password: ${DB_PASSWORD}\n      database__connection__database: ghost\n    volumes:\n      - ./content:/var/lib/ghost/content\n    depends_on:\n      ghost-db:\n        condition: service_healthy\n\n  ghost-db:\n    image: mysql:8.4\n    container_name: ghost-db\n    restart: unless-stopped\n    environment:\n      MYSQL_RANDOM_ROOT_PASSWORD: \"yes\"\n      MYSQL_DATABASE: ghost\n      MYSQL_USER: ghost\n      MYSQL_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/mysql\n    healthcheck:\n      test: [\"CMD-SHELL\", \"mysqladmin ping -h 127.0.0.1 -u ghost -p$$MYSQL_PASSWORD\"]\n      interval: 10s\n      timeout: 5s\n      retries: 20\n",
  "note": "PUBLIC_URL must be the address of the site. The administration is at /ghost."
 },
 {
  "id": "matomo",
  "name": "Matomo",
  "category": "Web",
  "icon": "matomo",
  "description": "Website analytics with everything Google Analytics has, on your own server.",
  "compose": "services:\n  matomo:\n    image: matomo:latest\n    container_name: matomo\n    restart: unless-stopped\n    ports:\n      - \"${MATOMO_PORT:-8128}:80\"\n    environment:\n      MATOMO_DATABASE_HOST: matomo-db\n      MATOMO_DATABASE_DBNAME: matomo\n      MATOMO_DATABASE_USERNAME: matomo\n      MATOMO_DATABASE_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./html:/var/www/html\n    depends_on:\n      matomo-db:\n        condition: service_healthy\n\n  matomo-db:\n    image: mariadb:11\n    container_name: matomo-db\n    restart: unless-stopped\n    environment:\n      MARIADB_RANDOM_ROOT_PASSWORD: \"yes\"\n      MARIADB_DATABASE: matomo\n      MARIADB_USER: matomo\n      MARIADB_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/mysql\n    healthcheck:\n      test: [\"CMD\", \"healthcheck.sh\", \"--connect\", \"--innodb_initialized\"]\n      start_period: 30s\n      interval: 10s\n      timeout: 5s\n      retries: 10\n"
 },
 {
  "id": "shlink",
  "name": "Shlink",
  "category": "Web",
  "icon": "shlink",
  "description": "Your own short links, with statistics.",
  "compose": "services:\n  shlink:\n    image: shlinkio/shlink:stable\n    container_name: shlink\n    restart: unless-stopped\n    ports:\n      - \"${SHLINK_PORT:-8129}:8080\"\n    environment:\n      DEFAULT_DOMAIN: ${SHORT_DOMAIN:-s.example.com}\n      IS_HTTPS_ENABLED: ${HTTPS:-true}\n      INITIAL_API_KEY: ${API_KEY}\n      DB_DRIVER: postgres\n      DB_HOST: shlink-db\n      DB_NAME: shlink\n      DB_USER: shlink\n      DB_PASSWORD: ${DB_PASSWORD}\n    depends_on:\n      shlink-db:\n        condition: service_healthy\n\n  shlink-web:\n    image: shlinkio/shlink-web-client:stable\n    container_name: shlink-web\n    restart: unless-stopped\n    ports:\n      - \"${SHLINK_WEB_PORT:-8130}:8080\"\n\n  shlink-db:\n    image: postgres:17-alpine\n    container_name: shlink-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: shlink\n      POSTGRES_USER: shlink\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U shlink -d shlink\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "Open the page on SHLINK_WEB_PORT and add the server with its address and API_KEY."
 },
 {
  "id": "listmonk",
  "name": "listmonk",
  "category": "Mail",
  "icon": "listmonk",
  "description": "Newsletters and mailing lists, fast and simple.",
  "compose": "services:\n  listmonk:\n    image: listmonk/listmonk:latest\n    container_name: listmonk\n    restart: unless-stopped\n    ports:\n      - \"${LISTMONK_PORT:-9001}:9000\"\n    command: [sh, -c, \"./listmonk --install --idempotent --yes --config '' && ./listmonk --upgrade --yes --config '' && ./listmonk --config ''\"]\n    environment:\n      LISTMONK_app__address: 0.0.0.0:9000\n      LISTMONK_db__host: listmonk-db\n      LISTMONK_db__port: 5432\n      LISTMONK_db__user: listmonk\n      LISTMONK_db__password: ${DB_PASSWORD}\n      LISTMONK_db__database: listmonk\n      LISTMONK_db__ssl_mode: disable\n      LISTMONK_ADMIN_USER: admin\n      LISTMONK_ADMIN_PASSWORD: ${ADMIN_PASSWORD}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./uploads:/listmonk/uploads\n    depends_on:\n      listmonk-db:\n        condition: service_healthy\n\n  listmonk-db:\n    image: postgres:17-alpine\n    container_name: listmonk-db\n    restart: unless-stopped\n    environment:\n      POSTGRES_DB: listmonk\n      POSTGRES_USER: listmonk\n      POSTGRES_PASSWORD: ${DB_PASSWORD}\n    volumes:\n      - ./db:/var/lib/postgresql/data\n    healthcheck:\n      test: [\"CMD-SHELL\", \"pg_isready -U listmonk -d listmonk\"]\n      interval: 5s\n      timeout: 5s\n      retries: 10\n",
  "note": "Sign in as admin with ADMIN_PASSWORD, then set your mail server in Settings, SMTP."
 },
 {
  "id": "roundcube",
  "name": "Roundcube",
  "category": "Mail",
  "icon": "roundcube",
  "description": "Read your mail in the browser, with any IMAP server.",
  "compose": "services:\n  roundcube:\n    image: roundcube/roundcubemail:latest\n    container_name: roundcube\n    restart: unless-stopped\n    ports:\n      - \"${ROUNDCUBE_PORT:-8132}:80\"\n    environment:\n      ROUNDCUBEMAIL_DEFAULT_HOST: ${IMAP_HOST:-ssl://imap.example.com}\n      ROUNDCUBEMAIL_DEFAULT_PORT: ${IMAP_PORT:-993}\n      ROUNDCUBEMAIL_SMTP_SERVER: ${SMTP_HOST:-tls://smtp.example.com}\n      ROUNDCUBEMAIL_SMTP_PORT: ${SMTP_PORT:-587}\n      ROUNDCUBEMAIL_DB_TYPE: sqlite\n    volumes:\n      - ./db:/var/roundcube/db\n"
 },
 {
  "id": "mumble",
  "name": "Mumble",
  "category": "Chat",
  "icon": "mumble",
  "description": "Voice chat with low delay for games and groups.",
  "compose": "services:\n  mumble:\n    image: mumblevoip/mumble-server:latest\n    container_name: mumble\n    restart: unless-stopped\n    ports:\n      - \"${MUMBLE_PORT:-64738}:64738\"\n      - \"${MUMBLE_PORT:-64738}:64738/udp\"\n    environment:\n      MUMBLE_SUPERUSER_PASSWORD: ${ADMIN_PASSWORD}\n      MUMBLE_CONFIG_SERVER_PASSWORD: ${JOIN_CODE:-}\n    volumes:\n      - mumble-data:/data\n\nvolumes:\n  mumble-data:\n",
  "note": "Connect with the Mumble app. SuperUser with ADMIN_PASSWORD manages the channels; JOIN_CODE is the password for everyone else (empty = open)."
 },
 {
  "id": "teamspeak",
  "name": "TeamSpeak 3",
  "category": "Chat",
  "icon": "teamspeak",
  "description": "The well-known voice server.",
  "compose": "services:\n  teamspeak:\n    image: teamspeak:latest\n    container_name: teamspeak\n    restart: unless-stopped\n    ports:\n      - \"${TEAMSPEAK_PORT:-9987}:9987/udp\"\n      - \"10011:10011\"\n      - \"30033:30033\"\n    environment:\n      TS3SERVER_LICENSE: accept\n    volumes:\n      - teamspeak-data:/var/ts3server\n\nvolumes:\n  teamspeak-data:\n",
  "note": "Deploying accepts the TeamSpeak licence. The admin token is in the logs of the first start."
 },
 {
  "id": "apprise",
  "name": "Apprise API",
  "category": "Notifications",
  "icon": "apprise",
  "description": "One address that passes messages on to more than 100 services.",
  "compose": "services:\n  apprise:\n    image: caronc/apprise:latest\n    container_name: apprise\n    restart: unless-stopped\n    ports:\n      - \"${APPRISE_PORT:-8131}:8000\"\n    environment:\n      PUID: ${PUID:-1000}\n      PGID: ${PGID:-1000}\n      APPRISE_STATEFUL_MODE: simple\n    volumes:\n      - ./config:/config\n"
 },
 {
  "id": "kopia",
  "name": "Kopia",
  "category": "Backup",
  "icon": "kopia",
  "description": "Fast, encrypted backups of folders to S3, B2, SFTP or a disk.",
  "compose": "services:\n  kopia:\n    image: kopia/kopia:latest\n    container_name: kopia\n    restart: unless-stopped\n    ports:\n      - \"${KOPIA_PORT:-51515}:51515\"\n    command:\n      - server\n      - start\n      - --insecure\n      - --disable-csrf-token-checks\n      - --address=0.0.0.0:51515\n      - --server-username=admin\n      - --server-password=${ADMIN_PASSWORD}\n    environment:\n      KOPIA_PASSWORD: ${REPOSITORY_PASSWORD}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/app/config\n      - ./cache:/app/cache\n      - ./logs:/app/logs\n      - ${BACKUP_DIR:-/srv}:/data:ro\n",
  "note": "Sign in as admin with ADMIN_PASSWORD. Write down REPOSITORY_PASSWORD, without it the backups cannot be read."
 },
 {
  "id": "minecraft-bedrock",
  "name": "Minecraft Bedrock server",
  "category": "Games",
  "icon": "minecraft",
  "description": "For players on phones, consoles and Windows.",
  "compose": "services:\n  minecraft-bedrock:\n    image: itzg/minecraft-bedrock-server:latest\n    container_name: minecraft-bedrock\n    restart: unless-stopped\n    ports:\n      - \"${BEDROCK_PORT:-19133}:19132/udp\"\n    stdin_open: true\n    tty: true\n    environment:\n      EULA: \"TRUE\"\n      SERVER_NAME: ${SERVER_NAME:-Trinity}\n      GAMEMODE: ${GAMEMODE:-survival}\n      DIFFICULTY: ${DIFFICULTY:-normal}\n    volumes:\n      - ./data:/data\n",
  "note": "Deploying accepts the Minecraft EULA (minecraft.net/eula). Forward the UDP port on your router for players outside."
 },
 {
  "id": "valheim",
  "name": "Valheim server",
  "category": "Games",
  "icon": "valheim",
  "description": "Dedicated server with automatic updates and backups of the world.",
  "compose": "services:\n  valheim:\n    image: ghcr.io/community-valheim-tools/valheim-server:latest\n    container_name: valheim\n    restart: unless-stopped\n    cap_add:\n      - SYS_NICE\n    stop_grace_period: 2m\n    ports:\n      - \"2456-2457:2456-2457/udp\"\n    environment:\n      SERVER_NAME: ${SERVER_NAME:-Trinity}\n      WORLD_NAME: ${WORLD_NAME:-Midgard}\n      SERVER_PASS: ${SERVER_PASSWORD}\n      SERVER_PUBLIC: ${SERVER_PUBLIC:-false}\n      TZ: ${TZ:-Etc/UTC}\n    volumes:\n      - ./config:/config\n      - ./server:/opt/valheim\n",
  "note": "The first start downloads about 1 GB. Forward UDP 2456 and 2457 on your router. The password must have at least 5 characters."
 },
 {
  "id": "factorio",
  "name": "Factorio server",
  "category": "Games",
  "icon": "factorio",
  "description": "Dedicated server for building the factory together.",
  "compose": "services:\n  factorio:\n    image: factoriotools/factorio:stable\n    container_name: factorio\n    restart: unless-stopped\n    ports:\n      - \"${FACTORIO_PORT:-34197}:34197/udp\"\n    volumes:\n      - factorio-data:/factorio\n\nvolumes:\n  factorio-data:\n",
  "note": "Settings are in config/server-settings.json inside the volume."
 }
];

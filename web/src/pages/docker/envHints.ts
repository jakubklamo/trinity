import type { Template } from './catalog.ts';

/** Where an app documents its settings, when it is not found from the image name. */
const DOCS: Record<string, string> = {
  jellyfin: 'https://jellyfin.org/docs/general/installation/container',
  jellyseerr: 'https://docs.jellyseerr.dev',
  audiobookshelf: 'https://www.audiobookshelf.org/docs',
  navidrome: 'https://www.navidrome.org/docs/usage/configuration-options/',
  immich: 'https://immich.app/docs/install/environment-variables',
  vaultwarden: 'https://github.com/dani-garcia/vaultwarden/blob/main/.env.template',
  npm: 'https://nginxproxymanager.com/advanced-config/',
  adguard: 'https://github.com/AdguardTeam/AdGuardHome/wiki/Docker',
  pihole: 'https://docs.pi-hole.net/docker/configuration/',
  nextcloud: 'https://github.com/nextcloud/docker',
  paperless: 'https://docs.paperless-ngx.com/configuration/',
  syncthing: 'https://github.com/syncthing/syncthing/blob/main/README-Docker.md',
  mealie: 'https://docs.mealie.io/documentation/getting-started/installation/backend-config/',
  homeassistant: 'https://www.home-assistant.io/installation/linux#docker-compose',
  actual: 'https://actualbudget.org/docs/config/',
  memos: 'https://www.usememos.com/docs',
  linkding: 'https://linkding.link/options/',
  freshrss: 'https://github.com/FreshRSS/FreshRSS/tree/edge/Docker',
  forgejo: 'https://forgejo.org/docs/latest/admin/config-cheat-sheet/',
  gitea: 'https://docs.gitea.com/administration/config-cheat-sheet',
  n8n: 'https://docs.n8n.io/hosting/configuration/environment-variables/',
  'it-tools': 'https://github.com/CorentinTh/it-tools',
  'stirling-pdf': 'https://docs.stirlingpdf.com',
  changedetection: 'https://github.com/dgtlmoon/changedetection.io/wiki',
  grafana: 'https://grafana.com/docs/grafana/latest/setup-grafana/configure-docker/',
  'open-webui': 'https://docs.openwebui.com/reference/env-configuration',
  ollama: 'https://docs.ollama.com/faq',
  kavita: 'https://wiki.kavitareader.com',
  gotify: 'https://gotify.net/docs/config',
  ntfy: 'https://docs.ntfy.sh/config/',
  vikunja: 'https://vikunja.io/docs/config-options/',
  searxng: 'https://docs.searxng.org/admin/settings/index.html',
  excalidraw: 'https://github.com/excalidraw/excalidraw',
  drawio: 'https://github.com/jgraph/docker-drawio',
  'node-red': 'https://nodered.org/docs/getting-started/docker',
  mosquitto: 'https://mosquitto.org/man/mosquitto-conf-5.html',
  wallos: 'https://github.com/ellite/Wallos',
  komga: 'https://komga.org/docs/installation/configuration',
  photoprism: 'https://docs.photoprism.app/getting-started/config-options/',
  glances: 'https://glances.readthedocs.io/en/latest/docker.html',
  netdata: 'https://learn.netdata.cloud/docs/netdata-agent/installation/docker',
  beszel: 'https://beszel.dev/guide/environment-variables',
  wikijs: 'https://docs.requarks.io/install/docker',
  kanboard: 'https://docs.kanboard.org/v1/admin/docker/',
  homebridge: 'https://github.com/homebridge/docker-homebridge',
  zigbee2mqtt: 'https://www.zigbee2mqtt.io/guide/configuration/',
  cloudflared: 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/',
  tailscale: 'https://tailscale.com/kb/1282/docker',
  'wg-easy': 'https://wg-easy.github.io/wg-easy/latest/',
  rustdesk: 'https://rustdesk.com/docs/en/self-host/',
  minecraft: 'https://docker-minecraft-server.readthedocs.io/en/latest/variables/',
  passbolt: 'https://www.passbolt.com/docs/hosting/configure/environment-reference/',
  crafty: 'https://docs.craftycontrol.com',
  matrix: 'https://github.com/element-hq/synapse/blob/develop/docker/README.md',
  livekit: 'https://docs.livekit.io/home/self-hosting/deployment/',
  umami: 'https://umami.is/docs/environment-variables',
  jdownloader: 'https://github.com/jlesage/docker-jdownloader-2',
  privatebin: 'https://github.com/PrivateBin/docker-nginx-fpm-alpine',
  readeck: 'https://readeck.org/en/docs/',
  lubelogger: 'https://docs.lubelogger.com',
  'rest-server': 'https://github.com/restic/rest-server',
};

/** Settings people usually want, offered as empty fields on the Environment step: [name, what it does, service]. */
const HINTS: Record<string, [string, string, string?][]> = {
  jellyfin: [['JELLYFIN_PublishedServerUrl', 'Address apps should use, e.g. https://jellyfin.example.com']],
  jellyseerr: [['LOG_LEVEL', 'debug or info']],
  navidrome: [['ND_SCANSCHEDULE', 'How often to scan the library, e.g. 1h'], ['ND_BASEURL', 'Path behind a proxy, e.g. /music'], ['ND_LOGLEVEL', 'info or debug']],
  vaultwarden: [['ADMIN_TOKEN', 'Turns on the /admin page; use a long random value'], ['INVITATIONS_ALLOWED', 'false stops users from inviting others'], ['SMTP_HOST', 'Mail server for invitations and 2FA emails'], ['SMTP_FROM', 'Sender address']],
  pihole: [['FTLCONF_dns_upstreams', 'Upstream DNS servers, e.g. 1.1.1.1;9.9.9.9']],
  nextcloud: [['NEXTCLOUD_TRUSTED_DOMAINS', 'Names it answers to, space separated, e.g. cloud.example.com'], ['OVERWRITEPROTOCOL', 'https when it sits behind a proxy'], ['PHP_MEMORY_LIMIT', 'e.g. 1G'], ['PHP_UPLOAD_LIMIT', 'Largest upload, e.g. 10G']],
  paperless: [['PAPERLESS_ADMIN_USER', 'First admin, created on start'], ['PAPERLESS_ADMIN_PASSWORD', 'Password of that admin'], ['PAPERLESS_CONSUMER_POLLING', 'Seconds between folder checks (needed on network shares)'], ['PAPERLESS_FILENAME_FORMAT', 'e.g. {{ created_year }}/{{ correspondent }}/{{ title }}']],
  mealie: [['SMTP_HOST', 'Mail server for invitations and password resets'], ['SMTP_FROM_EMAIL', 'Sender address']],
  linkding: [['LD_CONTEXT_PATH', 'Path behind a proxy, e.g. linkding/']],
  forgejo: [['FORGEJO__server__ROOT_URL', 'Public address, e.g. https://git.example.com/'], ['FORGEJO__service__DISABLE_REGISTRATION', 'true to stop sign-ups']],
  gitea: [['GITEA__server__ROOT_URL', 'Public address, e.g. https://git.example.com/'], ['GITEA__service__DISABLE_REGISTRATION', 'true to stop sign-ups']],
  'code-server': [['SUDO_PASSWORD', 'Lets the built-in terminal use sudo'], ['DEFAULT_WORKSPACE', 'Folder opened at start, e.g. /config/workspace']],
  n8n: [['N8N_HOST', 'Public name, e.g. n8n.example.com'], ['WEBHOOK_URL', 'Public address for webhooks, e.g. https://n8n.example.com/'], ['N8N_PROTOCOL', 'https behind a proxy']],
  'stirling-pdf': [['SECURITY_ENABLELOGIN', 'true to require a sign-in'], ['SYSTEM_DEFAULTLOCALE', 'Interface language, e.g. de-DE']],
  changedetection: [['BASE_URL', 'Public address, used in notification links'], ['PLAYWRIGHT_DRIVER_URL', 'A browser container for pages that need JavaScript']],
  grafana: [['GF_SERVER_ROOT_URL', 'Public address, e.g. https://grafana.example.com'], ['GF_AUTH_ANONYMOUS_ENABLED', 'true to view dashboards without signing in'], ['GF_USERS_ALLOW_SIGN_UP', 'true lets people create accounts']],
  'open-webui': [['WEBUI_AUTH', 'false for a single user without sign-in (only on a fresh install)', 'open-webui'], ['OLLAMA_KEEP_ALIVE', 'How long a model stays loaded, e.g. 30m', 'ollama']],
  ollama: [['OLLAMA_KEEP_ALIVE', 'How long a model stays loaded, e.g. 30m'], ['OLLAMA_NUM_PARALLEL', 'Requests at once per model'], ['OLLAMA_MAX_LOADED_MODELS', 'Models kept in memory at once']],
  gotify: [['GOTIFY_REGISTRATION', 'true lets anyone sign up']],
  ntfy: [['NTFY_BEHIND_PROXY', 'true behind a reverse proxy'], ['NTFY_AUTH_DEFAULT_ACCESS', 'deny-all to require a login'], ['NTFY_ENABLE_LOGIN', 'true shows the login in the web app']],
  vikunja: [['VIKUNJA_SERVICE_ENABLEREGISTRATION', 'false to stop sign-ups'], ['VIKUNJA_MAILER_ENABLED', 'true to send reminders by email']],
  transmission: [['WHITELIST', 'Addresses allowed to the web UI, e.g. 192.168.1.*'], ['PEERPORT', 'Port for incoming peers']],
  metube: [['OUTPUT_TEMPLATE', 'File names, e.g. %(title)s.%(ext)s']],
  photoprism: [['PHOTOPRISM_READONLY', 'true never changes your photo folder'], ['PHOTOPRISM_DISABLE_TENSORFLOW', 'true saves memory on small machines'], ['PHOTOPRISM_WORKERS', 'Indexing threads, e.g. 2']],
  netdata: [['NETDATA_CLAIM_TOKEN', 'Only to connect it to Netdata Cloud']],
  beszel: [['APP_URL', 'Public address, used in alert links']],
  tailscale: [['TS_ACCEPT_DNS', 'false keeps this machine\'s own DNS']],
  minecraft: [['DIFFICULTY', 'peaceful, easy, normal or hard'], ['MOTD', 'Text in the server list'], ['MAX_PLAYERS', 'e.g. 10'], ['OPS', 'Players with admin rights, comma separated'], ['ONLINE_MODE', 'false for players without a Minecraft account (LAN)']],
  wordpress: [['WORDPRESS_TABLE_PREFIX', 'Database table prefix, e.g. wp_'], ['WORDPRESS_DEBUG', '1 shows PHP errors']],
  umami: [['DISABLE_TELEMETRY', '1 turns off anonymous telemetry'], ['TRACKER_SCRIPT_NAME', 'Another name for script.js, so ad blockers miss it']],
  jdownloader: [['DARK_MODE', '1 for a dark web UI'], ['VNC_PASSWORD', 'Password for the web UI']],
  pinchflat: [['BASIC_AUTH_USERNAME', 'Adds a sign-in to the web UI'], ['BASIC_AUTH_PASSWORD', 'Its password']],
  lubelogger: [['LC_ALL', 'Locale for dates and currency, e.g. en_US.UTF-8']],
  'rest-server': [['OPTIONS', 'Extra flags, e.g. --append-only']],
};

/** The app's settings documentation and the variables worth offering before deploy. */
export function envHelp(t: Template) {
  const img = /^\s*image:\s*"?([^"\s#]+)/m.exec(t.compose)?.[1]?.replace(/[:@][^/]*$/, '') ?? '';
  const lsio = /^lscr\.io\/linuxserver\/(.+)$/.exec(img)?.[1];
  let docs = DOCS[t.id];
  if (!docs && lsio) docs = `https://docs.linuxserver.io/images/docker-${lsio}/`;
  if (!docs && /^(ghcr\.io|codeberg\.org)\//.test(img)) docs = `https://${img.replace(/^ghcr\.io/, 'github.com')}`;
  if (!docs && img && !/^[^/]+\.[^/]+\//.test(img)) docs = img.includes('/') ? `https://hub.docker.com/r/${img}` : `https://hub.docker.com/_/${img}`;
  const hints = (HINTS[t.id] ?? []).map(([key, hint, svc]) => ({ key, hint, svc }));
  // every linuxserver.io image takes UMASK
  if (lsio) hints.push({ key: 'UMASK', hint: 'Permissions of new files, e.g. 022', svc: undefined });
  return { docs, hints };
}

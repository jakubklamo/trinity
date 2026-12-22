// Finds services already running in Docker that Trinity has an integration for, with the address (and for the
// *arr apps the API key from their own config file) filled in.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { docker } from '../docker/client.ts';
import { protocolOf } from '../dashboard/routes.ts';

// integration type, image (repository) pattern, web port inside the container
const KNOWN: [string, RegExp, number][] = [
  ['jellyfin', /jellyfin\/jellyfin|linuxserver\/jellyfin|\/jellyfin$/, 8096], ['emby', /emby/, 8096], ['plex', /plex|pms-docker/, 32400],
  ['sonarr', /sonarr/, 8989], ['radarr', /radarr/, 7878], ['lidarr', /lidarr/, 8686], ['readarr', /readarr/, 8787], ['prowlarr', /prowlarr/, 9696], ['bazarr', /bazarr/, 6767],
  ['qbittorrent', /qbittorrent/, 8080], ['transmission', /transmission/, 9091], ['deluge', /deluge/, 8112], ['sabnzbd', /sabnzbd/, 8080], ['nzbget', /nzbget/, 6789],
  ['tautulli', /tautulli/, 8181], ['overseerr', /overseerr/, 5055], ['jellyseerr', /jellyseerr|\/seerr$/, 5055], ['immich', /immich-server/, 2283],
  ['audiobookshelf', /audiobookshelf/, 80], ['navidrome', /navidrome/, 4533], ['frigate', /frigate/, 5000], ['pihole', /pihole/, 80], ['adguard', /adguardhome/, 80],
  ['homeassistant', /home-assistant|homeassistant/, 8123], ['uptimekuma', /uptime-kuma/, 3001], ['glances', /glances/, 61208], ['scrutiny', /scrutiny/, 8080],
  ['nextcloud', /(^|\/)nextcloud$/, 80], ['paperless', /paperless-ngx/, 8000], ['syncthing', /syncthing/, 8384], ['linkding', /linkding/, 9090],
  ['changedetection', /changedetection/, 5000], ['forgejo', /forgejo|gitea\/gitea/, 3000], ['gotify', /gotify\/server/, 80], ['komga', /komga/, 25600],
  ['netdata', /netdata\/netdata/, 19999], ['traefik', /(^|\/)traefik$/, 8080], ['healthchecks', /healthchecks/, 8000], ['technitium', /technitium\/dns-server/, 5380],
  ['octoprint', /octoprint/, 80], ['ollama', /ollama\/ollama/, 11434], ['grafana', /grafana\/grafana/, 3000], ['prometheus', /prom\/prometheus/, 9090],
  ['beszel', /henrygd\/beszel(?!-agent)/, 8090], ['mealie', /mealie/, 9000], ['vikunja', /vikunja/, 3456], ['freshrss', /freshrss/, 80],
  ['jellystat', /jellystat/, 3000], ['tdarr', /tdarr$/, 8265], ['autobrr', /autobrr/, 7474], ['slskd', /slskd/, 5030], ['kavita', /kavita/, 5000], ['romm', /rommapp\/romm/, 8080], ['crafty', /crafty-4/, 8443],
  ['npm', /nginx-proxy-manager/, 81], ['wgeasy', /wg-easy/, 51821], ['netalertx', /netalertx/, 20212], ['speedtest', /speedtest-tracker/, 80], ['myspeed', /myspeed/, 5216], ['zabbix', /zabbix-web/, 8080],
  ['authentik', /goauthentik\/server/, 9000], ['umami', /umami/, 3000], ['jenkins', /jenkins\/jenkins/, 8080], ['photoprism', /photoprism/, 2342], ['miniflux', /miniflux/, 8080], ['karakeep', /karakeep$/, 3000],
  ['linkwarden', /linkwarden/, 3000], ['tandoor', /vabene1111\/recipes/, 80], ['grocy', /grocy/, 80], ['homebox', /homebox/, 7745], ['firefly', /fireflyiii\/core/, 8080], ['wallos', /wallos/, 80],
  ['traccar', /traccar/, 8082], ['spoolman', /spoolman/, 8000], ['kopia', /kopia\/kopia/, 51515],
];

export interface Detected { type: string; container: string; stack?: string; url: string; config: Record<string, string> }

/** API keys the apps write into their own config folder (only readable when it is a host folder Trinity can see). */
async function apiKeyOf(type: string, mounts: { Destination: string; Source: string; Type: string }[]) {
  const cfg = mounts.find((m) => m.Type === 'bind' && m.Destination === '/config');
  if (!cfg) return undefined;
  try {
    if (type === 'bazarr') return /apikey:\s*['"]?([0-9a-f]{32})/.exec(await readFile(join(cfg.Source, 'config', 'config.yaml'), 'utf8'))?.[1];
    if (['sonarr', 'radarr', 'lidarr', 'readarr', 'prowlarr'].includes(type)) return /<ApiKey>([0-9a-f]{32})<\/ApiKey>/i.exec(await readFile(join(cfg.Source, 'config.xml'), 'utf8'))?.[1];
  } catch { /* not readable from here */ }
  return undefined;
}

export async function detectServices(host: string): Promise<Detected[]> {
  const cts = await docker.listContainers().catch(() => []);
  const out: Detected[] = [];
  for (const c of cts) {
    const repo = c.Image.split('@')[0].replace(/:[^/:]+$/, '').toLowerCase();
    const hit = KNOWN.find(([, re]) => re.test(repo));
    if (!hit) continue;
    const [type, , webPort] = hit;
    const ports = (c.Ports ?? []).filter((p) => p.Type === 'tcp' && p.PublicPort);
    const port = ports.find((p) => p.PrivatePort === webPort) ?? ports[0];
    const hostNet = c.HostConfig?.NetworkMode === 'host';
    if (!port && !hostNet) continue;
    const pub = port?.PublicPort ?? webPort, priv = port?.PrivatePort ?? webPort;
    const url = `${await protocolOf(host, pub, priv)}://${host}:${pub}`;
    const config: Record<string, string> = {};
    const key = await apiKeyOf(type, c.Mounts as never);
    if (key) config.apiKey = key;
    out.push({ type, container: (c.Names[0] ?? c.Id).replace(/^\//, ''), stack: c.Labels?.['com.docker.compose.project'], url, config });
  }
  return out;
}

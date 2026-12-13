import type { Template } from './catalog.ts';

/** Top-level blocks of a compose file ("services", "volumes" …) with the lines under each; comments on top stay apart. */
function blocks(compose: string) {
  const out = new Map<string, string[]>();
  const head: string[] = [];
  let cur: string[] | null = null;
  for (const line of compose.replace(/\s+$/, '').split('\n')) {
    const top = /^([A-Za-z_][\w-]*):\s*(#.*)?$/.exec(line);
    if (top) { cur = out.get(top[1]) ?? []; out.set(top[1], cur); continue; }
    (cur ?? head).push(line);
  }
  return { head, out };
}

/** Names defined directly under a block ("  jellyfin:"). */
const keysOf = (lines: string[]) => lines.map((l) => /^ {2}([\w.-]+):/.exec(l)?.[1]).filter((k): k is string => !!k);

/**
 * Several catalog apps as one stack: their services, volumes and networks side by side in one compose file.
 * Throws when two apps define the same service, volume or network name (renaming would break how they find
 * their own database), or the same container_name.
 */
export function combine(list: Template[]): Template {
  const merged = new Map<string, string[]>();
  const owner = new Map<string, string>();
  const containers = new Map<string, string>();
  const head: string[] = [];
  for (const t of list) {
    const b = blocks(t.compose);
    head.push(...b.head.filter((l) => l.trim()));
    for (const [key, lines] of b.out) {
      for (const k of keysOf(lines)) {
        const who = owner.get(`${key}/${k}`);
        if (who) throw new Error(`${who} and ${t.name} both have a ${key === 'services' ? 'service' : key.replace(/s$/, '')} called "${k}". Deploy them as separate stacks.`);
        owner.set(`${key}/${k}`, t.name);
      }
      // each app keeps its own files: ./config becomes ./jellyfin/config, so apps never share a folder
      for (let i = 0; i < lines.length; i++) lines[i] = lines[i].replace(/^(\s*(?:-\s*"?|source:\s*"?))\.\/(?!\.)/, `$1./${t.id}/`).replace(/^(\s*-\s*"?)\.(?=:)/, `$1./${t.id}`);
      for (const l of lines) {
        const c = /^\s+container_name:\s*"?([^"\s#]+)/.exec(l)?.[1];
        if (c && containers.has(c)) throw new Error(`${containers.get(c)} and ${t.name} both name their container "${c}". Deploy them as separate stacks.`);
        if (c) containers.set(c, t.name);
      }
      const into = merged.get(key) ?? [];
      if (into.length && lines.length) into.push('');
      into.push(...lines.filter((l, i) => l.trim() || (i > 0 && i < lines.length - 1)));
      merged.set(key, into);
    }
  }
  const order = ['services', ...[...merged.keys()].filter((k) => k !== 'services')];
  const compose = [...head, ...order.flatMap((k, i) => [...(i ? [''] : []), `${k}:`, ...merged.get(k)!])].join('\n') + '\n';
  const cats = new Set(list.map((t) => t.category));
  return {
    id: cats.size === 1 ? [...cats][0].toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'stack',
    name: list.map((t) => t.name).join(' + '),
    category: cats.size === 1 ? [...cats][0] : 'Mixed',
    icon: list[0].icon,
    description: `${list.length} apps in one stack`,
    compose,
    note: list.filter((t) => t.note).map((t) => `${t.name}: ${t.note}`).join('\n') || undefined,
  };
}

/**
 * Adds mem_limit / cpus to every service of a compose file that has no limits of its own.
 * Works on the text, so comments and layout stay as they are.
 */
export function withLimits(compose: string, memory: string, cpus: string) {
  if (!memory && !cpus) return compose;
  const lines = compose.split('\n');
  const out: string[] = [];
  let inServices = false;
  let level = '';   // indent of the service names under "services:"
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    out.push(l);
    if (/^[A-Za-z_]/.test(l)) { inServices = /^services:\s*(#.*)?$/.test(l); level = ''; continue; }
    const svc = inServices && /^( +)[\w.-]+:\s*(#.*)?$/.exec(l);
    if (!svc) continue;
    if (!level) level = svc[1];
    if (svc[1] !== level) continue;
    // the service's own properties: indent of its first property line
    const next = lines.slice(i + 1).find((x) => x.trim() && !x.trim().startsWith('#'));
    const ind = next && /^( *)/.exec(next)![1];
    if (!ind || ind.length <= svc[1].length) continue;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length && (!lines[j].trim() || lines[j].startsWith(ind) || lines[j].trim().startsWith('#')); j++) body.push(lines[j]);
    if (body.some((x) => new RegExp(`^${ind}(mem_limit|cpus|deploy):`).test(x))) continue;
    if (memory) out.push(`${ind}mem_limit: ${memory}`);
    if (cpus) out.push(`${ind}cpus: ${cpus}`);
  }
  return out.join('\n');
}

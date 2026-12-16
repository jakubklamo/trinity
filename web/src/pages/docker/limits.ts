import { bytes } from '../../format.ts';
const toBytes = (s: string) => { const m = /^([\d.]+)\s*([kmg])/i.exec(s.trim()); return m ? Number(m[1]) * 1024 ** ' kmg'.indexOf(m[2].toLowerCase()) : 0; };
/** What is wrong with a memory / CPU limit on a server with these cores and memory; null when both are fine. */
export function limitError(mem: string, cpus: string, host?: { cpus: number | null; memory: number | null }) {
  const out: { mem?: string; cpu?: string } = {};
  if (mem.trim() && !/^\d+(\.\d+)?\s*[kmg]i?b?$/i.test(mem.trim())) out.mem = 'Like 512m or 2g';
  else if (mem.trim() && toBytes(mem) < 6 * 1024 ** 2) out.mem = 'At least 6m';
  else if (mem.trim() && host?.memory && toBytes(mem) > host.memory) out.mem = `This server has only ${bytes(host.memory)}`;
  const n = Number(cpus);
  if (cpus && !(n >= 0.05)) out.cpu = 'At least 0.05';
  else if (cpus && host?.cpus && n > host.cpus) out.cpu = `This server has ${host.cpus} cores, so at most ${host.cpus}`;
  return out.mem || out.cpu ? out : null;
}

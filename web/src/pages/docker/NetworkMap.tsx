import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Maximize2, Share2, Search, ZoomIn, ZoomOut } from 'lucide-react';
import { useApi, useLive } from '../../hooks.ts';
import { Switch, Empty, Dot } from '../../ui/Bits.tsx';

interface Net { id: string; name: string; driver: string; subnet?: string; internal: boolean; builtin: boolean; project?: string }
interface Ct { id: string; name: string; state: string; image: string; project?: string; service?: string; self: boolean; networks: { id: string; name: string; ip: string }[]; ports: { public: number; private: number; type: string }[] }
interface MapData { networks: Net[]; containers: Ct[] }

// Every network is a box; each container sits in exactly one box (its "home" network) on a grid, so nothing
// can overlap. Containers on more networks get a line to the other boxes.
const CELL_W = 200, CELL_H = 46, PAD = 16, HEAD = 48, GAP = 36;

interface Box { net: Net | null; key: string; members: Ct[]; cols: number; x: number; y: number; w: number; h: number }

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
/** "mailcowdockerized-dovecot-mailcow-1" in stack "mailcowdockerized" reads as "dovecot-mailcow". */
const label = (c: Ct) => (c.project && c.name.startsWith(`${c.project}-`) ? c.name.slice(c.project.length + 1).replace(/-\d+$/, '') : c.name);

function homeOf(c: Ct, nets: Map<string, Net>, sizes: Map<string, number>) {
  const own = c.networks.find((n) => nets.get(n.id)?.project && nets.get(n.id)?.project === c.project);
  if (own) return own.id;
  const named = c.networks.filter((n) => nets.has(n.id) && n.name !== 'bridge');
  const pool = named.length ? named : c.networks.filter((n) => nets.has(n.id));
  return pool.sort((a, b) => (sizes.get(b.id) ?? 0) - (sizes.get(a.id) ?? 0))[0]?.id ?? 'none';
}

function build(data: MapData, stopped: boolean, bridge: boolean, q: string, WIDTH: number) {
  const query = q.trim().toLowerCase();
  const cts = data.containers.filter((c) => (stopped || c.state === 'running') && (!query || c.name.toLowerCase().includes(query) || c.project?.toLowerCase().includes(query)));
  const nets = new Map(data.networks.filter((n) => bridge || n.name !== 'bridge').map((n) => [n.id, n]));
  const sizes = new Map<string, number>();
  for (const c of cts) for (const n of c.networks) sizes.set(n.id, (sizes.get(n.id) ?? 0) + 1);
  const boxes = new Map<string, Box>();
  const box = (key: string, net: Net | null) => {
    if (!boxes.has(key)) boxes.set(key, { net, key, members: [], cols: 1, x: 0, y: 0, w: 0, h: 0 });
    return boxes.get(key)!;
  };
  for (const c of cts) {
    const home = homeOf(c, nets, sizes);
    box(home, nets.get(home) ?? null).members.push(c);
    for (const n of c.networks) if (nets.has(n.id)) box(n.id, nets.get(n.id)!);
  }
  // size every box, biggest first, then pack them in rows
  const list = [...boxes.values()].sort((a, b) => b.members.length - a.members.length || (a.net?.name ?? '').localeCompare(b.net?.name ?? ''));
  for (const b of list) {
    b.members.sort((a, z) => (a.project ?? '').localeCompare(z.project ?? '') || a.name.localeCompare(z.name));
    b.cols = Math.max(1, Math.min(Math.floor((WIDTH - PAD * 2) / CELL_W), 4, Math.round(Math.sqrt(b.members.length * 1.6))));
    const rows = Math.max(1, Math.ceil(b.members.length / b.cols));
    b.w = Math.max(240, b.cols * CELL_W + PAD * 2);
    b.h = HEAD + (b.members.length ? rows * CELL_H : 20) + PAD;
  }
  // skyline packing: each box drops into the highest free spot, so small networks fill the gaps next to big ones
  const STEP = 8, cells = Math.max(1, Math.floor(WIDTH / STEP));
  const sky = new Array<number>(cells).fill(0);
  for (const b of list) {
    const span = Math.ceil((b.w + GAP) / STEP);
    let best = 0, bestY = Infinity;
    for (let i = 0; i === 0 || i * STEP + b.w <= WIDTH; i += 2) {
      let top = 0;
      for (let j = i; j < Math.min(cells, i + span); j++) top = Math.max(top, sky[j]);
      if (top < bestY) { bestY = top; best = i; }
    }
    b.x = best * STEP; b.y = bestY;
    for (let j = best; j < Math.min(cells, best + span); j++) sky[j] = bestY + b.h + GAP;
  }
  const height = Math.max(...list.map((b) => b.y + b.h), 0);
  const width = Math.max(...list.map((b) => b.x + b.w), 400);
  const spot = new Map<string, { x: number; y: number; box: string }>();
  for (const b of list) b.members.forEach((c, i) => spot.set(c.id, { x: b.x + PAD + (i % b.cols) * CELL_W + 10, y: b.y + HEAD + Math.floor(i / b.cols) * CELL_H + 12, box: b.key }));
  // extra memberships become lines from the container to the other network's box
  const links: { ct: string; box: string; ip: string }[] = [];
  for (const c of cts) for (const n of c.networks) if (boxes.has(n.id) && spot.get(c.id)?.box !== n.id) links.push({ ct: c.id, box: n.id, ip: n.ip });
  return { boxes: list, spot, links, width, height, count: cts.length };
}

export default function NetworkMap() {
  const { data, reload } = useApi<MapData>('/api/resources/map');
  useLive(() => reload(), (e) => ['container', 'network', 'resources'].includes(e.type), 1500);
  const nav = useNavigate();
  const [stopped, setStopped] = useState(false);
  const [bridge, setBridge] = useState(true);
  const [q, setQ] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [offset, setOffset] = useState<Record<string, { dx: number; dy: number }>>({});
  const svg = useRef<SVGSVGElement>(null);
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  // lay out for the real width so the map is drawn 1:1 instead of being shrunk
  const [cw, setCw] = useState(1100);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const fn = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', fn, { passive: false });
    return () => el.removeEventListener('wheel', fn);
  });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setCw(Math.round(e.contentRect.width)));
    if (card.current) ro.observe(card.current);
    return () => ro.disconnect();
  }, [data]);
  const drag = useRef<{ box?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  const g = useMemo(() => (data ? build(data, stopped, bridge, q, Math.max(520, cw - 48)) : null), [data, stopped, bridge, q, cw]);
  if (!data || !g) return <div className="sk block" style={{ height: 560 }} />;
  const M = 24, W = Math.max(g.width + M * 2, cw), H = g.height + M * 2;
  const off = (key: string) => offset[key] ?? { dx: 0, dy: 0 };
  const at = (id: string) => { const s = g.spot.get(id)!; const o = off(s.box); return { x: s.x + o.dx, y: s.y + o.dy }; };
  const boxOf = (key: string) => { const b = g.boxes.find((x) => x.key === key)!; const o = off(key); return { ...b, x: b.x + o.dx, y: b.y + o.dy }; };

  const toWorld = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const down = (e: React.PointerEvent, box?: string) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const p = toWorld(e);
    drag.current = box ? { box, sx: p.x, sy: p.y, ox: off(box).dx, oy: off(box).dy, moved: false } : { sx: p.x, sy: p.y, ox: view.x, oy: view.y, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toWorld(e);
    const dx = p.x - d.sx, dy = p.y - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.box) setOffset((o) => ({ ...o, [d.box!]: { dx: d.ox + dx / view.k, dy: d.oy + dy / view.k } }));
    else setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
  };
  const up = () => { drag.current = null; };
  const zoom = (f: number, p = { x: W / 2, y: H / 2 }) => setView((v) => {
    const k = Math.min(3, Math.max(0.35, v.k * f));
    return { k, x: p.x - ((p.x - v.x) * k) / v.k, y: p.y - ((p.y - v.y) * k) / v.k };
  });
  // the wheel scrolls the page; Ctrl/Cmd + wheel zooms the map
  wheelRef.current = (e: WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const r = svg.current!.getBoundingClientRect();
    zoom(e.deltaY < 0 ? 1.12 : 0.89, { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H });
  };

  // what to highlight on hover: a container lights up its own lines and boxes, a box lights up everything on it
  const related = new Set<string>();
  if (hover) {
    related.add(hover);
    for (const l of g.links) if (l.ct === hover || l.box === hover) { related.add(l.ct); related.add(l.box); }
    const s = g.spot.get(hover); if (s) related.add(s.box);
    const b = g.boxes.find((x) => x.key === hover); if (b) b.members.forEach((c) => related.add(c.id));
  }
  const dim = (id: string) => (hover && !related.has(id) ? ' faded' : '');

  return (
    <div className="card netmap" ref={card}>
      <div className="card-head wrap">
        <Share2 width={16} /><h3 className="grow">{g.count} containers on {g.boxes.filter((b) => b.net).length} networks</h3>
        <div className="search"><Search /><input className="input" style={{ width: 200, height: 30 }} placeholder="Find container or stack" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Switch on={stopped} onChange={setStopped} label={<span className="dim" style={{ fontSize: 12.5 }}>Stopped</span>} />
        <Switch on={bridge} onChange={setBridge} label={<span className="dim" style={{ fontSize: 12.5 }}>Default bridge</span>} />
        <div className="seg"><button className="btn ghost sm icon" title="Zoom out" onClick={() => zoom(0.85)}><ZoomOut /></button><button className="btn ghost sm icon" title="Zoom in (or Ctrl + scroll)" onClick={() => zoom(1.18)}><ZoomIn /></button></div>
        <button className="btn ghost sm icon" title="Reset view and layout" onClick={() => { setView({ x: 0, y: 0, k: 1 }); setOffset({}); }}><Maximize2 /></button>
      </div>
      {!g.boxes.length ? <Empty icon={<Share2 />}>No containers match.</Empty> : <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="netmap-svg" onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up}>
        <g transform={`translate(${view.x + M} ${view.y + M}) scale(${view.k})`}>
          {g.boxes.map((b0) => {
            const b = boxOf(b0.key);
            return (
              <g key={b.key} className={`nm-box${dim(b.key)}`} onPointerEnter={() => setHover(b.key)} onPointerLeave={() => setHover(null)}>
                <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={12} />
                <g className="nm-head" onPointerDown={(e) => down(e, b.key)}>
                  <rect x={b.x} y={b.y} width={b.w} height={HEAD - 8} rx={12} fill="transparent" />
                  <text x={b.x + PAD} y={b.y + 22} className="nm-net-name">{clip(b.net?.name ?? 'no network', Math.floor(b.w / 8.5))}</text>
                  <text x={b.x + PAD} y={b.y + 36} className="nm-sub">{[b.net?.driver, b.net?.subnet, b.net?.internal ? 'internal' : null, `${b.members.length} home`].filter(Boolean).join(' · ')}</text>
                </g>
              </g>
            );
          })}
          {g.links.map((l, i) => {
            const a = at(l.ct), b = boxOf(l.box);
            const tx = Math.min(Math.max(a.x, b.x + 20), b.x + b.w - 20), ty = a.y < b.y ? b.y : a.y > b.y + b.h ? b.y + b.h : b.y + HEAD / 2;
            const mx = (a.x + tx) / 2;
            const on = hover && (hover === l.ct || hover === l.box);
            return <path key={i} d={`M${a.x},${a.y} C${mx},${a.y} ${mx},${ty} ${tx},${ty}`} className={`nm-link${on ? ' on' : hover ? ' dim' : ''}`}><title>{l.ip}</title></path>;
          })}
          {g.boxes.flatMap((b0) => b0.members.map((c) => {
            const p = at(c.id);
            const ip = c.networks.find((n) => n.id === g.spot.get(c.id)!.box)?.ip;
            return (
              <g key={c.id} className={`nm-ct${dim(c.id)}${c.self ? ' self' : ''}`} transform={`translate(${p.x} ${p.y})`}
                onPointerEnter={() => setHover(c.id)} onPointerLeave={() => setHover(null)} onPointerDown={(e) => e.stopPropagation()}
                onClick={() => nav(`/docker/containers/${c.id}`)}>
                <title>{`${c.name}\n${c.image}\n${c.networks.map((n) => `${n.name}: ${n.ip || '-'}`).join('\n')}`}</title>
                <rect x={-8} y={-11} width={CELL_W - 12} height={CELL_H - 8} rx={7} className="nm-cell" />
                <circle cx={4} cy={0} r={c.self ? 5.5 : 4.5} className={`nm-dot ${c.state}`} />
                <text x={16} y={4} className="nm-name">{clip(label(c), 26)}</text>
                <text x={16} y={18} className="nm-sub">{clip([ip, ...c.ports.map((x) => `:${x.public}`)].filter(Boolean).join('  '), 30)}</text>
              </g>
            );
          }))}
        </g>
      </svg>}
      <div className="row dim wrap" style={{ fontSize: 11.5, gap: 16, padding: '8px 16px' }}>
        <span className="row" style={{ gap: 6 }}><Dot state="running" />running</span><span className="row" style={{ gap: 6 }}><Dot state="exited" />stopped</span>
        <span>Each container sits in its main network; lines lead to its other networks. Drag a network by its title, drag the background to pan, Ctrl + scroll to zoom, click a container to open it.</span>
      </div>
    </div>
  );
}

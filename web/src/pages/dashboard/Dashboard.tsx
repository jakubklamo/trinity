import { useEffect, useMemo, useState, type DragEvent, type MouseEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Pencil, Plus, Save, X, Trash2, Download, ArrowUp, ArrowDown, Settings2, LayoutGrid, Check, MonitorPlay, FileUp, Boxes } from 'lucide-react';
import { api, revalidate, setCached } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useDialog, useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Menu, Switch, Spinner, Empty } from '../../ui/Bits.tsx';
import type { Board, BoardData, Section, Tile } from '../../types.ts';
import { TileBody, AppIcon } from './Tiles.tsx';
import TileEditor from './TileEditor.tsx';
import ImportTools, { TOOLS } from '../settings/ImportTools.tsx';
import { dockerPathFor } from './openInDocker.ts';

const uid = () => Math.random().toString(36).slice(2, 10);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export default function Dashboard() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: boards, reload } = useApi<Board[]>('/api/boards');
  const { can } = useAuth();
  const dialog = useDialog();
  const toast = useToast();
  const board = boards?.find((b) => String(b.id) === id) ?? boards?.[0];
  const [editing, setEditing] = useState(false);
  const [fromDocker, setFromDocker] = useState(false);
  const [tool, setTool] = useState<string | null>(null);
  useEffect(() => setEditing(false), [board?.id]);

  const addBoard = async () => {
    const name = await dialog.prompt('New board', { label: 'Name', placeholder: 'e.g. Media' }, { confirm: 'Create' });
    if (!name) return;
    try { const b = await api.post<Board>('/api/boards', { name }); await reload(); nav(`/board/${b.id}`); } catch (e) { toast.error(e); }
  };

  return (
    <div className="page">
      <div className="page-head" style={{ alignItems: 'center' }}>
        <div className="board-tabs grow">
          {!boards ? <><div className="sk" style={{ width: 80, height: 30, borderRadius: 20 }} /><div className="sk" style={{ width: 80, height: 30, borderRadius: 20 }} /></>
            : boards.map((b) => <button key={b.id} className={`board-tab${b.id === board?.id ? ' active' : ''}`} onClick={() => nav(`/board/${b.id}`)}>{b.name}</button>)}
          {can('operator') && boards && <button className="btn ghost sm icon" title="New board" onClick={addBoard}><Plus /></button>}
        </div>
        {board && !editing && <Link className="btn ghost icon" title="Full screen for a tablet or a TV" to="/wall"><MonitorPlay /></Link>}
        {can('operator') && board && !editing && <>
          <Menu trigger={(t) => <button className="btn" title="Import from" onClick={t}><Download /><span className="hide-sm">Import from</span></button>}>
            <button onClick={() => { setEditing(true); setFromDocker(true); }}><Boxes />Docker</button>
            {can('admin') && TOOLS.filter((x) => x.gives === 'boards').map((x) => <button key={x.name} onClick={() => setTool(x.name)}><FileUp />{x.name}</button>)}
          </Menu>
          <button className="btn" onClick={() => setEditing(true)}><Pencil />Edit</button>
        </>}
      </div>
      {tool && <ImportTools only={tool} onClose={() => setTool(null)} onDone={async (made) => { await reload(); if (made) nav(`/board/${made}`); }} />}
      {!board ? <BoardSkeleton /> : <BoardView key={board.id} board={board} onChanged={reload} editing={editing} setEditing={setEditing} importOpen={fromDocker} setImportOpen={setFromDocker} />}
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div>
      {[0, 1].map((s) => (
        <div key={s} className="section">
          <div className="sk line" style={{ width: 120, marginBottom: 14 }} />
          <div className="tiles">{Array.from({ length: s ? 6 : 4 }, (_, i) => <div key={i} className={`sk${i === 1 && !s ? ' tile w2' : ''}`} style={{ borderRadius: 10 }} />)}</div>
        </div>
      ))}
    </div>
  );
}

export function BoardView({ board, onChanged, editing, setEditing, importOpen, setImportOpen }: { board: Board; onChanged: () => void; editing: boolean; setEditing: (v: boolean) => void; importOpen?: boolean; setImportOpen?: (v: boolean) => void }) {
  const { can, docker } = useAuth();
  const dialog = useDialog();
  const toast = useToast();
  const nav = useNavigate();
  const [draft, setDraft] = useState<{ name: string; data: BoardData }>(() => ({ name: board.name, data: clone(board.data) }));
  const [tileEdit, setTileEdit] = useState<{ sectionId: string; tile: Tile } | null>(null);
  const [drag, setDrag] = useState<{ s: string; t: string } | null>(null);
  const [over, setOver] = useState<{ s: string; t?: string } | null>(null);
  const { data: status } = useApi<Record<string, { ok: boolean; ms?: number; status?: number; error?: string }>>(`/api/boards/${board.id}/status`, { interval: 30000 });

  useEffect(() => { if (!editing) setDraft({ name: board.name, data: clone(board.data) }); }, [board, editing]);
  const data = editing ? draft.data : board.data;
  const mono = data.settings?.monochromeIcons !== false;
  const mutate = (f: (d: BoardData) => void) => setDraft((x) => { const d = clone(x.data); f(d); return { ...x, data: d }; });

  const save = async () => {
    try {
      const b = await api.put<Board>(`/api/boards/${board.id}`, { name: draft.name, icon: board.icon, data: draft.data });
      setCached('/api/boards', undefined);
      onChanged();
      setEditing(false);
      toast.ok('Board saved');
      revalidate(`/api/boards/${b.id}/status`).catch(() => {});
    } catch (e) { toast.error(e); }
  };
  const removeBoard = async () => {
    if (!(await dialog.confirm(`Delete board “${board.name}”?`, 'All tiles on it are removed.', { confirm: 'Delete', danger: true }))) return;
    try { await api.del(`/api/boards/${board.id}`); onChanged(); nav('/'); } catch (e) { toast.error(e); }
  };

  const moveTile = (from: { s: string; t: string }, to: { s: string; t?: string }) => mutate((d) => {
    const src = d.sections.find((x) => x.id === from.s)!;
    const i = src.tiles.findIndex((x) => x.id === from.t);
    const [tile] = src.tiles.splice(i, 1);
    const dst = d.sections.find((x) => x.id === to.s)!;
    const j = to.t ? dst.tiles.findIndex((x) => x.id === to.t) : -1;
    dst.tiles.splice(j < 0 ? dst.tiles.length : j, 0, tile);
  });

  const onDrop = (e: DragEvent, target: { s: string; t?: string }) => {
    e.preventDefault(); e.stopPropagation();
    if (drag && !(target.t === drag.t)) moveTile(drag, target);
    setDrag(null); setOver(null);
  };

  const sectionOps = (s: Section, i: number) => (
    <span className="row" style={{ gap: 2 }}>
      <button className="btn ghost sm icon" title="Move up" disabled={i === 0} onClick={() => mutate((d) => { const [x] = d.sections.splice(i, 1); d.sections.splice(i - 1, 0, x); })}><ArrowUp /></button>
      <button className="btn ghost sm icon" title="Move down" disabled={i === data.sections.length - 1} onClick={() => mutate((d) => { const [x] = d.sections.splice(i, 1); d.sections.splice(i + 1, 0, x); })}><ArrowDown /></button>
      <button className="btn ghost sm" onClick={() => setTileEdit({ sectionId: s.id, tile: { id: uid() } as Tile })}><Plus />Tile</button>
      <button className="btn ghost sm icon" title="Delete section" onClick={async () => {
        if (s.tiles.length && !(await dialog.confirm(`Delete section “${s.title}”?`, `${s.tiles.length} tiles are removed with it.`, { confirm: 'Delete', danger: true }))) return;
        mutate((d) => { d.sections.splice(i, 1); });
      }}><Trash2 /></button>
    </span>
  );

  return (
    <div className={mono ? 'mono-icons' : ''}>
      {editing && (
        <div className="edit-bar wrap">
          <Settings2 width={16} className="dim" />
          <input className="input" style={{ width: 200, height: 32 }} value={draft.name} onChange={(e) => setDraft((x) => ({ ...x, name: e.target.value }))} aria-label="Board name" />
          <Switch on={mono} onChange={(v) => mutate((d) => { d.settings = { ...d.settings, monochromeIcons: v }; })} label={<span className="hide-sm">Monochrome icons</span>} />
          <span className="grow" />
          <button className="btn sm" onClick={() => setImportOpen?.(true)}><Download />Import from Docker</button>
          <button className="btn sm" onClick={() => mutate((d) => { d.sections.push({ id: uid(), title: 'New section', tiles: [] }); })}><Plus />Section</button>
          <button className="btn sm ghost icon" title="Delete board" onClick={removeBoard}><Trash2 /></button>
          <button className="btn sm ghost" onClick={() => setEditing(false)}><X />Cancel</button>
          <AsyncButton className="btn sm primary" onClick={save}><Save />Save</AsyncButton>
        </div>
      )}

      {data.sections.length === 0 && <div className="card"><Empty icon={<LayoutGrid />}>This board is empty.{can('operator') && ' Press Edit to add sections and tiles.'}</Empty></div>}

      {data.sections.map((s, si) => (
        <section key={s.id} className="section">
          <div className="section-head">
            {editing
              ? <input value={s.title} onChange={(e) => mutate((d) => { d.sections[si].title = e.target.value; })} aria-label="Section title" />
              : <span className="label">{s.title}</span>}
            <span className="line" />
            {editing && sectionOps(s, si)}
          </div>
          <div className={`tiles stagger${editing && over?.s === s.id && !over.t ? ' drop-target' : ''}`}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver({ s: s.id }); } }}
            onDrop={(e) => onDrop(e, { s: s.id })}>
            {s.tiles.map((t) => {
              const cls = `card tile ticks w${t.w ?? 1} h${t.h ?? 1} ${t.type}-tile${editing ? ' editing' : ''}${drag?.t === t.id ? ' dragging' : ''}${over?.t === t.id ? ' drop-before' : ''}`;
              const tools = editing && (
                <div className="tile-tools">
                  <button className="btn sm icon" title="Edit" onClick={(e) => { e.preventDefault(); setTileEdit({ sectionId: s.id, tile: t }); }}><Pencil /></button>
                  <button className="btn sm icon" title="Remove" onClick={(e) => { e.preventDefault(); mutate((d) => { const sec = d.sections[si]; sec.tiles = sec.tiles.filter((x) => x.id !== t.id); }); }}><Trash2 /></button>
                </div>
              );
              const dnd = editing ? {
                draggable: true,
                onDragStart: (e: DragEvent) => { e.dataTransfer.effectAllowed = 'move'; setDrag({ s: s.id, t: t.id }); },
                onDragEnd: () => { setDrag(null); setOver(null); },
                onDragOver: (e: DragEvent) => { if (drag) { e.preventDefault(); e.stopPropagation(); setOver({ s: s.id, t: t.id }); } },
                onDrop: (e: DragEvent) => onDrop(e, { s: s.id, t: t.id }),
                onDoubleClick: () => setTileEdit({ sectionId: s.id, tile: t }),
              } : {};
              // right click on a service opens it in Docker (users with Docker access); otherwise the normal menu
              const ctx = docker && !editing && ['app', 'container', 'stack'].includes(t.type) ? {
                onContextMenu: (e: MouseEvent) => {
                  if (e.shiftKey) return;
                  e.preventDefault();
                  dockerPathFor(t).then((p) => { if (p) nav(p); else toast.error(`No container found for ${t.title || 'this tile'}. Shift + right click shows the normal menu.`); });
                },
              } : {};
              if (t.type === 'app' && !editing) {
                return <a key={t.id} className={cls} href={t.url} target={t.newTab === false ? undefined : '_blank'} rel="noreferrer" {...ctx}><TileBody t={t} status={status} editing={false} /></a>;
              }
              return <div key={t.id} className={`${cls}${t.type === 'stack' ? ' interactive' : ''}`} {...dnd} {...ctx}>{tools}<TileBody t={t} status={status} editing={editing} /></div>;
            })}
            {editing && (
              <button className="card tile" style={{ borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--fg-3)', background: 'transparent' }}
                onClick={() => setTileEdit({ sectionId: s.id, tile: { id: uid() } as Tile })}><Plus /></button>
            )}
          </div>
        </section>
      ))}

      {tileEdit && (
        <TileEditor tile={tileEdit.tile} onClose={() => setTileEdit(null)} onSave={(t) => {
          mutate((d) => {
            const sec = d.sections.find((x) => x.id === tileEdit.sectionId)!;
            const i = sec.tiles.findIndex((x) => x.id === t.id);
            if (i >= 0) sec.tiles[i] = t; else sec.tiles.push(t);
          });
          setTileEdit(null);
        }} />
      )}
      {importOpen && <ImportModal existing={data} onClose={() => setImportOpen?.(false)} onAdd={(tiles) => {
        mutate((d) => {
          for (const { group, tile } of tiles) {
            let sec = d.sections.find((x) => x.title.toLowerCase() === group.toLowerCase());
            if (!sec) { sec = { id: uid(), title: group, tiles: [] }; d.sections.push(sec); }
            sec.tiles.push(tile);
          }
        });
        setImportOpen?.(false);
        toast.ok(`${tiles.length} tiles added. Save to keep them.`);
      }} />}
    </div>
  );
}

interface Suggestion { title: string; url: string; icon: string; description: string; group: string; container: string }

function ImportModal({ existing, onClose, onAdd }: { existing: BoardData; onClose: () => void; onAdd: (t: { group: string; tile: Tile }[]) => void }) {
  const { data } = useApi<Suggestion[]>('/api/boards/discover');
  const known = useMemo(() => new Set(existing.sections.flatMap((s) => s.tiles.map((t) => t.url)).filter(Boolean)), [existing]);
  const fresh = (data ?? []).filter((s) => !known.has(s.url));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [single, setSingle] = useState(true);
  useEffect(() => { setPicked(new Set(fresh.map((s) => s.url))); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal wide title="Import from Docker" onClose={onClose}
      footer={<>
        <Switch on={single} onChange={setSingle} label="Put all into “Apps”" />
        <span className="grow" />
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!picked.size} onClick={() => onAdd(fresh.filter((s) => picked.has(s.url)).map((s) => ({
          group: single ? 'Apps' : s.group,
          tile: { id: uid(), type: 'app', w: 1, h: 1, title: s.title, url: s.url, icon: s.icon, description: s.description, ping: true, container: s.container },
        })))}><Check />Add {picked.size} tiles</button>
      </>}>
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>Running containers with published ports. Set <span className="mono">trinity.name</span>, <span className="mono">trinity.url</span>, <span className="mono">trinity.icon</span> or <span className="mono">trinity.group</span> labels to control what appears here.</p>
      {!data ? <div className="row" style={{ justifyContent: 'center', padding: 30 }}><Spinner /></div> : fresh.length === 0 ? <Empty icon={<LayoutGrid />}>Nothing new to import.</Empty> : (
        <table className="table">
          <tbody>
            {fresh.map((s) => (
              <tr key={s.url} style={{ cursor: 'pointer' }} onClick={() => setPicked((p) => { const n = new Set(p); if (n.has(s.url)) n.delete(s.url); else n.add(s.url); return n; })}>
                <td style={{ width: 30 }}><input type="checkbox" readOnly checked={picked.has(s.url)} /></td>
                <td style={{ width: 54 }}><AppIcon icon={s.icon} title={s.title} /></td>
                <td><b style={{ fontWeight: 500 }}>{s.title}</b><div className="dim mono" style={{ fontSize: 11 }}>{s.url}</div></td>
                <td className="dim hide-sm">{s.group}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

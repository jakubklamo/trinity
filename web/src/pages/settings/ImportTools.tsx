import { useRef, useState } from 'react';
import { FileUp, Check } from 'lucide-react';
import { api, revalidate } from '../../api.ts';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Spinner, Switch } from '../../ui/Bits.tsx';
import type { Board, Tile } from '../../types.ts';

type Found = {
  source: string; notes: string[];
  boards: { name: string; sections: { title: string; tiles: (Omit<Tile, 'id'> & { use?: number })[] }[] }[];
  integrations: { type: string; name: string; url: string; config: Record<string, string> }[];
  monitors: { name: string; type: string; target: string }[];
};
const uid = () => Math.random().toString(36).slice(2, 10);

/** What can be taken over and which file it needs. */
export const TOOLS = [
  { name: 'Homarr', gives: 'boards', hint: 'db.sqlite from its appdata/db folder, or the board file (.json) of versions before 1.0.' },
  { name: 'Homepage', gives: 'boards', hint: 'services.yaml and bookmarks.yaml from its config folder. You can choose both at once.' },
  { name: 'Dashy', gives: 'boards', hint: 'conf.yml from its user-data folder. With more pages, choose their files too.' },
  { name: 'Homer', gives: 'boards', hint: 'config.yml from its assets folder.' },
  { name: 'Heimdall', gives: 'boards', hint: 'Its export without icons (.json), or app.sqlite from its www folder.' },
  { name: 'Flame', gives: 'boards', hint: 'db.sqlite from its data folder.' },
  { name: 'Uptime Kuma', gives: 'monitors', hint: 'kuma.db from its data folder (stop it first, so that nothing is missing), or the JSON backup of version 1.' },
  { name: 'Gatus', gives: 'monitors', hint: 'Its config.yaml.' },
];

/** Takes over boards and monitors from other tools; `only` when one was picked already. */
export default function ImportTools({ only, onClose, onDone }: { only?: string; onClose: () => void; onDone?: (board?: number) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState({ boards: true, integrations: true, monitors: true });
  const n = (k: 'boards' | 'integrations' | 'monitors') => (found ?? []).reduce((a, f) => a + f[k].length, 0);

  const read = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    const all: Found[] = [];
    for (const f of files) {
      try {
        const r = await fetch('/api/import/read', { method: 'POST', headers: { 'x-trinity': '1', 'content-type': 'application/octet-stream' }, body: f });
        const d = await r.json();
        if (!r.ok) throw new Error(`${f.name}: ${d.error}`);
        all.push(d);
      } catch (e) { toast.error(e); }
    }
    setBusy(false);
    if (all.length) setFound(all);
  };

  const go = async () => {
    try {
      const have = on.integrations ? await api.get<{ id: number; type: string; url: string }[]>('/api/integrations') : [];
      const known = new Set(on.monitors ? (await api.get<{ type: string; target: string }[]>('/api/monitors')).map((m) => `${m.type} ${m.target}`) : []);
      let made: number | undefined;
      for (const f of found!) {
        const ids: (number | undefined)[] = [];
        if (on.integrations) for (const i of f.integrations) ids.push(have.find((h) => h.type === i.type && h.url === i.url)?.id ?? (await api.post<{ id: number }>('/api/integrations', i)).id);
        if (on.boards) for (const b of f.boards) {
          const { id } = await api.post<Board>('/api/boards', { name: b.name });
          made ??= id;
          const sections = b.sections.map((s) => ({ id: uid(), title: s.title, tiles: s.tiles.flatMap(({ use, ...t }) => (use === undefined ? [{ ...t, id: uid() }] : ids[use] ? [{ ...t, id: uid(), integration: ids[use] }] : [])) })).filter((s) => s.tiles.length);
          await api.put(`/api/boards/${id}`, { name: b.name, data: { settings: { monochromeIcons: true }, sections } });
        }
        const fresh = f.monitors.filter((m) => m.type === 'push' || !known.has(`${m.type} ${m.target}`));
        if (on.monitors && fresh.length) await api.post('/api/monitors/bulk', { monitors: fresh });
      }
      ['/api/boards', '/api/monitors', '/api/integrations'].forEach((k) => { revalidate(k).catch(() => {}); });
      toast.ok('Imported');
      onDone?.(made);
      onClose();
    } catch (e) { toast.error(e); }
  };

  const notes = found?.flatMap((f) => f.notes) ?? [];
  return (
    <Modal wide title={only ? `Import from ${only}` : 'Import from another tool'} onClose={onClose} footer={found ? <>
      <button className="btn ghost" onClick={() => setFound(null)}>Choose other files</button><span className="grow" />
      <AsyncButton className="btn primary" disabled={!(['boards', 'integrations', 'monitors'] as const).some((k) => on[k] && n(k))} onClick={go}><Check />Import</AsyncButton></>
      : <button className="btn ghost" onClick={onClose}>Cancel</button>}>
      <input ref={input} type="file" multiple hidden accept=".yaml,.yml,.json,.db,.sqlite,.sqlite3" onChange={(e) => { read([...(e.target.files ?? [])]); e.target.value = ''; }} />
      {!found ? <>
        {only ? <p className="muted" style={{ margin: 0 }}>{TOOLS.find((x) => x.name === only)?.hint}</p> : <table className="table"><tbody>
          {TOOLS.map((x) => <tr key={x.name}><td style={{ whiteSpace: 'nowrap' }}><b style={{ fontWeight: 500 }}>{x.name}</b></td><td className="dim">{x.hint}</td></tr>)}
        </tbody></table>}
        <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => input.current?.click()}>{busy ? <Spinner /> : <FileUp />}Choose files</button>
        <small className="dim">The file is only read. Nothing is created before you confirm.</small>
      </> : <>
        <div className="col" style={{ gap: 10 }}>
          {n('boards') > 0 && <Switch on={on.boards} onChange={(v) => setOn({ ...on, boards: v })} label={`${n('boards')} dashboard${n('boards') > 1 ? 's' : ''}: ${found.flatMap((f) => f.boards.map((b) => `${b.name} (${b.sections.reduce((a, s) => a + s.tiles.length, 0)} tiles)`)).join(', ')}`} />}
          {n('integrations') > 0 && <Switch on={on.integrations} onChange={(v) => setOn({ ...on, integrations: v })} label={`${n('integrations')} integrations: ${found.flatMap((f) => f.integrations.map((i) => i.name)).join(', ')}`} />}
          {n('monitors') > 0 && <Switch on={on.monitors} onChange={(v) => setOn({ ...on, monitors: v })} label={`${n('monitors')} monitors`} />}
        </div>
        <small className="dim">Everything is added next to what you already have. Integrations and monitors with the same address are not added twice.</small>
        {notes.length > 0 && <div className="note-box"><b style={{ fontWeight: 500 }}>Left to do by hand</b><ul style={{ margin: '6px 0 0', paddingLeft: 18, maxHeight: 200, overflowY: 'auto' }}>{notes.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      </>}
    </Modal>
  );
}

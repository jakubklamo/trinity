import { useEffect, useState } from 'react';
import { Plus, Trash2, Upload, X } from 'lucide-react';
import { useAuth } from '../../auth.tsx';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { Modal } from '../../ui/Feedback.tsx';
import { Switch } from '../../ui/Bits.tsx';
import type { Container, Stack, Tile } from '../../types.ts';
import { TILE_TYPES, AppIcon } from './Tiles.tsx';
import type { IntegrationInfo } from './Widgets.tsx';
import { Link } from 'react-router';

const SIZES = [1, 2, 3, 4];

export default function TileEditor({ tile, onSave, onClose }: { tile: Tile; onSave: (t: Tile) => void; onClose: () => void }) {
  const [t, setT] = useState<Tile>(tile);
  const set = (p: Partial<Tile>) => setT((x) => ({ ...x, ...p }));
  const isNew = !t.type;
  const { data: stacks } = useApi<{ stacks: Stack[]; standalone: Container[] }>(t.type === 'container' || t.type === 'stack' ? '/api/stacks?host=local' : null);
  const containers = stacks ? [...stacks.stacks.flatMap((s) => s.containers), ...stacks.standalone].map((c) => c.name).sort() : [];

  if (isNew) {
    return (
      <Modal title="Add tile" onClose={onClose}>
        <div className="choice" style={{ gridTemplateColumns: '1fr 1fr' }}>
          {TILE_TYPES.map((x) => (
            <button key={x.type} onClick={() => setT({ ...t, type: x.type, w: x.w, h: x.h, ...(x.type === 'search' ? { engine: 'https://duckduckgo.com/?q=%s' } : {}), ...(x.type === 'app' ? { ping: true } : {}) })}>
              <div><b>{x.label}</b><small>{x.hint}</small></div>
            </button>
          ))}
        </div>
      </Modal>
    );
  }

  const valid = (t.type !== 'app' || !!t.url) && (t.type !== 'integration' || !!t.integration);
  return (
    <Modal title={tile.type ? `Edit tile: ${TILE_TYPES.find((x) => x.type === t.type)?.label}` : `New tile: ${TILE_TYPES.find((x) => x.type === t.type)?.label}`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!valid} onClick={() => onSave(t)}>Save tile</button></>}>
      {t.type === 'app' && (
        <>
          <label className="field"><span>URL</span><input className="input" placeholder="https://jellyfin.home" value={t.url ?? ''} autoFocus onChange={(e) => set({ url: e.target.value })} /></label>
          <div className="grid cols-2">
            <label className="field"><span>Title</span><input className="input" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
            <label className="field"><span>Description</span><input className="input" value={t.description ?? ''} onChange={(e) => set({ description: e.target.value })} /></label>
          </div>
          <IconPicker value={t.icon} title={t.title} onChange={(icon) => set({ icon })} />
          <div className="row wrap" style={{ gap: 20 }}>
            <Switch on={t.ping !== false} onChange={(v) => set({ ping: v })} label="Show live status" />
            <Switch on={t.newTab !== false} onChange={(v) => set({ newTab: v })} label="Open in new tab" />
          </div>
          {t.ping !== false && <label className="field"><span>Status check URL <span className="dim">(optional, if different)</span></span><input className="input" placeholder="http://10.0.0.5:8096/health" value={t.pingUrl ?? ''} onChange={(e) => set({ pingUrl: e.target.value })} /></label>}
        </>
      )}
      {t.type === 'container' && (
        <>
          <label className="field"><span>Container</span>
            <select className="input" value={t.container ?? ''} onChange={(e) => set({ container: e.target.value })}>
              <option value="">Choose…</option>{containers.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="field"><span>Title <span className="dim">(optional)</span></span><input className="input" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
        </>
      )}
      {t.type === 'integration' && <IntegrationPicker value={t.integration} title={t.title} onChange={(integration, title) => set({ integration, title })} />}
      {t.type === 'monitors' && (
        <>
          <label className="field"><span>Group <span className="dim">(empty = all monitors)</span></span><input className="input" value={t.group ?? ''} onChange={(e) => set({ group: e.target.value })} /></label>
          <label className="field"><span>Title <span className="dim">(optional)</span></span><input className="input" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
        </>
      )}
      {t.type === 'stack' && (
        <label className="field"><span>Stack</span>
          <select className="input" value={t.stack ?? ''} onChange={(e) => set({ stack: e.target.value })}>
            <option value="">Choose…</option>{stacks?.stacks.map((s) => <option key={s.name}>{s.name}</option>)}
          </select>
        </label>
      )}
      {t.type === 'note' && (
        <>
          <label className="field"><span>Title</span><input className="input" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
          <label className="field"><span>Text</span><textarea className="input" rows={5} value={t.text ?? ''} onChange={(e) => set({ text: e.target.value })} /></label>
        </>
      )}
      {t.type === 'ups' && <label className="field"><span>Title <span className="dim">(optional)</span></span><input className="input" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>}
      {t.type === 'weather' && (
        <div className="grid cols-3">
          <label className="field"><span>Place</span><input className="input" placeholder="e.g. Berlin or 52.52,13.40" value={t.place ?? ''} onChange={(e) => set({ place: e.target.value || undefined })} /></label>
          <label className="field"><span>Label <span className="dim">(optional)</span></span><input className="input" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
          <label className="field"><span>Units</span><select className="input" value={t.units ?? 'c'} onChange={(e) => set({ units: e.target.value as 'c' | 'f' })}><option value="c">°C, km/h</option><option value="f">°F, mph</option></select></label>
        </div>
      )}
      {t.type === 'machine' && (
        <>
          <div className="grid cols-2">
            <label className="field"><span>Name</span><input className="input" placeholder="e.g. NAS" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
            <label className="field"><span>Address (to check if it is on)</span><input className="input mono" placeholder="192.168.1.20 or nas.lan" value={t.host ?? ''} onChange={(e) => set({ host: e.target.value.trim() || undefined })} /></label>
            <label className="field"><span>MAC address (for Wake-on-LAN)</span><input className="input mono" placeholder="aa:bb:cc:dd:ee:ff" value={t.mac ?? ''} onChange={(e) => set({ mac: e.target.value.trim() || undefined })} /></label>
            <label className="field"><span>Broadcast address <span className="dim">(optional)</span></span><input className="input mono" placeholder="192.168.1.255" value={t.broadcast ?? ''} onChange={(e) => set({ broadcast: e.target.value.trim() || undefined })} /><small>Helps when 255.255.255.255 does not reach it.</small></label>
          </div>
          <small className="dim">Wake-on-LAN must be on in the machine's BIOS / network card settings. Trinity sends the packet from the Docker host's own network.</small>
        </>
      )}
      {t.type === 'clock' && (
        <div className="grid cols-2">
          <label className="field"><span>Label</span><input className="input" placeholder="e.g. Tokyo" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
          <label className="field"><span>Time zone</span><input className="input" placeholder="local (e.g. Asia/Tokyo)" value={t.timezone ?? ''} onChange={(e) => set({ timezone: e.target.value || undefined })} /></label>
        </div>
      )}
      {t.type === 'search' && (
        <label className="field"><span>Search URL</span><input className="input mono" value={t.engine ?? ''} onChange={(e) => set({ engine: e.target.value })} /><small>%s is replaced with the query. Google: https://www.google.com/search?q=%s</small></label>
      )}
      {t.type === 'links' && (
        <>
          <label className="field"><span>Title</span><input className="input" value={t.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
          {(t.links ?? []).map((l, i) => (
            <div key={i} className="row">
              <input className="input" placeholder="Title" value={l.title} onChange={(e) => set({ links: t.links!.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)) })} />
              <input className="input" placeholder="https://" value={l.url} onChange={(e) => set({ links: t.links!.map((x, k) => (k === i ? { ...x, url: e.target.value } : x)) })} />
              <button className="btn ghost icon" onClick={() => set({ links: t.links!.filter((_, k) => k !== i) })}><Trash2 /></button>
            </div>
          ))}
          <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => set({ links: [...(t.links ?? []), { title: '', url: '' }] })}><Plus />Add link</button>
        </>
      )}
      <div className="row wrap" style={{ gap: 24 }}>
        <div className="field"><span>Width</span><div className="seg">{SIZES.map((n) => <button key={n} className={(t.w ?? 1) === n ? 'active' : ''} onClick={() => set({ w: n })}>{n}</button>)}</div></div>
        <div className="field"><span>Height</span><div className="seg">{SIZES.slice(0, 3).map((n) => <button key={n} className={(t.h ?? 1) === n ? 'active' : ''} onClick={() => set({ h: n })}>{n}</button>)}</div></div>
      </div>
    </Modal>
  );
}

/** Turns any image (PNG, JPG, WebP, SVG) into a 128 px PNG in the browser; SVG text is kept for the web. */
async function toPng(file: File) {
  const svg = file.type === 'image/svg+xml' || file.name.endsWith('.svg') ? await file.text() : undefined;
  const url = URL.createObjectURL(svg ? new Blob([svg], { type: 'image/svg+xml' }) : file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That file is not an image')); i.src = url; });
    const size = 128, c = document.createElement('canvas');
    c.width = c.height = size;
    const w = img.naturalWidth || size, h = img.naturalHeight || size, k = Math.min(size / w, size / h);
    c.getContext('2d')!.drawImage(img, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k);
    return { png: c.toDataURL('image/png'), svg };
  } finally { URL.revokeObjectURL(url); }
}

function IconPicker({ value, title, onChange }: { value?: string; title?: string; onChange: (v: string | undefined) => void }) {
  const [tab, setTab] = useState<'library' | 'mine'>(value?.startsWith('custom:') ? 'mine' : 'library');
  const [q, setQ] = useState(() => (value?.startsWith('di:') ? value.slice(3) : (title ?? '').toLowerCase().replace(/\s+/g, '-')));
  const [list, setList] = useState<string[] | null>(null);
  const { data: custom, reload } = useApi<string[]>('/api/icons/custom');
  const { can } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (tab !== 'library') return;
    const h = setTimeout(() => { api.get<string[]>(`/api/icons/search?q=${encodeURIComponent(q)}`).then(setList).catch(() => setList([])); }, 250);
    return () => clearTimeout(h);
  }, [q, tab]);
  const upload = async (f?: File) => {
    if (!f) return;
    setBusy(true); setErr('');
    try { const r = await api.post<{ icon: string }>('/api/icons/custom', await toPng(f)); await reload(); setTab('mine'); onChange(r.icon); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    await api.del(`/api/icons/custom/${id}`);
    if (value === `custom:${id}`) onChange(undefined);
    reload();
  };
  return (
    <div className="field">
      <span>Icon</span>
      <div className="row wrap">
        <AppIcon icon={value} title={title} />
        <div className="seg">
          <button className={tab === 'library' ? 'active' : ''} onClick={() => setTab('library')}>Library</button>
          <button className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>My icons{custom?.length ? ` (${custom.length})` : ''}</button>
        </div>
        <span className="grow" />
        {value && <button className="btn ghost sm" onClick={() => onChange(undefined)}>Clear</button>}
      </div>
      {tab === 'library' ? (
        <>
          <input className="input" placeholder="Search icons, or paste an image URL" value={q}
            onChange={(e) => { setQ(e.target.value); if (/^https?:\/\//.test(e.target.value)) onChange(e.target.value); }} />
          {list && list.length > 0 && !/^https?:\/\//.test(q) && (
            <div className="icon-grid" style={{ marginTop: 6 }}>
              {list.slice(0, 36).map((n) => (
                <button key={n} className={value === `di:${n}` ? 'active' : ''} onClick={() => onChange(`di:${n}`)} title={n}>
                  <IconImg name={n} /><span className="ellipsis" style={{ maxWidth: '100%' }}>{n}</span>
                </button>
              ))}
            </div>
          )}
          {list && list.length === 0 && q && !/^https?:\/\//.test(q) && <small>No icon found. Upload your own under “My icons” or paste an image URL.</small>}
        </>
      ) : (
        <>
          <div className="icon-grid">
            {(custom ?? []).map((id) => (
              <div key={id} className={`icon-cell${value === `custom:${id}` ? ' active' : ''}`}>
                <button onClick={() => onChange(`custom:${id}`)}><img src={`/api/icons/custom/${id}`} alt="" loading="lazy" /></button>
                {can('operator') && <button className="icon-del" title="Delete this icon" onClick={() => remove(id)}><X width={11} /></button>}
              </div>
            ))}
            {can('operator') && (
              <label className="icon-upload" title="PNG, JPG, WebP or SVG">
                <Upload width={18} />{busy ? 'Uploading…' : 'Upload'}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            )}
          </div>
          {custom && !custom.length && <small>No icons uploaded yet.</small>}
        </>
      )}
      {err && <small style={{ color: 'var(--danger)' }}>{err}</small>}
    </div>
  );
}

/** Retries a couple of times: the server may still be downloading the icon. */
function IconImg({ name }: { name: string }) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  if (failed) return <span style={{ width: 28, height: 28, display: 'grid', placeItems: 'center', color: 'var(--fg-4)' }}>?</span>;
  return <img src={`/api/icons/di/${name}${attempt ? `?r=${attempt}` : ''}`} alt="" loading="lazy"
    onError={() => (attempt < 2 ? setTimeout(() => setAttempt((a) => a + 1), 1500 * (attempt + 1)) : setFailed(true))} />;
}

function IntegrationPicker({ value, title, onChange }: { value?: number; title?: string; onChange: (id: number | undefined, title?: string) => void }) {
  const { data } = useApi<IntegrationInfo[]>('/api/integrations');
  if (data && !data.length) return <div className="note-box">No integrations yet. An admin adds them in <Link className="port" to="/settings/integrations">Settings → Integrations</Link> (URL + API key), then they can be placed here.</div>;
  return (
    <>
      <label className="field"><span>Integration</span>
        <select className="input" value={value ?? ''} onChange={(e) => { const id = Number(e.target.value) || undefined; onChange(id, title); }}>
          <option value="">Choose…</option>{data?.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.label})</option>)}
        </select>
      </label>
      <label className="field"><span>Title <span className="dim">(optional)</span></span><input className="input" value={title ?? ''} onChange={(e) => onChange(value, e.target.value)} /></label>
      <small className="dim">Height 2 or more shows lists (torrents, sessions, queue).</small>
    </>
  );
}

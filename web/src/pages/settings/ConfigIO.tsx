import { useRef, useState } from 'react';
import { FileDown, FileUp, KeyRound } from 'lucide-react';
import { api } from '../../api.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton } from '../../ui/Bits.tsx';
import ImportTools from './ImportTools.tsx';
import { locale } from '../../i18n.ts';

const SECTIONS: [string, string][] = [['boards', 'Dashboards'], ['integrations', 'Integrations'], ['monitors', 'Monitors'], ['status_pages', 'Status pages'], ['notification_channels', 'Notification channels'], ['schedules', 'Schedules'], ['backup_repos', 'Backup repositories'], ['templates', 'App templates'], ['hosts', 'Docker servers'], ['settings', 'Settings (limits, alerts, DNS, SSO…)']];

/** Everything set up in Trinity as one JSON file, and back. */
export default function ConfigIO() {
  const { elevate } = useAuth();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [only, setOnly] = useState<string[]>([]);
  const [tools, setTools] = useState(false);
  const count = (k: string) => (k === 'settings' ? Object.keys((data?.settings as object) ?? {}).length : ((data?.[k] as unknown[]) ?? []).length);
  return (
    <div className="card">
      <div className="card-head"><FileDown width={16} /><h3 className="grow">Configuration</h3></div>
      <div className="card-body col" style={{ gap: 12 }}>
        <span className="dim" style={{ fontSize: 13 }}>Dashboards, monitors, integrations, schedules, notification channels and settings in one JSON file: keep it in git, or move Trinity to a new server. Without secrets, passwords and tokens are left out.</span>
        <div className="row wrap" style={{ gap: 8 }}>
          <a className="btn" href="/api/config/export"><FileDown />Export</a>
          <AsyncButton className="btn" onClick={async () => { if (await elevate()) location.href = '/api/config/export?secrets=1'; }}><KeyRound />Export with secrets</AsyncButton>
          <button className="btn" onClick={() => file.current?.click()}><FileUp />Import…</button>
          <button className="btn" onClick={() => setTools(true)}><FileUp />From another tool</button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const d = JSON.parse(await f.text()) as Record<string, unknown>;
              if (d.kind !== 'trinity-config') throw new Error('This is not a Trinity configuration file');
              setData(d); setOnly(SECTIONS.map(([k]) => k).filter((k) => (k === 'settings' ? Object.keys((d.settings as object) ?? {}).length : ((d[k] as unknown[]) ?? []).length)));
            } catch (err) { toast.error(err); }
          }} />
        </div>
      </div>
      {tools && <ImportTools onClose={() => setTools(false)} />}
      {data && (
        <Modal title="Import configuration" onClose={() => setData(null)} footer={<>
          <span className="grow" /><button className="btn ghost" onClick={() => setData(null)}>Cancel</button>
          <AsyncButton className="btn primary" disabled={!only.length} onClick={async () => {
            if (!(await elevate())) return;
            try {
              const r = await api.post<{ counts: Record<string, number> }>('/api/config/import', { data, only });
              toast.ok(`Imported: ${Object.entries(r.counts).map(([k, n]) => `${n} ${SECTIONS.find((s) => s[0] === k)?.[1].toLowerCase() ?? k}`).join(', ') || 'nothing'}`);
              setData(null);
            } catch (err) { toast.error(err); }
          }}>Import</AsyncButton>
        </>}>
          <span className="dim" style={{ fontSize: 12.5 }}>From Trinity {String(data.trinity)}, exported {new Date(String(data.exportedAt)).toLocaleString(locale)}{data.secrets ? ', with secrets' : ', without secrets (fill in passwords and tokens afterwards; backup repositories and servers without them are skipped)'}. Items are added next to what you already have.</span>
          <div className="col" style={{ gap: 6 }}>{SECTIONS.map(([k, label]) => (
            <label key={k} className="row" style={{ gap: 8, opacity: count(k) ? 1 : 0.4 }}>
              <input type="checkbox" disabled={!count(k)} checked={only.includes(k)} onChange={(e) => setOnly(e.target.checked ? [...only, k] : only.filter((x) => x !== k))} />
              {label}<span className="dim">{count(k)}</span>
            </label>
          ))}</div>
        </Modal>
      )}
    </div>
  );
}

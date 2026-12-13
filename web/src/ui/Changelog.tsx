import { ExternalLink, AlertTriangle } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { Modal } from './Feedback.tsx';
import { Skeleton, Empty } from './Bits.tsx';
import { dateTime } from '../format.ts';

interface Changelog { source: string | null; current: string | null; latest: string | null; major: boolean; releases: { tag: string; name: string; date: string; body: string; url: string }[]; note?: string }

/** Release notes between the running version of an image and the newest one. */
export default function ChangelogModal({ image, onClose }: { image: string; onClose: () => void }) {
  const { data } = useApi<Changelog>(`/api/updates/changelog?image=${encodeURIComponent(image)}`);
  return (
    <Modal wide title={`What's new in ${image}`} onClose={onClose}>
      {!data ? <Skeleton lines={6} /> : <>
        <div className="row wrap dim" style={{ gap: 14, fontSize: 12.5 }}>
          {data.current && <span>running <b className="mono" style={{ color: 'var(--fg)' }}>{data.current}</b></span>}
          {data.latest && <span>latest <b className="mono" style={{ color: 'var(--fg)' }}>{data.latest}</b></span>}
          <span className="grow" />
          {data.source && <a href={`${data.source}/releases`} target="_blank" rel="noreferrer" className="row" style={{ gap: 5 }}>All releases<ExternalLink width={12} /></a>}
        </div>
        {data.major && <div className="error-box row" style={{ gap: 8, fontSize: 12.5 }}><AlertTriangle width={14} style={{ flex: 'none' }} />A new major version: these often change settings or need manual steps. Read the notes below before updating (a snapshot is taken either way, so you can roll back).</div>}
        {data.note && <div className="note-box" style={{ fontSize: 12.5 }}>{data.note}</div>}
        {!data.releases.length ? (!data.note && <Empty icon={<ExternalLink />}>No newer releases listed.</Empty>) : (
          <div className="col" style={{ gap: 14, maxHeight: '60vh', overflow: 'auto' }}>
            {data.releases.map((r) => (
              <div key={r.tag} className="release">
                <div className="row" style={{ gap: 10 }}><b style={{ fontWeight: 500 }}>{r.name}</b><span className="dim mono" style={{ fontSize: 11 }}>{r.tag}</span><span className="grow" /><span className="dim" style={{ fontSize: 11.5 }}>{dateTime(Date.parse(r.date))}</span><a href={r.url} target="_blank" rel="noreferrer" title="Open on GitHub"><ExternalLink width={13} /></a></div>
                {r.body && <pre className="release-body">{r.body.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').trim()}</pre>}
              </div>
            ))}
          </div>
        )}
      </>}
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { Mark } from '../../ui/Logo.tsx';
import { DayBars } from '../../ui/Chart.tsx';
import { statusDot, statusText, pctText } from './shared.tsx';
import { locale } from '../../i18n.ts';

interface Data { title: string; description: string | null; maintenance: { until: number; note: string } | null; monitors: { name: string; group: string | null; status: number | null; maintenance: boolean; uptime24: number | null; uptime90: number | null; days: { day: string; up: number; down: number }[] }[] }

/** Public status page, no login. */
export default function StatusPublic() {
  const { slug } = useParams();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => fetch(`/api/public/status/${slug}`).then(async (r) => (r.ok ? setD(await r.json()) : setErr((await r.json()).error))).catch((e) => setErr(e.message));
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [slug]);
  if (err) return <div className="status-public"><div className="error-box">{err}</div></div>;
  if (!d) return <div className="status-public"><div className="sk title" /><div className="sk block" style={{ marginTop: 20 }} /></div>;
  const working = (m: Data['monitors'][number]) => m.maintenance && m.status !== 1;
  const down = d.monitors.filter((m) => m.status === 0 && !m.maintenance).length, work = d.monitors.some(working);
  const groups = [...new Set(d.monitors.map((m) => m.group ?? ''))];
  return (
    <div className="status-public enter">
      <div className="row" style={{ gap: 14, marginBottom: 26 }}><Mark size={36} live /><div><h1 style={{ margin: 0, fontWeight: 500, fontSize: 24 }}>{d.title}</h1>{d.description && <div className="dim">{d.description}</div>}</div></div>
      <div className="card card-body row" style={{ marginBottom: 22, gap: 12 }}>
        <span className={`dot ${down ? 'error' : work ? 'partial' : 'running'}`} /><b style={{ fontWeight: 500 }}>{down ? `${down} service${down > 1 ? 's' : ''} ${down > 1 ? 'are' : 'is'} down` : work ? 'Maintenance' : 'All systems operational'}</b>
      </div>
      {d.maintenance && <div className="note-box" style={{ marginBottom: 22 }}>Maintenance until {new Date(d.maintenance.until).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}{d.maintenance.note && ` · ${d.maintenance.note}`}</div>}
      {groups.map((g) => (
        <section key={g} className="section">
          {g && <div className="section-head"><span className="label">{g}</span><span className="line" /></div>}
          <div className="card">
            {d.monitors.filter((m) => (m.group ?? '') === g).map((m) => (
              <div key={m.name} style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)' }}>
                <div className="row" style={{ marginBottom: 10 }}><span className={`dot ${working(m) ? 'partial' : statusDot(m.status)}`} /><b className="grow" style={{ fontWeight: 500 }}>{m.name}</b><span className="dim" style={{ fontSize: 12 }}>{working(m) ? 'Maintenance' : statusText(m.status)} · {pctText(m.uptime90)} (90 days)</span></div>
                <DayBars days={m.days} />
              </div>
            ))}
          </div>
        </section>
      ))}
      <div className="dim" style={{ textAlign: 'center', fontSize: 11, marginTop: 30, letterSpacing: '.2em' }}>TRINITY</div>
    </div>
  );
}

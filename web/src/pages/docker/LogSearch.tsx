import { useState } from 'react';
import { Link } from 'react-router';
import { Search, BellRing, Plus, Trash2, ScrollText, Regex } from 'lucide-react';
import { api } from '../../api.ts';
import { useApi } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast, Modal } from '../../ui/Feedback.tsx';
import { AsyncButton, Switch, Spinner } from '../../ui/Bits.tsx';
import { locale } from '../../i18n.ts';

interface Hit { container: string; id: string; stack?: string; ts: string; line: string }
interface Result { total: number; counts: Record<string, number>; hits: Hit[]; containers: number }
interface Rule { id?: string; name: string; pattern: string; regex: boolean; stacks: string[]; cooldown: number; enabled: boolean }

const SUGGESTED: Rule[] = [
  { name: 'Out of memory', pattern: 'out of memory|oom-kill|OOMKilled|Killed process', regex: true, stacks: [], cooldown: 30, enabled: true },
  { name: 'Fatal error', pattern: '\\b(FATAL|PANIC|CRITICAL)\\b', regex: true, stacks: [], cooldown: 30, enabled: true },
  { name: 'Database problem', pattern: 'database is locked|could not connect to (the )?(database|server)|connection refused', regex: true, stacks: [], cooldown: 60, enabled: true },
];

/** Search every container's logs at once, and alert rules for the live logs. */
export default function LogSearch() {
  const [q, setQ] = useState('');
  const [since, setSince] = useState('1h');
  const [regex, setRegex] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState<string | null>(null);
  const toast = useToast();
  const run = async () => {
    if (q.trim().length < 2) return;
    setBusy(true); setOnly(null);
    try { setRes(await api.get<Result>(`/api/docker/logsearch?q=${encodeURIComponent(q.trim())}&since=${since}&regex=${regex ? 1 : 0}&stopped=${stopped ? 1 : 0}`)); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const hits = (res?.hits ?? []).filter((h) => !only || h.container === only);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="filters">
        <div className="search" style={{ flex: 1, maxWidth: 560 }}><Search /><input className="input" style={{ width: "100%" }} autoFocus placeholder="Search all container logs, e.g. error, timeout, 502" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') run(); }} /></div>
        <select className="input" style={{ width: 'auto' }} value={since} onChange={(e) => setSince(e.target.value)}>
          {[['15m', 'last 15 min'], ['1h', 'last hour'], ['6h', 'last 6 h'], ['24h', 'last 24 h'], ['7d', 'last 7 days']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className={`btn icon${regex ? ' primary' : ''}`} title="Regular expression" onClick={() => setRegex(!regex)}><Regex /></button>
        <Switch on={stopped} onChange={setStopped} label={<span className="dim" style={{ fontSize: 12.5 }}>Stopped too</span>} />
        <AsyncButton className="btn primary" disabled={q.trim().length < 2} onClick={run}>Search</AsyncButton>
      </div>
      {busy ? <div className="card card-body row" style={{ justifyContent: 'center' }}><Spinner /></div> : res && (
        <div className="card">
          <div className="card-head wrap">
            <ScrollText width={16} /><h3 className="grow">{res.total ? `${res.total.toLocaleString(locale)} lines in ${Object.keys(res.counts).length} of ${res.containers} containers` : `Nothing in ${res.containers} containers`}</h3>
            {Object.entries(res.counts).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c, n]) => (
              <button key={c} className={`pill${only === c ? ' solid' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setOnly(only === c ? null : c)}>{c} · {n}</button>
            ))}
          </div>
          {!!hits.length && <div className="logs colored log-hits">{hits.map((h, i) => (
            <div key={i}>
              <span className="ts">{h.ts.replace('T', ' ').slice(0, 19)} </span>
              <Link className="svc" to={h.stack ? `/docker/stacks/${encodeURIComponent(h.stack)}/logs` : `/docker/containers/${h.id}`}>{h.container} | </Link>
              {mark(h.line, q, regex)}
            </div>
          ))}{res.total > res.hits.length && <div className="dim">… {res.total - res.hits.length} more, narrow the search</div>}</div>}
        </div>
      )}
      <Alerts />
    </div>
  );
}

function mark(line: string, q: string, regex: boolean) {
  let at = -1, len = 0;
  if (regex) { try { const m = new RegExp(q, 'i').exec(line); if (m) { at = m.index; len = m[0].length; } } catch { /* shown unmarked */ } }
  else { at = line.toLowerCase().indexOf(q.toLowerCase()); len = q.length; }
  return at < 0 ? line : <>{line.slice(0, at)}<mark>{line.slice(at, at + len)}</mark>{line.slice(at + len)}</>;
}

function Alerts() {
  const { data, reload } = useApi<{ rules: Rule[]; following: number }>('/api/docker/logalerts');
  const { data: stacks } = useApi<{ stacks: { name: string }[] }>('/api/stacks');
  const { can } = useAuth();
  const toast = useToast();
  const [edit, setEdit] = useState<{ i: number; r: Rule } | null>(null);
  const save = async (rules: Rule[]) => { try { await api.put('/api/docker/logalerts', { rules }); reload(); return true; } catch (e) { toast.error(e); return false; } };
  const rules = data?.rules ?? [];
  return (
    <div className="card">
      <div className="card-head"><BellRing width={16} /><h3 className="grow">Log alerts</h3>
        {data && rules.some((r) => r.enabled) && <span className="dim" style={{ fontSize: 12 }}>watching {data.following} containers</span>}
        {can('admin') && <button className="btn sm" onClick={() => setEdit({ i: -1, r: { name: '', pattern: '', regex: false, stacks: [], cooldown: 15, enabled: true } })}><Plus />Add rule</button>}</div>
      {!rules.length ? (
        <div className="card-body col" style={{ gap: 10 }}>
          <span className="dim" style={{ fontSize: 13 }}>Get a notification when a log line matches. Trinity follows the live logs of the running containers while a rule is on. Out-of-memory kills are always reported.</span>
          {can('admin') && <div className="row wrap" style={{ gap: 6 }}>{SUGGESTED.map((s) => <button key={s.name} className="pill" style={{ cursor: 'pointer' }} onClick={() => save([...rules, s])}><Plus width={11} />{s.name}</button>)}</div>}
        </div>
      ) : (
        <table className="table"><tbody>{rules.map((r, i) => (
          <tr key={r.id ?? i}>
            <td style={{ width: 50 }}><Switch on={r.enabled} disabled={!can('admin')} onChange={(v) => save(rules.map((x, j) => (j === i ? { ...x, enabled: v } : x)))} /></td>
            <td><b style={{ fontWeight: 500 }}>{r.name}</b><div className="dim mono" style={{ fontSize: 11 }}>{r.regex ? `/${r.pattern}/i` : `“${r.pattern}”`}</div></td>
            <td className="dim" style={{ fontSize: 12 }}>{r.stacks.length ? r.stacks.join(', ') : 'all stacks'} · at most every {r.cooldown} min</td>
            <td className="actions">{can('admin') && <>
              <button className="btn sm ghost" onClick={() => setEdit({ i, r })}>Edit</button>
              <button className="btn sm ghost icon" onClick={() => save(rules.filter((_, j) => j !== i))}><Trash2 /></button>
            </>}</td>
          </tr>
        ))}</tbody></table>
      )}
      {edit && (
        <Modal title={edit.i < 0 ? 'New log alert' : `Edit ${edit.r.name}`} onClose={() => setEdit(null)} footer={<>
          <span className="grow" /><button className="btn ghost" onClick={() => setEdit(null)}>Cancel</button>
          <AsyncButton className="btn primary" disabled={!edit.r.name || edit.r.pattern.length < 2} onClick={async () => {
            if (await save(edit.i < 0 ? [...rules, edit.r] : rules.map((x, j) => (j === edit.i ? edit.r : x)))) setEdit(null);
          }}>Save</AsyncButton>
        </>}>
          <label className="field"><span>Name</span><input className="input" placeholder="e.g. Database errors" value={edit.r.name} onChange={(e) => setEdit({ ...edit, r: { ...edit.r, name: e.target.value } })} /></label>
          <label className="field"><span>Text to look for</span><input className="input mono" placeholder="e.g. connection refused" value={edit.r.pattern} onChange={(e) => setEdit({ ...edit, r: { ...edit.r, pattern: e.target.value } })} /><small>Case does not matter.</small></label>
          <Switch on={edit.r.regex} onChange={(v) => setEdit({ ...edit, r: { ...edit.r, regex: v } })} label="Regular expression" />
          <div className="field"><span>Stacks</span><div className="row wrap" style={{ gap: 6 }}>
            {(stacks?.stacks ?? []).map((s) => <button key={s.name} className={`pill${edit.r.stacks.includes(s.name) ? ' solid' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setEdit({ ...edit, r: { ...edit.r, stacks: edit.r.stacks.includes(s.name) ? edit.r.stacks.filter((x) => x !== s.name) : [...edit.r.stacks, s.name] } })}>{s.name}</button>)}
          </div><small>None chosen = every container.</small></div>
          <label className="field" style={{ maxWidth: 220 }}><span>Notify at most every (minutes)</span><input className="input" type="number" min={1} value={edit.r.cooldown} onChange={(e) => setEdit({ ...edit, r: { ...edit.r, cooldown: Number(e.target.value) || 15 } })} /></label>
        </Modal>
      )}
    </div>
  );
}

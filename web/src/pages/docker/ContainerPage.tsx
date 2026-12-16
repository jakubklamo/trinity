import { Fragment, lazy, Suspense, useEffect, useState } from 'react';
import { NavLink, Link, useParams } from 'react-router';
import { Play, Square, RotateCw, Pause, ScrollText, Info, Gauge, Layers, SquareTerminal } from 'lucide-react';
import { api, revalidate } from '../../api.ts';
import { useApi, useLive } from '../../hooks.ts';
import { useAuth } from '../../auth.tsx';
import { useToast } from '../../ui/Feedback.tsx';
import { AsyncButton, Dot, Skeleton, containerState, BackButton } from '../../ui/Bits.tsx';
import Logs from '../../ui/Logs.tsx';
import { ContainerHistory } from '../monitor/Metrics.tsx';
import LimitsCard from './LimitsCard.tsx';
const Terminal = lazy(() => import('../../ui/Terminal.tsx'));
import { bytes, dateTime } from '../../format.ts';

interface Detail {
  id: string; name: string; image: string; imageId: string; created: string; tty: boolean;
  state: { Status: string; Running: boolean; Paused: boolean; StartedAt: string; ExitCode: number; Health?: { Status: string }; RestartCount?: number };
  restartPolicy: { Name: string }; labels: Record<string, string>;
  mounts: { type: string; source: string; destination: string; rw: boolean }[];
  networks: { name: string; ip: string }[]; ports: Record<string, { HostIp: string; HostPort: string }[] | null>;
  cmd: string[] | null; entrypoint: string[] | null; self?: boolean;
}

export default function ContainerPage() {
  const params = useParams();
  const id = params.id!;
  const tab = (params['*'] ?? '').split('/')[0] || 'logs';
  const path = `/api/containers/${id}`;
  const { data: c, reload, error } = useApi<Detail>(path);
  useLive(() => reload(), (e) => e.type === 'container' && !!e.id && id.startsWith(e.id.slice(0, 12)));
  const { can, me } = useAuth();
  const shell = can('operator') && !!me?.user.shellAccess;
  const toast = useToast();
  const project = c?.labels['com.docker.compose.project'];
  const act = async (a: string) => {
    try { await api.post(`${path}/actions/${a}`); toast.ok(`${c?.name}: ${a}`); reload(); revalidate('/api/stacks').catch(() => {}); } catch (e) { toast.error(e); }
  };
  if (error) return <div className="page"><div className="error-box">{error.message}</div></div>;
  const state = c ? containerState({ state: c.state.Status, health: c.state.Health?.Status }) : 'unknown';

  return (
    <div className="page">
      <BackButton to={project ? `/docker/stacks/${project}` : '/docker'} label={project ? project : 'Stacks'} />
      <div className="page-head">
        <div className="grow">
          <div className="label">{project ? <>Container in <Link className="port" to={`/docker/stacks/${project}`}>{project}</Link></> : 'Container'}</div>
          <h1 className="row" style={{ gap: 14 }}><Dot state={state} />{c?.name ?? <span className="sk title" style={{ width: 200 }} />}</h1>
          <p className="mono dim" style={{ fontSize: 12 }}>{c ? `${c.state.Status}${c.state.Health ? ` · ${c.state.Health.Status}` : ''} · ${c.image}` : ' '}</p>
        </div>
        {can('operator') && c && (
          <div className="btn-group">
            {c.state.Running
              ? (c.self ? null : <><AsyncButton onClick={() => act('stop')}><Square />Stop</AsyncButton><AsyncButton onClick={() => act(c.state.Paused ? 'unpause' : 'pause')}><Pause />{c.state.Paused ? 'Resume' : 'Pause'}</AsyncButton></>)
              : <AsyncButton onClick={() => act('start')}><Play />Start</AsyncButton>}
            <AsyncButton onClick={() => act('restart')}><RotateCw />Restart</AsyncButton>
          </div>
        )}
      </div>
      <div className="tabs">
        <NavLink to={`/docker/containers/${id}`} end className={tab === 'logs' ? 'active' : ''}><ScrollText />Logs</NavLink>
        <NavLink to={`/docker/containers/${id}/info`} className={tab === 'info' ? 'active' : ''}><Info />Details</NavLink>
        <NavLink to={`/docker/containers/${id}/stats`} className={tab === 'stats' ? 'active' : ''}><Gauge />Usage</NavLink>
        {shell && <NavLink to={`/docker/containers/${id}/terminal`} className={tab === 'terminal' ? 'active' : ''}><SquareTerminal />Terminal</NavLink>}
      </div>
      <div key={tab} className="fade-in">
        {tab === 'logs' && <Logs src={`${path}/logs`} name={c?.name ?? id} />}
        {tab === 'info' && (c ? <InfoTab c={c} /> : <div className="card card-body"><Skeleton lines={8} /></div>)}
        {tab === 'terminal' && shell && <Suspense fallback={<div className="sk block" />}><Terminal id={id} /></Suspense>}
        {tab === 'stats' && <><StatsTab id={id} /><LimitsCard id={id} />{c && <ContainerHistory name={c.name} />}</>}
      </div>
    </div>
  );
}

function InfoTab({ c }: { c: Detail }) {
  const ports = Object.entries(c.ports ?? {}).flatMap(([k, v]) => (v ?? []).map((b) => `${b.HostIp || '0.0.0.0'}:${b.HostPort} → ${k}`));
  return (
    <div className="grid cols-2">
      <div className="card card-body">
        <div className="label" style={{ marginBottom: 14 }}>Runtime</div>
        <dl className="kv">
          <dt>ID</dt><dd className="mono">{c.id.slice(0, 12)}</dd>
          <dt>Image</dt><dd className="mono">{c.image}</dd>
          <dt>Image ID</dt><dd className="mono">{c.imageId.replace('sha256:', '').slice(0, 12)}</dd>
          <dt>Created</dt><dd>{dateTime(Date.parse(c.created))}</dd>
          <dt>Started</dt><dd>{c.state.Running ? dateTime(Date.parse(c.state.StartedAt)) : `exited (${c.state.ExitCode})`}</dd>
          <dt>Restart policy</dt><dd>{c.restartPolicy?.Name || 'no'}{c.state.RestartCount ? ` · ${c.state.RestartCount} restarts` : ''}</dd>
          <dt>Command</dt><dd className="mono">{[...(c.entrypoint ?? []), ...(c.cmd ?? [])].join(' ') || '-'}</dd>
        </dl>
      </div>
      <div className="card card-body">
        <div className="label" style={{ marginBottom: 14 }}>Network</div>
        <dl className="kv">
          {c.networks.map((n) => <Fragment key={n.name}><dt>{n.name}</dt><dd className="mono">{n.ip || '-'}</dd></Fragment>)}
          <dt>Ports</dt><dd className="mono">{ports.length ? ports.map((p) => <div key={p}>{p}</div>) : '-'}</dd>
        </dl>
      </div>
      <div className="card card-body" style={{ gridColumn: '1 / -1' }}>
        <div className="label row" style={{ marginBottom: 14 }}><Layers width={13} />Mounts</div>
        {c.mounts.length ? (
          <table className="table"><tbody>{c.mounts.map((m) => (
            <tr key={m.destination}><td className="mono">{m.destination}</td><td className="mono dim">{m.source}</td><td><span className="pill">{m.type}</span> <span className="pill">{m.rw ? 'rw' : 'ro'}</span></td></tr>
          ))}</tbody></table>
        ) : <span className="dim">No mounts</span>}
      </div>
    </div>
  );
}

function StatsTab({ id }: { id: string }) {
  const { data } = useApi<{ cpu: number; memory: { used: number; limit: number }; network: { rx: number; tx: number } }>(`/api/containers/${id}/stats`, { interval: 3000 });
  // restarts the bar on every update, so it shows when the next one comes
  const [n, setN] = useState(0);
  useEffect(() => setN((x) => x + 1), [data]);
  if (!data) return <div className="grid cols-3">{[0, 1, 2].map((i) => <div key={i} className="sk block" />)}</div>;
  const memPct = data.memory.limit ? (data.memory.used / data.memory.limit) * 100 : 0;
  return (
    <>
    <div className="row dim" style={{ gap: 8, fontSize: 11.5, margin: '0 0 10px 2px' }}><span className="tick"><i key={n} style={{ animationDuration: '3s' }} /></span>Live, refreshes every 3 s</div>
    <div className="grid cols-3 stagger">
      <div className="card card-body"><div className="label">CPU</div><div className="stat" style={{ marginTop: 10 }}><b>{data.cpu.toFixed(1)}%</b></div><div className="meter" style={{ gridTemplateColumns: '1fr', marginTop: 12 }}><div className="bar"><i style={{ width: `${Math.min(100, data.cpu)}%` }} /></div></div></div>
      <div className="card card-body"><div className="label">Memory</div><div className="stat" style={{ marginTop: 10 }}><b>{bytes(data.memory.used)}</b><span>of {bytes(data.memory.limit)}</span></div><div className="meter" style={{ gridTemplateColumns: '1fr', marginTop: 12 }}><div className="bar"><i style={{ width: `${memPct}%` }} /></div></div></div>
      <div className="card card-body"><div className="label">Network</div><div className="stat" style={{ marginTop: 10 }}><b>↓ {bytes(data.network.rx)}</b><span>↑ {bytes(data.network.tx)} total</span></div></div>
    </div>
    </>
  );
}

import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { asset, ccd, explorerTx, opt, tag } from '../lib/api';
import { STAGE_LABEL, buckets, clock, durationMs, short, span, type Level, type RailEvent, type RailReport } from '../lib/rail';
import { useRail } from './data';
import { SEAL_LEFT, SEAL_RIGHT, SEAL_TURN } from '../components/Mark';
import type { LayerKey } from './scene/railScene';

const AGENT_LABEL: Record<number, string> = { 1658: 'hunter', 1681: 'triage', 1682: 'junk' };

/** A titled instrument panel. */
export function Panel({ title, right, children, className = '' }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`relative flex min-w-0 flex-col ${className}`}>
      <header className="flex items-center justify-between gap-3 px-4 pt-3 pb-2">
        <h2 className="cap flex items-center gap-2 text-ink-2">
          <span className="text-faint">+</span>
          {title}
        </h2>
        {right}
      </header>
      <div className="min-h-0 flex-1 px-4 pb-3">{children}</div>
    </section>
  );
}

/* ---------- report inspector ---------- */

type Cell = 'done' | 'now' | 'hot' | 'skip' | 'todo';

function cells(r: RailReport): { label: string; state: Cell }[] {
  const o = r.record.onchain;
  const has = {
    stake: !!opt(o.stake_tx),
    deliver: !!opt(o.delivery),
    verdict: !!opt(o.verdict),
    appeal: !!opt(o.appeal),
    settle: !!opt(o.outcome),
  };
  const steps: [string, boolean][] = [
    ['CMT', true],
    ['STK', has.stake],
    ['DLV', has.deliver],
    ['VRD', has.verdict],
    ['APL', has.appeal],
    ['STL', has.settle],
  ];
  let current = steps.findIndex(([, d], i) => !d && !(i === 4 && has.settle));
  return steps.map(([label, done], i) => {
    if (i === 4 && !done && has.settle) return { label, state: 'skip' };
    if ((i === 4 || i === 5) && r.overturned) return { label, state: 'hot' };
    if (i === 5 && r.forfeited) return { label, state: 'hot' };
    if (done) return { label, state: 'done' };
    if (i === current) {
      current = -1;
      return { label, state: 'now' };
    }
    return { label, state: 'todo' };
  });
}

const STEP_NAME: Record<string, string> = { CMT: 'Commit', STK: 'Stake', DLV: 'Deliver', VRD: 'Verdict', APL: 'Appeal', STL: 'Settle' };

/** One stage as a small seal: closed once passed, parted and lit while current, outlined while ahead. */
function StageSeal({ state, x, y }: { state: Cell; x: number; y: number }) {
  const gap = state === 'now' ? 1.6 : 0;
  const [l, r] =
    state === 'done' ? ['rgb(235 232 226 / 0.85)', 'rgb(235 232 226 / 0.45)'] : state === 'now' ? ['#ebe8e2', '#ff5a1f'] : state === 'hot' ? ['rgb(255 90 31 / 0.65)', '#ff5a1f'] : [undefined, undefined];
  return (
    <g transform={`translate(${x - 11} ${y - 11}) scale(${22 / 32})`}>
      {l ? (
        <g transform={SEAL_TURN}>
          <path d={SEAL_LEFT} fill={l} transform={`translate(${-gap} 0)`} />
          <path d={SEAL_RIGHT} fill={r} transform={`translate(${gap} 0)`} />
        </g>
      ) : (
        <circle cx="16" cy="16" r="12" fill="none" stroke="rgb(235 232 226 / 0.35)" strokeWidth="1.6" strokeDasharray={state === 'skip' ? '3 3' : undefined} />
      )}
      {state === 'now' && <circle cx="16" cy="16" r="15.5" fill="none" stroke="#ff5a1f" strokeWidth="1.2" className="motion-safe:animate-ping" style={{ transformOrigin: '16px 16px' }} />}
    </g>
  );
}

/** The report's six stages as a rail of seals. */
function Blueprint({ r }: { r: RailReport }) {
  const cs = cells(r);
  const W = 400;
  const x = (i: number) => 26 + (i * (W - 52)) / (cs.length - 1);
  const reached = Math.max(0, ...cs.map((c, i) => (c.state === 'done' || c.state === 'hot' || c.state === 'now' ? i : 0)));
  return (
    <svg viewBox={`0 0 ${W} 62`} className="h-auto w-full" role="img" aria-label={`Stages: ${cs.map((c) => `${STEP_NAME[c.label]} ${c.state}`).join(', ')}`}>
      <line x1={x(0)} x2={x(cs.length - 1)} y1={20} y2={20} stroke="rgb(235 232 226 / 0.18)" strokeDasharray="3 4" />
      <line x1={x(0)} x2={x(reached)} y1={20} y2={20} stroke="rgb(235 232 226 / 0.6)" />
      {cs.map((c, i) => (
        <g key={c.label}>
          <StageSeal state={c.state} x={x(i)} y={20} />
          <text x={x(i)} y={52} textAnchor="middle" className="font-mono text-[9px] tracking-[0.12em] uppercase" fill={c.state === 'now' || c.state === 'hot' ? '#ff5a1f' : c.state === 'done' ? 'rgb(189 184 174)' : 'rgb(93 90 84)'}>
            {STEP_NAME[c.label]}
          </text>
        </g>
      ))}
    </svg>
  );
}

function Field({ k, v, hot = false }: { k: string; v: ReactNode; hot?: boolean }) {
  return (
    <div className="contents">
      <dt className="cap self-center truncate text-muted">{k}</dt>
      <dd className={`min-w-0 truncate font-mono text-[12.5px] uppercase ${hot ? 'text-accent' : 'text-ink'}`}>{v}</dd>
    </div>
  );
}

export function Inspector({ r }: { r?: RailReport }) {
  const { scoped, select, programmeById, loading } = useRail();
  if (!r)
    return (
      <Panel title="Report inspector">
        <p className="cap py-6 text-muted">{loading ? 'Reading the chain…' : 'No report in this scope yet'}</p>
      </Panel>
    );
  const i = scoped.findIndex((x) => x.c === r.c);
  const p = programmeById.get(r.programme);
  const o = r.record.onchain;
  const v = opt<any>(o.verdict);
  const ap = opt<any>(o.appeal);
  const now = Date.now();
  const appealText = ap ? `filed ${clock(new Date(ap.filed_at).getTime())}` : r.stage === 'judged' && r.appealDue && r.appealDue > now ? `open ${span(r.appealDue - now)}` : v ? 'none' : 'not yet';
  const outcome = r.stage !== 'final' ? 'pending' : r.overturned ? 'overturned' : r.forfeited ? 'stake forfeited' : 'stake refunded';
  const bounty = r.bounty ? `${p ? asset(r.bounty.amount, p.asset) : r.bounty.amount} ${r.bounty.paid ? 'paid' : r.bounty.collateral ? 'from collateral' : r.bounty.lapsed ? 'lapsed' : 'owed'}` : 'none';
  const nav = (d: number) => {
    const next = scoped[(i + d + scoped.length) % scoped.length];
    if (next) select(next.c);
  };
  return (
    <Panel
      title="Report inspector"
      right={
        <span className="flex items-center gap-1">
          <button type="button" aria-label="Previous report" onClick={() => nav(-1)} className="grid size-6 place-items-center border border-line-2 text-ink-2 hover:text-ink">
            <ChevronLeft size={14} />
          </button>
          <span className="cap px-1 text-faint tabular-nums">
            {i + 1}/{scoped.length}
          </span>
          <button type="button" aria-label="Next report" onClick={() => nav(1)} className="grid size-6 place-items-center border border-line-2 text-ink-2 hover:text-ink">
            <ChevronRight size={14} />
          </button>
          <Link to={`/report/${r.c}`} className="cap ml-2 inline-flex items-center gap-1 text-accent hover:underline">
            Open <ArrowUpRight size={13} />
          </Link>
        </span>
      }
    >
      <Blueprint r={r} />
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Field k="Report" v={short(r.c, 8, 4)} />
        <Field k="Stage" v={STAGE_LABEL[r.stage]} hot={r.stage !== 'final'} />
        <Field k="Programme" v={`${r.programme}${p ? ` · ${p.asset}` : ''}`} />
        <Field k="Appeal" v={appealText} hot={r.stage === 'judged' || !!ap} />
        <Field k="Agent" v={`${r.agent} · ${AGENT_LABEL[r.agent] ?? 'agent'}`} />
        <Field k="Outcome" v={outcome} hot={r.overturned || r.forfeited} />
        <Field k="Stake" v={p ? asset(p.stake, p.asset) : '-'} />
        <Field k="Bounty" v={bounty} hot={!!r.bounty && !r.bounty.paid && !r.bounty.collateral && !r.bounty.lapsed} />
        <Field k="Verdict" v={r.finalVerdict ?? 'pending'} hot={r.overturned || r.finalVerdict === 'Junk'} />
        <Field k="Bond" v={v ? ccd(v.bond) : '-'} />
      </dl>
    </Panel>
  );
}

/* ---------- queue ---------- */

/** A report in the queue as a small seal: parted and lit while open, closed once settled. */
function Boat({ state }: { state: 'open' | 'settled' | 'hot' }) {
  const [l, r] = state === 'open' ? ['#ebe8e2', '#ff5a1f'] : state === 'hot' ? ['rgb(255 90 31 / 0.6)', '#ff5a1f'] : ['rgb(235 232 226 / 0.55)', 'rgb(235 232 226 / 0.25)'];
  const gap = state === 'open' ? 1.4 : 0;
  return (
    <svg viewBox="0 0 32 32" className="size-[13px] shrink-0" aria-hidden="true">
      <g transform={SEAL_TURN}>
        <path d={SEAL_LEFT} fill={l} transform={`translate(${-gap} 0)`} />
        <path d={SEAL_RIGHT} fill={r} transform={`translate(${gap} 0)`} />
      </g>
    </svg>
  );
}

function Sparkline({ values, labels }: { values: number[]; labels: [string, string, string] }) {
  const max = Math.max(1, ...values);
  const W = 300;
  const H = 54;
  const step = W / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => [i * step, H - 4 - (v / max) * (H - 10)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const split = Math.floor(values.length * 0.82);
  const tail = pts.slice(split).map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[54px] w-full" role="img" aria-label="Events over time">
        <defs>
          <pattern id="spark-dots" width="3" height="3" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.6" fill="rgb(235 232 226 / 0.35)" />
          </pattern>
        </defs>
        <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="url(#spark-dots)" />
        <path d={line} fill="none" stroke="rgb(235 232 226 / 0.75)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={tail} fill="none" stroke="#ff5a1f" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
        {last && <circle cx={last[0]} cy={last[1]} r="2.2" fill="#ff5a1f" />}
      </svg>
      <div className="mt-1 flex justify-between font-mono text-[9.5px] tracking-wider text-faint uppercase">
        <span>{labels[0]}</span>
        <span>{labels[1]}</span>
        <span>{labels[2]}</span>
      </div>
    </div>
  );
}

export function Queue() {
  const { scoped, events } = useRail();
  const now = Date.now();
  const count = (f: (r: RailReport) => boolean) => scoped.filter(f).length;
  const nums: [string, number, string][] = [
    ['Triage', count((r) => r.stage === 'commit' || r.stage === 'staked'), 'RPT'],
    ['Appeal', count((r) => r.stage === 'judged'), 'RPT'],
    ['Arbiter', count((r) => r.stage === 'appealed'), 'RPT'],
    ['Settled', count((r) => r.stage === 'final'), 'RPT'],
  ];
  const recent = count((r) => now - r.committedAt < 86_400_000);
  const row = [...scoped].sort((a, b) => a.committedAt - b.committedAt).slice(-22);
  const spark = useMemo(() => {
    const times = events.map((e) => e.at);
    const from = times.length ? Math.min(...times) : now - 86_400_000;
    return { values: buckets(events, from, now, 40), from };
  }, [events, now]);
  const overturned = count((r) => r.overturned);
  return (
    <Panel title="Rail queue" right={<span className="cap text-faint">{scoped.length} reports</span>}>
      <div className="grid grid-cols-4 gap-2">
        {nums.map(([label, n, unit]) => (
          <div key={label} className="min-w-0">
            <div className="flex items-start gap-1">
              <span className="font-mono text-[34px] leading-none font-light tabular-nums">{n}</span>
              <span className="mt-0.5 font-mono text-[9px] tracking-wider text-faint">{unit}</span>
            </div>
            <div className="mt-1.5 border-t border-line-2 pt-1 cap text-muted">{label}</div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-[5px] overflow-hidden">
        {row.map((r) => (
          <Boat key={r.c} state={r.stage !== 'final' ? 'open' : r.overturned || r.forfeited ? 'hot' : 'settled'} />
        ))}
        <span className="ml-1 h-4 w-2 shrink-0 border-y border-r border-ink-2" />
        <span className="cap shrink-0 text-faint">now</span>
      </div>
      <div className="mt-2 flex items-center justify-between font-mono text-[10.5px] tracking-wider uppercase">
        <span className="flex items-center gap-1.5 text-ink-2">
          <span className="h-3 w-0.5 bg-ink-2" /> {recent} in 24h
        </span>
        <span className="flex items-center gap-1.5 text-accent">
          <span className="h-3 w-0.5 bg-accent" /> {overturned} overturned
        </span>
      </div>
      <div className="mt-2">
        <Sparkline values={spark.values} labels={[clock(spark.from, true), 'events', 'now']} />
      </div>
    </Panel>
  );
}

/* ---------- event feed ---------- */

const LEVEL_TAG: Record<Level, string> = { hot: 'border-accent text-accent', warn: 'border-warn/70 text-warn', info: 'border-line-2 text-muted', ok: 'border-pos/60 text-pos' };
const KIND_TAG: Record<string, string> = { commit: 'CMT', stake: 'STK', deliver: 'DLV', verdict: 'VRD', appeal: 'APL', overturn: 'OVR', upheld: 'UPH', expired: 'EXP', refund: 'STL', forfeit: 'FFT', bounty: 'PAY' };

/** The report's life as a signal: a ring-down at each event, the appeal window shaded. */
function Signal({ r, events }: { r?: RailReport; events: RailEvent[] }) {
  if (!r) return <div className="h-11" />;
  const own = events.filter((e) => e.c === r.c).sort((a, b) => a.at - b.at);
  const t0 = r.committedAt;
  const t1 = Math.max(r.finalizedAt ?? Date.now(), ...own.map((e) => e.at)) + 1;
  const W = 300;
  const H = 40;
  const x = (t: number) => ((t - t0) / (t1 - t0)) * (W - 8) + 4;
  const v = opt<any>(r.record.onchain.verdict);
  const winA = v ? new Date(v.posted_at).getTime() : undefined;
  const winB = r.appealDue;
  let d = `M0 ${H / 2}`;
  for (let i = 0; i <= W; i += 1.5) {
    let amp = 0;
    for (const e of own) {
      const dx = i - x(e.at);
      if (dx >= 0 && dx < 26) amp += (e.level === 'hot' ? 16 : e.level === 'warn' ? 12 : 9) * Math.exp(-dx / 7);
    }
    const s = Math.sin(i * 2.3) * Math.min(amp, H / 2 - 2);
    d += ` L${i} ${(H / 2 + s).toFixed(1)}`;
  }
  return (
    <div>
      <div className="mb-1 flex items-center justify-between font-mono text-[10px] tracking-wider uppercase">
        <span className="flex items-center gap-1.5 text-ink-2">
          <span className="h-3 w-0.5 bg-ink-2" /> Timeline · {short(r.c, 6, 0)}
        </span>
        <span className="flex items-center gap-1.5 text-accent">
          <span className="h-3 w-0.5 bg-accent" /> {winA && winB ? `window ${span(winB - winA)}` : `${own.length} events`}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-10 w-full" role="img" aria-label={`${own.length} events from commit to ${r.stage === 'final' ? 'settlement' : 'now'}`}>
        {winA && winB && <rect x={x(winA)} y={2} width={Math.max(2, x(Math.min(winB, t1)) - x(winA))} height={H - 4} fill="rgb(255 90 31 / 0.14)" stroke="#ff5a1f" strokeDasharray="2 2" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />}
        <path d={d} fill="none" stroke="rgb(235 232 226 / 0.8)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export function Feed() {
  const { events, alerts, select, selected, scoped, loading } = useRail();
  const r = scoped.find((x) => x.c === selected);
  const list = events.slice(0, 40);
  return (
    <Panel title="Event feed" right={<span className="cap text-faint">{alerts.length} open · {events.length} events</span>}>
      <Signal r={r} events={events} />
      <ul className="thin-scroll mt-2 max-h-[148px] overflow-y-auto pr-1">
        {list.map((e, i) => (
          <li key={`${e.c}-${e.kind}-${i}`}>
            <button
              type="button"
              onClick={() => select(e.c)}
              className={`grid w-full grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-2 border-b border-line px-1.5 py-1.5 text-left hover:bg-white/[0.04] ${e.level === 'hot' ? 'bg-gradient-to-r from-accent/25 via-accent/[0.08] to-transparent' : ''} ${e.c === selected ? 'outline outline-1 -outline-offset-1 outline-white/15' : ''}`}
            >
              <span className="font-mono text-[10.5px] text-faint tabular-nums">{clock(e.at)}</span>
              <span className="min-w-0">
                <span className="block truncate font-mono text-[12px] tracking-wide text-ink uppercase">{e.title}</span>
                <span className="block truncate font-mono text-[10.5px] text-muted uppercase">
                  {short(e.c, 6, 0)} · {e.detail}
                </span>
              </span>
              <span className={`border px-1 py-[1px] font-mono text-[9px] tracking-wider ${LEVEL_TAG[e.level]}`}>{KIND_TAG[e.kind]}</span>
            </button>
          </li>
        ))}
        {!list.length && <li className="cap py-4 text-muted">{loading ? 'Reading the chain…' : 'No events in this scope'}</li>}
      </ul>
    </Panel>
  );
}

/* ---------- sidebar: layers and timing ---------- */

const LAYERS: [LayerKey, string][] = [
  ['open', 'Open reports'],
  ['settled', 'Anchorage'],
  ['overturned', 'Overturned'],
  ['forfeit', 'Forfeited'],
  ['gates', 'Gate labels'],
];

export function Layers() {
  const { layers, setLayer } = useRail();
  return (
    <fieldset>
      <legend className="cap mb-2 text-muted">Layers</legend>
      <ul className="space-y-1.5">
        {LAYERS.map(([k, label]) => (
          <li key={k}>
            <label className="flex cursor-pointer items-center gap-2.5 font-mono text-[11.5px] tracking-wide text-ink-2 uppercase hover:text-ink">
              <input type="checkbox" className="peer sr-only" checked={layers[k]} onChange={(e) => setLayer(k, e.target.checked)} />
              <span className="grid size-[15px] place-items-center border border-line-2 peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-accent">
                {layers[k] && (
                  <svg viewBox="0 0 12 12" className="size-2.5" aria-hidden="true">
                    <path d="M2.5 6.2 5 8.6 9.6 3.6" fill="none" stroke="#000" strokeWidth="1.8" />
                  </svg>
                )}
              </span>
              {label}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export function Timing() {
  const { scoped, selected, programmeById, events } = useRail();
  const r = scoped.find((x) => x.c === selected);
  if (!r) return null;
  const paidAt = events.find((e) => e.c === r.c && e.kind === 'bounty')?.at;
  const p = programmeById.get(r.programme);
  const o = r.record.onchain;
  const v = opt<any>(o.verdict);
  const ap = opt<any>(o.appeal);
  const now = Date.now();
  const t = (x: any) => (x ? new Date(x).getTime() : undefined);
  const verdictAt = t(v?.posted_at);
  const appealAt = t(ap?.filed_at);
  const finalAt = r.finalizedAt;
  const paid = r.record.onchain && opt<any>(opt<any>(o.outcome)?.bounty);
  const w = p?.windows ?? {};
  const pct = (used: number | undefined, win: number | undefined) => (used === undefined || !win ? undefined : Math.max(0, used / win));
  const bars: { key: string; label: string; value?: number; open: boolean }[] = [
    { key: 'A', label: 'Triage', value: pct((verdictAt ?? now) - r.committedAt, durationMs(w.triage)), open: !verdictAt },
    { key: 'B', label: 'Appeal', value: verdictAt ? pct((appealAt ?? (r.stage === 'judged' ? now : finalAt ?? now)) - verdictAt, durationMs(w.appeal)) : undefined, open: r.stage === 'judged' },
    { key: 'C', label: 'Arbiter', value: appealAt ? pct((r.overturned || finalAt ? finalAt! : now) - appealAt, durationMs(w.resolution)) : undefined, open: r.stage === 'appealed' },
    { key: 'D', label: 'Payout', value: paid && finalAt ? pct((paidAt ?? now) - finalAt, durationMs(w.payout)) : undefined, open: !!paid && !opt(paid.settled_tx) },
  ];
  const gates: [string, string, number | undefined][] = [
    ['S-gate', 'Commit', r.committedAt],
    ['Narrows', 'Verdict', verdictAt],
    ['N-gate', 'Settled', finalAt],
  ];
  const stageIndex = ['commit', 'staked', 'judged', 'appealed', 'final'].indexOf(r.stage);
  const W = 220;
  const H = 96;
  const col = W / bars.length;
  const y = (f: number | undefined) => (f === undefined ? H - 6 : H - 6 - Math.min(f, 1) * (H - 18));
  const path = bars.map((b, i) => `${i ? 'L' : 'M'}${i * col} ${y(b.value)} L${(i + 1) * col} ${y(b.value)}`).join(' ');
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="cap text-muted">Report in focus</span>
        <span className={`px-1 py-px font-mono text-[9px] tracking-wider uppercase ${r.stage === 'final' ? 'bg-line-2 text-ink' : 'bg-accent text-black'}`}>{r.stage === 'final' ? 'settled' : 'open'}</span>
      </div>
      <div className="flex items-center gap-2.5">
        <svg viewBox="0 0 32 32" className="size-7 shrink-0" aria-hidden="true">
          <g transform={SEAL_TURN}>
            <path d={SEAL_LEFT} fill="#ebe8e2" transform={r.stage === 'final' ? undefined : 'translate(-1.2 0)'} />
            <path d={SEAL_RIGHT} fill={r.stage === 'final' ? 'rgb(235 232 226 / 0.45)' : '#ff5a1f'} transform={r.stage === 'final' ? undefined : 'translate(1.2 0)'} />
          </g>
        </svg>
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-[12px] text-ink">{short(r.c, 8, 4)}</div>
          <div className="truncate font-mono text-[10px] tracking-wider text-faint uppercase">
            {r.finalVerdict ?? 'no verdict yet'} · T+{span((finalAt ?? now) - r.committedAt)}
          </div>
        </div>
      </div>
      <div className="relative h-3">
        <span className="absolute top-1/2 right-0 left-0 h-px bg-line-2" />
        <span className="absolute top-1/2 left-0 h-px bg-ink" style={{ width: `${(stageIndex / 4) * 100}%` }} />
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={`absolute top-1/2 h-2 w-px -translate-y-1/2 ${i <= stageIndex ? 'bg-ink' : 'bg-faint'}`} style={{ left: `${(i / 4) * 100}%` }} />
        ))}
        <span className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-accent" style={{ left: `${(stageIndex / 4) * 100}%` }} />
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 font-mono text-[9.5px] tracking-wider text-muted uppercase">
        {gates.map(([, what, at]) => (
          <div key={what} className="contents">
            <dt>{what}</dt>
            <dd className="text-right tabular-nums text-ink-2">{at ? `T+${span(at - r.committedAt) || '0s'}` : '-'}</dd>
          </div>
        ))}
      </dl>
      <div className="relative border border-line [@media(max-height:820px)]:hidden">
        <div className="flex justify-between px-2 pt-1.5 font-mono text-[9px] tracking-wider text-faint uppercase">
          {bars.map((b) => (
            <span key={b.key}>{b.label}</span>
          ))}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[62px] w-full" role="img" aria-label={bars.map((b) => `${b.label} ${b.value === undefined ? 'not reached' : `${Math.round(b.value * 100)}% of its window`}`).join(', ')}>
          <defs>
            <pattern id="t-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="5" stroke="rgb(235 232 226 / 0.16)" strokeWidth="1" />
            </pattern>
          </defs>
          {bars.map((b, i) => (
            <g key={b.key}>
              <line x1={(i + 1) * col} y1={0} x2={(i + 1) * col} y2={H} stroke="rgb(255 255 255 / 0.06)" />
              {b.value !== undefined && <rect x={i * col} y={y(b.value)} width={col} height={H - y(b.value)} fill="url(#t-hatch)" />}
              {b.value !== undefined && (b.open || b.value >= 0.8) && <line x1={i * col} y1={y(b.value)} x2={(i + 1) * col} y2={y(b.value)} stroke="#ff5a1f" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
            </g>
          ))}
          <line x1="0" y1={y(1)} x2={W} y2={y(1)} stroke="rgb(255 90 31 / 0.5)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          <path d={path} fill="none" stroke="rgb(235 232 226 / 0.85)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="flex justify-between border-t border-line px-2 py-1 font-mono text-[9px] tracking-wider text-faint uppercase">
          <span>Share of each deadline used</span>
          <span>{r.stage === 'final' ? 'final' : 'live'}</span>
        </div>
      </div>
    </div>
  );
}

export const explorer = explorerTx;
export const verdictTag = tag;

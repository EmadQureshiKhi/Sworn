import { useState, type ReactNode } from 'react';
import { Check as CheckIcon, Copy, ExternalLink, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { tag } from '../lib/api';

/** Small plus marks on a panel's corners, as on the reference instrument panels. */
export function Corners({ className = 'text-faint' }: { className?: string }) {
  const mark = 'pointer-events-none absolute size-2.5 before:absolute before:top-1/2 before:left-0 before:h-px before:w-full before:-translate-y-1/2 before:bg-current after:absolute after:top-0 after:left-1/2 after:h-full after:w-px after:-translate-x-1/2 after:bg-current';
  return (
    <span aria-hidden="true" className={className}>
      <span className={`${mark} -top-[5px] -left-[5px]`} />
      <span className={`${mark} -top-[5px] -right-[5px]`} />
      <span className={`${mark} -bottom-[5px] -left-[5px]`} />
      <span className={`${mark} -right-[5px] -bottom-[5px]`} />
    </span>
  );
}

export function Card({ title, subtitle, right, children, className = '', bodyClass = 'px-5 py-4' }: { title?: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`relative border border-line bg-card ${className}`}>
      <Corners />
      {(title || right) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            {title && <h2 className="cap text-ink-2">{title}</h2>}
            {subtitle && <p className="mt-1 text-[13px] leading-snug text-muted">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

type Tone = 'neutral' | 'pos' | 'neg' | 'warn' | 'info' | 'seal' | 'accent';
const tones: Record<Tone, string> = {
  neutral: 'border-line-2 text-ink-2',
  pos: 'border-pos/40 bg-pos-soft text-pos',
  neg: 'border-neg/40 bg-neg-soft text-neg',
  warn: 'border-warn/40 bg-warn-soft text-warn',
  info: 'border-line-2 bg-info-soft text-info',
  seal: 'border-accent/50 bg-accent-soft text-accent-ink',
  accent: 'border-accent bg-accent text-black',
};

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] border px-1.5 py-[3px] font-mono text-[10.5px] leading-none font-medium tracking-[0.06em] uppercase ${tones[tone]}`}>{children}</span>;
}

export function Hash({ value, href, chars = 10, full = false }: { value?: string; href?: string; chars?: number; full?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-faint">none</span>;
  const shown = full || value.length <= chars * 2 + 1 ? value : `${value.slice(0, chars)}…${value.slice(-4)}`;
  return (
    <span className="inline-flex max-w-full items-center gap-1 align-middle">
      <span className="truncate font-mono text-[12.5px] text-ink-2" title={value}>
        {shown}
      </span>
      <button
        type="button"
        aria-label="Copy"
        className="rounded p-0.5 text-faint hover:text-ink"
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? <CheckIcon size={13} /> : <Copy size={13} />}
      </button>
      {href && (
        <a href={href} target="_blank" rel="noreferrer" aria-label="Open in CCDExplorer" className="rounded p-0.5 text-faint hover:text-accent">
          <ExternalLink size={13} />
        </a>
      )}
    </span>
  );
}

export function KV({ rows, stacked = false }: { rows: [ReactNode, ReactNode][]; stacked?: boolean }) {
  if (stacked)
    return (
      <dl className="space-y-3 text-[13.5px]">
        {rows.map(([k, v], i) => (
          <div key={i}>
            <dt className="cap text-muted">{k}</dt>
            <dd className="mt-0.5 min-w-0 break-words text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    );
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-[13.5px] sm:grid-cols-[minmax(110px,max-content)_minmax(0,1fr)]">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="cap pt-[3px] text-muted">{k}</dt>
          <dd className="min-w-0 break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Stat({ label, value, sub, className = '' }: { label: string; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={`relative border border-line bg-card px-4 py-3.5 ${className}`}>
      <div className="cap text-muted">{label}</div>
      <div className="mt-2 font-mono text-[26px] leading-none font-light tracking-tight tabular-nums">{value}</div>
      {sub && <div className="mt-1.5 text-[12.5px] text-muted">{sub}</div>}
    </div>
  );
}

/** A KPI tile in the style of the second reference: icon square, label, big figure, note and a change. */
export function Kpi({ icon, label, value, note, delta, className = '' }: { icon: ReactNode; label: string; value: ReactNode; note?: ReactNode; delta?: ReactNode; className?: string }) {
  return (
    <div className={`relative min-w-0 bg-card px-5 py-4 ${className}`}>
      <div className="flex items-center gap-2.5">
        <span className="grid size-7 place-items-center border border-line-2 bg-sunk text-accent">{icon}</span>
        <span className="cap text-ink-2">{label}</span>
      </div>
      <div className="mt-3 truncate font-pixel text-[34px] leading-none tracking-tight text-ink tabular-nums">{value}</div>
      <div className="mt-2.5 flex items-center justify-between gap-2 text-[12.5px]">
        <span className="truncate text-muted">{note}</span>
        {delta && <span className="shrink-0 font-mono text-accent">{delta}</span>}
      </div>
    </div>
  );
}

/** KPI tiles separated by hairlines. */
export function KpiRow({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 }) {
  return <div className={`relative mb-6 grid grid-cols-1 gap-px border border-line bg-line sm:grid-cols-2 ${cols === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>{children}</div>;
}

/** A bar drawn as a row of dots, filled in proportion; the second reference's halftone meters. */
export function DotBar({ value, max, cells = 28, tone = 'accent', label }: { value: number; max: number; cells?: number; tone?: 'accent' | 'pos' | 'ink'; label?: string }) {
  const filled = max > 0 ? Math.round((Math.min(value, max) / max) * cells) : 0;
  const on = tone === 'accent' ? 'bg-accent' : tone === 'pos' ? 'bg-pos' : 'bg-ink';
  return (
    <span className="inline-flex items-center gap-[3px]" role="img" aria-label={label ?? `${value} of ${max}`}>
      {Array.from({ length: cells }, (_, i) => (
        <span key={i} className={`size-[5px] rounded-[1px] ${i < filled ? on : 'bg-line-2'}`} />
      ))}
    </span>
  );
}

export function Loading({ label = 'Reading the chain' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-8 font-mono text-[12px] tracking-wider text-muted uppercase" role="status">
      <LoaderCircle size={14} className="animate-spin" /> {label}
    </div>
  );
}

export function ErrorNote({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <div className="flex items-start gap-2 border border-neg/30 bg-neg-soft px-4 py-3 text-[13.5px] text-neg" role="alert">
      <TriangleAlert size={16} className="mt-0.5 shrink-0" />
      <span>{error}</span>
    </div>
  );
}

export function Check({ ok, label, detail }: { ok: boolean | undefined; label: ReactNode; detail?: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 py-1.5 text-[13.5px]">
      <span className={`mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-[3px] border ${ok === undefined ? 'border-line-2 text-faint' : ok ? 'border-pos/40 bg-pos-soft text-pos' : 'border-neg/40 bg-neg-soft text-neg'}`}>
        {ok === undefined ? <LoaderCircle size={11} className="animate-spin" /> : ok ? <CheckIcon size={12} strokeWidth={3} /> : <X size={12} strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span>{label}</span>
        {detail && <span className="block text-[12.5px] text-muted">{detail}</span>}
      </span>
    </li>
  );
}

export function VerdictPill({ verdict }: { verdict: any }) {
  const t = tag(verdict);
  if (!t) return <Pill>Pending</Pill>;
  if (t === 'Valid') return <Pill tone="pos">Valid · S{verdict.Valid?.severity}</Pill>;
  if (t === 'Duplicate') return <Pill tone="info">Duplicate</Pill>;
  if (t === 'Junk') return <Pill tone="neg">Junk</Pill>;
  if (t === 'HonestMistake') return <Pill tone="warn">Honest mistake</Pill>;
  return <Pill>{t}</Pill>;
}

const STATUS_TONE: Record<string, Tone> = { Committed: 'neutral', Staked: 'info', Judged: 'seal', Appealed: 'seal', Final: 'neutral' };
const STATUS_TEXT: Record<string, string> = { Committed: 'Committed', Staked: 'In triage', Judged: 'Appeal window', Appealed: 'With arbiter', Final: 'Settled' };
export function StatusPill({ status }: { status: any }) {
  const t = tag(status);
  return <Pill tone={STATUS_TONE[t] ?? 'neutral'}>{STATUS_TEXT[t] ?? (t || 'Unknown')}</Pill>;
}

export function PageTitle({ eyebrow, title, children, right }: { eyebrow?: ReactNode; title: ReactNode; children?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="cap mb-2 text-muted">{eyebrow}</div>}
        <h1 className="font-pixel text-[30px] leading-[1.05] tracking-tight text-ink sm:text-[38px]">{title}</h1>
        {children && <div className="mt-3 max-w-3xl text-[14.5px] leading-relaxed text-ink-2">{children}</div>}
      </div>
      {right}
    </div>
  );
}

export function Button({ children, onClick, disabled, tone = 'primary', type = 'button', className = '' }: { children: ReactNode; onClick?: () => void; disabled?: boolean; tone?: 'primary' | 'secondary' | 'ghost'; type?: 'button' | 'submit'; className?: string }) {
  const look =
    tone === 'primary'
      ? 'bg-accent text-black hover:bg-accent-2'
      : tone === 'secondary'
        ? 'border border-line-2 bg-card text-ink hover:border-ink-2'
        : 'text-ink-2 hover:text-ink';
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`inline-flex items-center justify-center gap-1.5 rounded-[3px] px-3 py-1.5 font-mono text-[12px] font-medium tracking-[0.06em] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${look} ${className}`}>
      {children}
    </button>
  );
}

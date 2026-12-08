import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Bot, ChevronDown, Landmark, LayoutDashboard, Menu, PanelLeftClose, PanelLeftOpen, Radar, ReceiptText, ScrollText, Search as SearchIcon, ShieldCheck, Wallet, X, type LucideIcon } from 'lucide-react';
import { Mark } from '../components/Mark';
import { WalletButton } from '../components/WalletButton';
import { DotBar } from '../components/ui';
import { ccd, explorerInstance } from '../lib/api';
import { clock, short, span } from '../lib/rail';
import { useWallet } from '../lib/useWallet';
import { RailDataProvider, useRail } from './data';
import { Layers, Timing } from './panels';

const NAV: [string, string, LucideIcon][] = [
  ['/app', 'Overview', LayoutDashboard],
  ['/rail', 'Rail', Radar],
  ['/reports', 'Reports', ScrollText],
  ['/programmes', 'Programmes', Landmark],
  ['/agents', 'Agents', Bot],
  ['/ledger', 'Ledger', ReceiptText],
  ['/verify', 'Verify', ShieldCheck],
  ['/account', 'Account', Wallet],
];

/** Whether a nav entry is the current page, including the detail pages under Reports and Programmes. */
const current = (to: string, pathname: string) => pathname === to || (to === '/reports' && pathname.startsWith('/report/')) || (to === '/programmes' && pathname.startsWith('/programme/'));

const SECTION: Record<string, string> = { app: 'Overview', rail: 'Rail', reports: 'Reports', report: 'Reports', programmes: 'Programmes', programme: 'Programmes', agents: 'Agents', ledger: 'Ledger', verify: 'Verify', account: 'Account' };

function useUtc() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now.toISOString().slice(11, 19);
}

function ScopeSelect() {
  const { programmes, scope, setScope } = useRail();
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">Programme</span>
      <select
        value={String(scope)}
        onChange={(e) => setScope(e.target.value === 'all' ? 'all' : Number(e.target.value))}
        className="appearance-none bg-transparent py-1 pr-5 font-mono text-[13px] text-ink outline-none hover:text-accent"
      >
        <option value="all">All programmes</option>
        {[...programmes].reverse().map((p) => (
          <option key={p.id} value={String(p.id)}>
            Programme {p.id} · {p.asset}
          </option>
        ))}
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute right-0 text-faint" />
    </label>
  );
}

function Search() {
  const { reports, select } = useRail();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const term = q.trim().toLowerCase();
  const hits = useMemo(() => (term.length >= 3 && /^[0-9a-f]+$/.test(term) ? reports.filter((r) => r.c.startsWith(term)).slice(0, 6) : []), [reports, term]);
  const go = () => {
    if (hits[0]) {
      select(hits[0].c);
      navigate(`/report/${hits[0].c}`);
    } else if (/^[0-9a-f]{64}$/.test(term)) navigate(`/verify?tx=${term}`);
    else return;
    setQ('');
    setOpen(false);
  };
  return (
    <form
      className="relative"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <label className="flex h-8 w-[min(260px,22vw)] items-center gap-2 border border-line-2 bg-[#0c0c0c] px-2.5 focus-within:border-ink-2">
        <SearchIcon size={14} className="shrink-0 text-faint" />
        <span className="sr-only">Search a report commitment or a transaction hash</span>
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="SEARCH REPORT OR TX…"
          className="min-w-0 flex-1 bg-transparent font-mono text-[12px] tracking-wide text-ink outline-none placeholder:text-faint"
          spellCheck={false}
        />
      </label>
      {open && hits.length > 0 && (
        <ul className="absolute top-9 right-0 left-0 z-30 border border-line-2 bg-[#0c0c0c] py-1 shadow-2xl">
          {hits.map((r) => (
            <li key={r.c}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  select(r.c);
                  navigate(`/report/${r.c}`);
                  setQ('');
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left font-mono text-[12px] hover:bg-white/5"
              >
                <span className="text-ink">{short(r.c, 10, 4)}</span>
                <span className="cap text-faint">P{r.programme}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

function Alerts() {
  const { alerts, select } = useRail();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const now = Date.now();
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`inline-flex h-8 items-center gap-2 px-3 font-mono text-[12px] tracking-[0.08em] uppercase transition-colors ${alerts.length ? 'bg-accent text-black hover:bg-accent-2' : 'border border-line-2 text-ink-2 hover:text-ink'}`}
      >
        <Bell size={14} />
        <span className="hidden sm:inline">Alerts</span> · {alerts.length}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-[min(340px,calc(100vw-24px))] border border-line-2 bg-[#0c0c0c] shadow-2xl">
          <div className="cap border-b border-line px-3 py-2 text-muted">Waiting on someone</div>
          {!alerts.length && <p className="px-3 py-4 text-[13px] text-muted">Nothing is open in this scope. Every report has settled.</p>}
          <ul className="thin-scroll max-h-80 overflow-y-auto">
            {alerts.map((a) => (
              <li key={`${a.c}-${a.title}`}>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    select(a.c);
                    setOpen(false);
                    navigate('/rail');
                  }}
                  className={`block w-full border-b border-line px-3 py-2.5 text-left hover:bg-white/5 ${a.level === 'hot' ? 'bg-gradient-to-r from-accent/20 to-transparent' : ''}`}
                >
                  <span className="flex items-center justify-between gap-2 font-mono text-[12px] tracking-wide uppercase">
                    <span className={a.level === 'hot' || a.level === 'warn' ? 'text-accent' : 'text-ink'}>{a.title}</span>
                    {a.due && <span className="text-faint tabular-nums">{a.due > now ? `${span(a.due - now)} left` : 'due'}</span>}
                  </span>
                  <span className="mt-0.5 block font-mono text-[10.5px] tracking-wide text-muted uppercase">
                    {short(a.c, 8, 4)} · programme {a.programme} · {a.detail}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { latency, health, healthError } = useRail();
  const { pathname } = useLocation();
  const utc = useUtc();
  const section = SECTION[pathname.split('/')[1] ?? ''] ?? 'Overview';
  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center gap-3 border-b border-line bg-[#0a0a0a] px-3 sm:px-4">
      <button type="button" onClick={onMenu} className="grid size-8 place-items-center border border-line-2 text-ink-2 lg:hidden" aria-label="Open navigation">
        <Menu size={16} />
      </button>
      <Link to="/" className="group flex items-center gap-1.5 text-ink" aria-label="Sworn home">
        <Mark size={24} />
        <span className="hidden text-[18px] leading-none font-medium tracking-[-0.02em] sm:inline">Sworn</span>
      </Link>
      <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1.5 font-mono text-[13px] text-muted md:flex">
        <span className="text-faint">/</span>
        <span>{section}</span>
        <span className="text-faint">/</span>
        <ScopeSelect />
      </nav>
      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        <span className="hidden font-mono text-[12px] text-ink-2 tabular-nums xl:inline">{utc} UTC</span>
        <span className="hidden items-center gap-1.5 font-mono text-[12px] text-ink-2 xl:inline-flex" title={health?.contract ? `Sworn service, contract <${health.contract.index},${health.contract.subindex}>` : undefined}>
          <span className={`size-1.5 rounded-full ${healthError ? 'bg-neg' : health ? 'bg-pos' : 'bg-faint'}`} />
          Latency: {latency !== undefined ? `${latency}ms` : '…'}
        </span>
        <span className="hidden md:block">
          <Search />
        </span>
        <Alerts />
        <WalletButton compact />
      </div>
    </header>
  );
}

function Contract() {
  const { health } = useRail();
  const sol = health?.solvency;
  if (!sol) return null;
  const balance = BigInt(sol.balance);
  const owed = BigInt(sol.total_reserve) + BigInt(sol.total_locked) + BigInt(sol.held_fees);
  const ok = balance === owed;
  return (
    <div className="border border-line bg-[#0c0c0c] p-3">
      <div className="flex items-center justify-between">
        <span className="cap text-muted">Contract</span>
        {health?.contract && (
          <a className="cap text-faint hover:text-accent" href={explorerInstance(health.contract.index)} target="_blank" rel="noreferrer">
            &lt;{health.contract.index},{health.contract.subindex}&gt;
          </a>
        )}
      </div>
      <div className="mt-2 font-mono text-[15px] text-ink tabular-nums">{ccd(sol.balance)}</div>
      <div className="mt-2">
        <DotBar value={Number(BigInt(sol.total_locked))} max={Number(balance) || 1} cells={24} label="Share of the balance locked behind verdicts" />
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[10px] tracking-wider text-faint uppercase">
        <span>{BigInt(sol.total_locked) === 0n ? 'nothing tied up' : `${ccd(sol.total_locked)} tied up`}</span>
        <span className={ok ? 'text-pos' : 'text-neg'}>{ok ? 'solvent' : 'mismatch'}</span>
      </div>
    </div>
  );
}

function Who() {
  const { session } = useWallet();
  return (
    <Link to="/account" className="flex items-center gap-3 border border-line bg-[#0c0c0c] p-3 hover:border-line-2">
      <span className="grid size-8 shrink-0 place-items-center border border-line-2 font-mono text-[12px] text-ink">{session ? session.account.slice(0, 2) : '··'}</span>
      <span className="min-w-0">
        <span className="block truncate font-mono text-[12px] text-ink">{session ? short(session.account, 6, 4) : 'Not connected'}</span>
        <span className="block cap truncate text-faint" title={session?.label}>{session ? (session.onTestnet ? session.label : 'wrong network') : 'Connect to act'}</span>
      </span>
    </Link>
  );
}

function NavList({ onNavigate, compact = false }: { onNavigate?: () => void; compact?: boolean }) {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Dashboard" className={compact ? 'w-full' : 'px-3'}>
      <ul className={compact ? 'flex flex-col items-center gap-1' : 'space-y-0.5'}>
        {NAV.map(([to, label, Icon]) => {
          const on = current(to, pathname);
          return (
            <li key={to} className={compact ? 'w-full' : ''}>
              <NavLink
                to={to}
                end
                onClick={onNavigate}
                title={compact ? label : undefined}
                aria-label={compact ? label : undefined}
                aria-current={on ? 'page' : undefined}
                className={
                  compact
                    ? `relative mx-auto grid size-9 place-items-center transition-colors ${on ? 'bg-white/[0.06] text-ink' : 'text-muted hover:bg-white/[0.04] hover:text-ink'}`
                    : `group relative flex items-center gap-3 px-2 py-[7px] font-mono text-[12.5px] tracking-[0.1em] uppercase transition-colors ${on ? 'bg-white/[0.05] text-ink' : 'text-muted hover:bg-white/[0.03] hover:text-ink'}`
                }
              >
                <span className={`absolute top-1/2 left-0 h-4 w-0.5 -translate-y-1/2 transition-colors ${on ? 'bg-accent' : 'bg-transparent'}`} />
                <Icon size={compact ? 17 : 15} strokeWidth={1.6} className={on ? 'text-accent' : ''} aria-hidden="true" />
                {!compact && label}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const onRail = pathname === '/rail';
  return (
    <>
      <NavList onNavigate={onNavigate} />
      <div className="mx-4 my-4 h-px bg-line" />
      {onRail ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 pb-4">
          <Layers />
          <div className="mt-auto">
            <Timing />
          </div>
        </div>
      ) : (
        <div className="mt-auto space-y-3 px-4 pb-4">
          <Contract />
          <Who />
        </div>
      )}
    </>
  );
}

function Sidebar() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('sworn.sidebar') === 'closed';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem('sworn.sidebar', c ? 'open' : 'closed');
      } catch {
        /* private mode */
      }
      return !c;
    });
  };
  if (collapsed)
    return (
      <aside className="hidden w-14 shrink-0 flex-col items-center gap-4 border-r border-line bg-[#0a0a0a] pt-3 lg:flex">
        <button type="button" onClick={toggle} aria-label="Expand the sidebar" title="Expand the sidebar" className="grid size-9 place-items-center text-accent hover:bg-white/5">
          <PanelLeftOpen size={17} />
        </button>
        <div className="h-px w-6 bg-line" />
        <NavList compact />
      </aside>
    );
  return (
    <aside className="hidden w-[264px] shrink-0 flex-col overflow-hidden border-r border-line bg-[#0a0a0a] lg:flex">
      <div className="flex items-center justify-between px-4 pt-3.5 pb-3">
        <span className="font-mono text-[17px] tracking-[0.06em] text-ink">[RAIL]</span>
        <button type="button" onClick={toggle} aria-label="Collapse the sidebar" className="grid size-7 place-items-center text-accent hover:bg-white/5">
          <PanelLeftClose size={17} />
        </button>
      </div>
      <SidebarBody />
    </aside>
  );
}

function Drawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
      <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-black/70" onClick={onClose} />
      <aside className="thin-scroll absolute top-0 bottom-0 left-0 flex w-[min(300px,86vw)] flex-col overflow-y-auto border-r border-line bg-[#0a0a0a]">
        <div className="flex items-center justify-between px-4 pt-4 pb-4">
          <span className="font-mono text-[17px] tracking-[0.06em] text-ink">[RAIL]</span>
          <button type="button" onClick={onClose} aria-label="Close navigation" className="grid size-8 place-items-center border border-line-2 text-ink-2">
            <X size={16} />
          </button>
        </div>
        <div className="mb-4 px-4 md:hidden">
          <div className="cap mb-1.5 text-muted">Scope</div>
          <ScopeSelect />
        </div>
        <SidebarBody onNavigate={onClose} />
      </aside>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [drawer, setDrawer] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    setDrawer(false);
  }, [pathname]);
  useEffect(() => {
    document.documentElement.style.background = '#070707';
    return () => {
      document.documentElement.style.background = '';
    };
  }, []);
  return (
    <RailDataProvider>
      <div className="theme-app flex h-dvh flex-col overflow-hidden">
        <TopBar onMenu={() => setDrawer(true)} />
        <div className="flex min-h-0 flex-1">
          <Sidebar />
          <main id="main" className="relative min-w-0 flex-1 overflow-hidden">
            {children}
          </main>
        </div>
        <Drawer open={drawer} onClose={() => setDrawer(false)} />
      </div>
    </RailDataProvider>
  );
}

/** Scrollable page body for the dashboard's content pages. */
export function AppPage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    ref.current?.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div ref={ref} className="thin-scroll dot-field h-full overflow-y-auto">
      <div key={pathname} className="mx-auto max-w-[1240px] px-4 py-7 motion-safe:animate-[page-in_0.45s_cubic-bezier(.2,.7,.2,1)_both] sm:px-7 sm:py-9">
        {children}
      </div>
    </div>
  );
}

export { clock };

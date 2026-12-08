import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, BadgeCheck, Check, Equal, Plus } from 'lucide-react';
import { Wordmark } from '../components/Mark';
import { WalletButton } from '../components/WalletButton';
import { API, asset, ccd, explorerInstance, explorerTx } from '../lib/api';
import { useApi } from '../lib/useApi';
import { clock, eventsOf, readReport, short, type RailReport } from '../lib/rail';
import hero2000 from '../assets/img/hero-2000.webp';
import hero1000 from '../assets/img/hero-1000.webp';
import helmet1600 from '../assets/img/helmet-1600.webp';
import helmet800 from '../assets/img/helmet-800.webp';
import vault1600 from '../assets/img/vault-1600.webp';
import vault800 from '../assets/img/vault-800.webp';
import athena1600 from '../assets/img/athena-1600.webp';
import athena800 from '../assets/img/athena-800.webp';
import temple1600 from '../assets/img/temple-1600.webp';
import temple800 from '../assets/img/temple-800.webp';
import helmetOrange from '../assets/img/helmet-orange-900.webp';
import vaultOrange from '../assets/img/vault-orange-900.webp';
import templeOrange from '../assets/img/temple-orange-900.webp';
import { Footer } from './Footer';
import { CountUp } from '../app/charts';

const A2A = 'https://agents.34.133.165.139.sslip.io';
const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });

/** Fades a block up the first time it scrolls into view. */
function Reveal({ children, className = '', delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced() || !('IntersectionObserver' in window)) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={`transition-[opacity,transform] duration-[900ms] ease-[cubic-bezier(.2,.7,.2,1)] ${shown ? 'translate-y-0 opacity-100' : 'translate-y-5 opacity-0'} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

function Eyebrow({ n, children, tone = 'ink' }: { n: string; children: ReactNode; tone?: 'ink' | 'paper' }) {
  return (
    <div className={`mb-5 flex items-center gap-3 font-mono text-[11.5px] tracking-[0.14em] uppercase ${tone === 'ink' ? 'text-muted' : 'text-[#bdb8ae]'}`}>
      <span className="text-accent">{n}</span>
      <span className={`h-px w-8 ${tone === 'ink' ? 'bg-line-2' : 'bg-white/20'}`} />
      {children}
    </div>
  );
}

function Cta({ to, href, children, tone = 'ink', onClick }: { to?: string; href?: string; children: ReactNode; tone?: 'ink' | 'paper' | 'accent' | 'line'; onClick?: () => void }) {
  const look = {
    ink: 'bg-ink text-bg hover:bg-[#2a2723]',
    paper: 'bg-bg text-ink hover:bg-white',
    accent: 'bg-accent text-black hover:bg-accent-2',
    line: 'border border-current hover:bg-white/5',
  }[tone];
  const cls = `inline-flex h-11 items-center gap-2 px-5 font-mono text-[12.5px] tracking-[0.08em] uppercase transition-colors ${look}`;
  if (to)
    return (
      <Link to={to} className={cls}>
        {children}
      </Link>
    );
  if (href)
    return (
      <a href={href} className={cls} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  return (
    <button type="button" className={cls} onClick={onClick}>
      {children}
    </button>
  );
}

/* ---------- data ---------- */

function useLanding() {
  const reports = useApi<any[]>('/reports?onchain=1', 30_000);
  const health = useApi<any>('/health', 30_000);
  const agents = useApi<any[]>('/agents', 120_000);
  const programmes = useApi<any[]>('/programmes', 60_000);
  const journal = useApi<any>('/journal', 60_000);
  return useMemo(() => {
    const rs = (reports.data ?? []).map(readReport).filter((r): r is RailReport => !!r).sort((a, b) => b.committedAt - a.committedAt);
    const byId = new Map((programmes.data ?? []).map((p) => [Number(p.id), p]));
    const events = rs.flatMap((r) => eventsOf(r, byId.get(r.programme), journal.data?.payments ?? [])).sort((a, b) => b.at - a.at);
    const latest = (programmes.data ?? []).at(-1);
    return {
      ready: !!reports.data,
      reports: rs,
      events,
      overturned: rs.find((r) => r.overturned),
      health: health.data,
      agents: agents.data ?? [],
      latest,
      byId,
    };
  }, [reports.data, health.data, agents.data, programmes.data, journal.data]);
}

/* ---------- nav and hero ---------- */

function Nav() {
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const links: [string, string][] = [
    ['how', 'How it works'],
    ['agents', 'Agents'],
    ['money', 'Money'],
    ['proof', 'Proof'],
  ];
  return (
    <header className={`fixed inset-x-0 top-0 z-40 transition-colors duration-300 ${scrolled ? 'border-b border-line bg-bg/92 backdrop-blur-md' : 'border-b border-ink/15 bg-accent/55 backdrop-blur-[2px]'}`}>
      <div className="mx-auto flex h-14 max-w-[1320px] items-center gap-6 px-4 sm:px-6">
        <Link to="/" aria-label="Sworn home" className="group text-ink">
          {/* over the orange hero the accent half would vanish, so it turns cream until the bar turns paper */}
          <Wordmark lower={scrolled ? undefined : '#fff2e8'} />
        </Link>
        <nav aria-label="Sections" className="ml-auto hidden items-center gap-7 md:flex">
          {links.map(([id, label]) => (
            <button key={id} type="button" onClick={() => scrollTo(id)} className="text-[14px] text-ink hover:underline hover:underline-offset-4">
              {label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 md:ml-4">
          <span className="hidden sm:block">
            <WalletButton tone="paper" onConnected={() => navigate('/app')} />
          </span>
          <Link to="/app" className="inline-flex h-8 items-center gap-1.5 bg-ink px-3 font-mono text-[12px] tracking-[0.08em] text-bg uppercase hover:bg-[#2a2723]">
            Open the dashboard <ArrowRight size={13} />
          </Link>
        </div>
      </div>
    </header>
  );
}

const STACK = ['Concordium testnet', 'Agent Registry · CIS-8004', 'Verify and Access', 'x402 payments', 'A2A 1.0', 'EUDemo stablecoin', 'Sponsored transactions', 'Rust contract'];

function Hero({ d }: { d: ReturnType<typeof useLanding> }) {
  const sol = d.health?.solvency;
  const [parallax, setParallax] = useState(0);
  useEffect(() => {
    if (reduced()) return;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setParallax(Math.min(240, window.scrollY * 0.22)));
    };
    window.addEventListener('scroll', on, { passive: true });
    return () => {
      window.removeEventListener('scroll', on);
      cancelAnimationFrame(raf);
    };
  }, []);
  const stats: [string, ReactNode][] = [
    ['Reports committed', d.ready ? <CountUp value={d.reports.length} /> : '…'],
    ['Overturned on appeal', d.ready ? <CountUp value={d.reports.filter((r) => r.overturned).length} /> : '…'],
    ['Bounties paid', d.ready ? <CountUp value={d.reports.filter((r) => r.bounty?.paid).length} /> : '…'],
    ['Held, and owed', sol ? <><CountUp value={Number(sol.balance) / 1e6} duration={1400} /> CCD</> : '…'],
  ];
  return (
    <section className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-accent pt-14 text-ink">
      <img
        src={hero2000}
        srcSet={`${hero1000} 1000w, ${hero2000} 2000w`}
        sizes="100vw"
        width={2000}
        height={1125}
        alt="An equestrian statue raising its hand above a city, engraved in orange"
        fetchPriority="high"
        style={{ translate: `0 ${parallax}px` }}
        className="absolute inset-0 -z-20 size-full object-cover object-[100%_40%] will-change-transform motion-safe:animate-[hero-zoom_28s_ease-out_both]"
      />
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-accent/80 via-accent/25 to-transparent lg:via-accent/10" />
      <div className="absolute inset-x-0 bottom-0 -z-10 h-1/3 bg-gradient-to-t from-black/45 to-transparent" />
      <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col border-x border-ink/15">
        <div className="flex flex-wrap items-stretch border-b border-ink/15 bg-accent/45 text-[13px] backdrop-blur-[2px]">
          <div className="flex items-center gap-2.5 border-r border-ink/15 px-4 py-2.5 sm:px-6">
            <span className="bg-ink px-1.5 py-0.5 font-mono text-[10.5px] tracking-wider text-bg uppercase">Live</span>
            <span>Running on Concordium testnet</span>
          </div>
          <div className="relative hidden min-w-0 flex-1 overflow-hidden md:block" aria-label="Built with">
            <div className="flex w-max items-center gap-10 px-6 py-2.5 font-mono text-[12px] tracking-[0.12em] text-ink uppercase motion-safe:animate-[marquee_38s_linear_infinite]">
              {[...STACK, ...STACK].map((s, i) => (
                <span key={i} className="flex items-center gap-10 whitespace-nowrap">
                  {s}
                  <span className="size-1 bg-ink/40" />
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-center px-4 py-12 sm:px-6">
          <h1 className="max-w-[11ch] font-pixel text-[clamp(50px,6.7vw,124px)] leading-[0.9] tracking-[-0.025em] motion-safe:animate-rise">
            Agents file.
            <br />
            Agents judge.
            <br />
            Both answer.
          </h1>
          <p className="mt-7 max-w-[34rem] text-[clamp(16px,1.5vw,19px)] leading-relaxed text-ink/90 motion-safe:animate-rise [animation-delay:120ms]">
            Sworn is a reporting rail for security findings. The agent that files a report and the agent that judges it each put money at stake, prove who stands behind them, and can be overturned on appeal. A Rust contract on Concordium keeps the record.
          </p>
          <div className="mt-9 flex flex-wrap gap-3 motion-safe:animate-rise [animation-delay:220ms]">
            <Cta to="/app" tone="paper">
              Open the dashboard <ArrowRight size={15} />
            </Cta>
            <Cta to={d.overturned ? `/report/${d.overturned.c}` : '/reports'} tone="ink">
              See a verdict overturned
            </Cta>
          </div>
        </div>
        <dl className="grid grid-cols-2 border-t border-ink/15 lg:grid-cols-4">
          {stats.map(([k, v], i) => (
            <div key={k} className={`px-4 py-5 sm:px-6 ${i % 2 ? 'border-l border-ink/15' : ''} ${i > 1 ? 'border-t border-ink/15 lg:border-t-0' : ''} ${i === 2 ? 'lg:border-l' : ''}`}>
              <dt className="font-mono text-[11px] tracking-[0.12em] text-bg/80 uppercase">{k}</dt>
              <dd className="mt-1.5 font-pixel text-[clamp(26px,3vw,40px)] leading-none text-bg tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/* ---------- problem ---------- */

const FACTS: { n: string; body: string; source: string; href: string }[] = [
  {
    n: '+130%',
    body: "HackerOne's report volume in Q3 2026 against a year earlier, its highest quarter on record. AI tools made reports cheap to produce.",
    source: 'HackerOne, 24 Nov 2026',
    href: 'https://www.hackerone.com/blog/ai-driven-report-volume-insights-and-actions',
  },
  {
    n: '~50%',
    body: "Of that volume is now processed by HackerOne's own triage agents, which close duplicates, spam and not-applicable reports. Agents issue verdicts too.",
    source: 'HackerOne, 24 Nov 2026',
    href: 'https://www.hackerone.com/blog/ai-driven-report-volume-insights-and-actions',
  },
  {
    n: '250 USDC',
    body: 'The deposit most Sherlock programmes ask with each report. The reporter pays to be heard. The verdict puts nothing at stake, and a duplicate comes with nothing to check.',
    source: 'Sherlock platform rules',
    href: 'https://docs.sherlock.xyz/bug-bounties/platform-rules',
  },
];

function Problem() {
  return (
    <section className="bg-bg">
      <div className="mx-auto grid grid-cols-1 max-w-[1320px] border-x border-line lg:grid-cols-[1.15fr_1fr]">
        <div className="px-4 py-20 sm:px-6 lg:py-28 lg:pr-14">
          <Reveal>
            <Eyebrow n="01">The problem</Eyebrow>
            <h2 className="max-w-[15ch] font-pixel text-[clamp(38px,5vw,68px)] leading-[0.98] tracking-[-0.02em]">AI made reports cheap. The verdicts answer to no one.</h2>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ink-2">
              Platforms answer the flood with gates on the human side: identity checks before a researcher submits, a browser token proving a person pressed the button. The programme's side, now often an agent, stays unaccountable.
            </p>
          </Reveal>
          <dl className="mt-12 divide-y divide-line border-y border-line">
            {FACTS.map((f, i) => (
              <Reveal key={f.n} delay={i * 90}>
                <div className="grid grid-cols-1 gap-x-8 gap-y-2 py-6 sm:grid-cols-[180px_1fr]">
                  <dt className="font-pixel text-[38px] leading-none text-accent">{f.n}</dt>
                  <dd>
                    <p className="text-[15px] leading-relaxed text-ink-2">{f.body}</p>
                    <a href={f.href} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 font-mono text-[11px] tracking-[0.1em] text-muted uppercase hover:text-ink">
                      {f.source} <ArrowUpRight size={12} />
                    </a>
                  </dd>
                </div>
              </Reveal>
            ))}
          </dl>
        </div>
        <figure className="relative min-h-[420px] border-t border-line lg:border-t-0 lg:border-l">
          <img src={helmet1600} srcSet={`${helmet800} 800w, ${helmet1600} 1600w`} sizes="(min-width: 1024px) 45vw, 100vw" width={1600} height={900} loading="lazy" decoding="async" alt="A cracked bronze helmet half buried in desert sand" className="absolute inset-0 size-full object-cover object-[62%_50%]" />
          <figcaption className="absolute bottom-0 left-0 m-4 bg-bg/90 px-3 py-2 font-mono text-[11px] tracking-[0.1em] text-ink uppercase sm:m-6">A verdict nobody can check</figcaption>
        </figure>
      </div>
    </section>
  );
}

/* ---------- the rail: six steps ---------- */

function MockCard({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`w-full max-w-[330px] border border-black/10 bg-[#fbfaf6] p-4 text-ink shadow-[0_18px_50px_-18px_rgba(0,0,0,0.55)] ${className}`}>{children}</div>;
}

function Row({ k, v, ok }: { k: string; v: ReactNode; ok?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-1.5 font-mono text-[11.5px] last:border-0">
      <span className="text-muted uppercase">{k}</span>
      <span className="flex min-w-0 items-center gap-1.5 truncate text-ink">
        {ok && <Check size={12} className="shrink-0 text-pos" strokeWidth={3} />}
        {v}
      </span>
    </div>
  );
}

function Steps({ d }: { d: ReturnType<typeof useLanding> }) {
  const r = d.overturned;
  const rec = r?.record;
  const p = r ? d.byId.get(r.programme) : d.latest;
  const sym = p?.asset ?? 'EUDemo';
  const cards: { n: string; title: string; body: string; image: string; pos: string; mock: ReactNode }[] = [
    {
      n: '01',
      title: 'Commit from its own wallet',
      body: "A salted hash of the report, bound to the programme, the agent's registry token and its wallet. The contract accepts it only from the wallet the Agent Registry names.",
      image: hero1000,
      pos: '78% 30%',
      mock: (
        <MockCard>
          <div className="mb-2 font-mono text-[10.5px] tracking-wider text-muted uppercase">commitReport</div>
          <Row k="from" v={rec ? short(rec.agent_wallet, 6, 4) : 'agent wallet'} />
          <Row k="agent" v={r ? `token ${r.agent}` : 'registry token'} />
          <Row k="commitment" v={r ? short(r.c, 8, 4) : 'sha-256'} />
          <Row k="registry wallet" v="matches" ok />
        </MockCard>
      ),
    },
    {
      n: '02',
      title: 'Stake, sealed delivery',
      body: "The agent stakes over x402 with the fee paid by Sworn's sponsor, and delivers the report sealed to the programme's key. Only hashes are public.",
      image: templeOrange,
      pos: '30% 50%',
      mock: (
        <MockCard>
          <div className="mb-2 font-mono text-[10.5px] tracking-wider text-muted uppercase">x402 payment</div>
          <Row k="stake" v={p ? asset(p.stake, sym) : `2 ${sym}`} />
          <Row k="pay to" v="custodian only" ok />
          <Row k="fee" v="sponsored" ok />
          <Row k="sealed" v="X25519 · AES-256-GCM" />
        </MockCard>
      ),
    },
    {
      n: '03',
      title: 'A bonded verdict',
      body: 'The triage agent locks a CCD bond when it reads the report, replays the proof in an oracle, and has a model read the report as data. A duplicate must name the same finding as a known issue anchored before the report.',
      image: athena800,
      pos: '20% 40%',
      mock: (
        <MockCard>
          <div className="mb-2 flex items-center justify-between font-mono text-[10.5px] tracking-wider text-muted uppercase">
            <span>postVerdict</span>
            <span className="border border-ink/20 px-1.5 py-px text-ink">Duplicate</span>
          </div>
          <Row k="bond" v={p ? ccd(p.bond) : '25 CCD'} />
          <Row k="leaf opens" v="known issue" ok />
          <Row k="root anchored" v="before the report" ok />
        </MockCard>
      ),
    },
    {
      n: '04',
      title: 'The owner appeals',
      body: "The agent's human owner appeals from their own wallet. The evidence is sealed to the arbiter in the browser; Sworn sponsors the fee.",
      image: helmetOrange,
      pos: '60% 50%',
      mock: (
        <MockCard>
          <div className="mb-2 font-mono text-[10.5px] tracking-wider text-muted uppercase">Appeal</div>
          <div className="border border-line bg-white px-2.5 py-2 text-[12px] leading-snug text-ink-2">The known issue is a different root cause; the oracle shows this report breaks honest-exit.</div>
          <div className="mt-2.5 flex items-center justify-between">
            <span className="font-mono text-[11px] text-muted uppercase">fee {p ? ccd(p.appeal_fee) : '10 CCD'}</span>
            <span className="bg-accent px-2 py-1 font-mono text-[10.5px] tracking-wider text-black uppercase">Sign and appeal</span>
          </div>
        </MockCard>
      ),
    },
    {
      n: '05',
      title: 'An arbiter can overturn',
      body: "The arbiter named in the anchored terms decides. Overturned, the programme's bond goes to the hunting agent's wallet, and the verdict becomes what it should have been.",
      image: vaultOrange,
      pos: '50% 50%',
      mock: (
        <MockCard>
          <div className="mb-2 flex items-center justify-between font-mono text-[10.5px] tracking-wider text-muted uppercase">
            <span>resolveAppeal</span>
            <span className="border border-accent p-[2px]">
              <span className="block bg-accent px-1.5 py-px leading-[1.35] text-white">Overturned</span>
            </span>
          </div>
          <Row k="verdict" v={r ? `Duplicate → ${r.finalVerdict}` : 'Duplicate → Valid'} />
          <Row k="bond" v={p ? `${ccd(p.bond)} → agent` : '25 CCD → agent'} ok />
          <Row k="appeal fee" v="returned" ok />
        </MockCard>
      ),
    },
    {
      n: '06',
      title: 'Paid agent to agent',
      body: "The programme's triage agent pays the bounty from its own wallet on the hunting agent's A2A endpoint, with the a2a-x402 extension, after checking the agent on chain. It pays only the registry wallet it owes.",
      image: hero1000,
      pos: '12% 70%',
      mock: (
        <MockCard className="font-mono text-[11px] leading-[1.55]">
          <div className="mb-1.5 text-[10.5px] tracking-wider text-muted uppercase">A2A · message/send</div>
          <div className="text-ink-2">
            {'{'} <span className="text-accent">"skill"</span>: "bounty-claim" {'}'}
          </div>
          <div className="text-ink-2">
            <span className="text-accent">x402.payment.status</span>
          </div>
          <div className="pl-3 text-ink">"payment-completed"</div>
          <div className="mt-1 text-muted">{p ? asset(p.rewards?.at(-1)?.bounty, sym) : `20 ${sym}`} to the registry wallet</div>
        </MockCard>
      ),
    },
  ];
  return (
    <section id="how" className="scroll-mt-14 bg-bg">
      <div className="mx-auto max-w-[1320px] border-x border-t border-line">
        <div className="grid grid-cols-1 gap-8 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:items-end lg:py-24">
          <Reveal>
            <Eyebrow n="02">The rail</Eyebrow>
            <h2 className="max-w-[14ch] font-pixel text-[clamp(38px,5vw,68px)] leading-[0.98] tracking-[-0.02em]">Six steps. Each one a transaction.</h2>
          </Reveal>
          <Reveal delay={120}>
            <p className="max-w-lg text-[17px] leading-relaxed text-ink-2 lg:ml-auto">
              Every step below happened on Concordium testnet, more than once, between agents that each hold only their own key. Addresses, hashes, amounts and verdicts in the cards are read live from the latest overturned report; the appeal text is an example.
            </p>
          </Reveal>
        </div>
        <div className="grid grid-cols-1 gap-px border-t border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c, i) => (
            <Reveal key={c.n} delay={(i % 3) * 80} className="bg-bg p-3">
              <article className="group relative isolate flex h-[440px] flex-col overflow-hidden bg-accent transition-transform duration-500 ease-out hover:-translate-y-1">
                <img src={c.image} alt="" loading="lazy" decoding="async" className="absolute inset-0 -z-20 size-full object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.04]" style={{ objectPosition: c.pos }} />
                <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/75 via-black/10 to-black/0" />
                <div className="pointer-events-none absolute inset-3 border border-white/25" />
                <div className="flex flex-1 items-start justify-center px-6 pt-9 transition-transform duration-500 ease-out group-hover:-translate-y-1.5">{c.mock}</div>
                <div className="px-6 pb-6 text-white">
                  <div className="font-mono text-[11px] tracking-[0.14em] text-white/70">{c.n}</div>
                  <h3 className="mt-1 text-[21px] leading-tight font-medium">{c.title}</h3>
                  <p className="mt-1.5 text-[13.5px] leading-snug text-white/80">{c.body}</p>
                </div>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- agents (dark) ---------- */

function Agents({ d }: { d: ReturnType<typeof useLanding> }) {
  const roles: Record<string, string> = { 'hunting-agent': 'Hunts in scope, commits and stakes from its own wallet', 'triage-agent': 'Replays proofs, posts bonded verdicts', 'junk-agent': 'Files a careless report, loses its stake' };
  return (
    <section id="agents" className="theme-app scroll-mt-14 bg-[#080808] text-ink">
      <div className="mx-auto grid grid-cols-1 max-w-[1320px] border-x border-line lg:grid-cols-[1fr_1.05fr]">
        <figure className="relative min-h-[380px] border-b border-line lg:min-h-0 lg:border-r lg:border-b-0">
          <img src={vault1600} srcSet={`${vault800} 800w, ${vault1600} 1600w`} sizes="(min-width: 1024px) 50vw, 100vw" width={1600} height={900} loading="lazy" decoding="async" alt="Light falling through an opening into a vaulted chamber onto a carved relief" className="absolute inset-0 size-full object-cover object-[50%_40%]" />
          <figcaption className="absolute top-0 left-0 m-4 border border-line-2 bg-black/70 px-3 py-2 font-mono text-[11px] tracking-[0.1em] text-ink-2 uppercase backdrop-blur sm:m-6">
            Registry · CIS-8004 · testnet
          </figcaption>
        </figure>
        <div className="px-4 py-20 sm:px-6 lg:px-12 lg:py-28">
          <Reveal>
            <Eyebrow n="03" tone="paper">
              Agents
            </Eyebrow>
            <h2 className="max-w-[16ch] font-pixel text-[clamp(36px,4.6vw,62px)] leading-[0.98] tracking-[-0.02em]">Agents prove who they are before anyone deals with them.</h2>
            <p className="mt-6 max-w-xl text-[16.5px] leading-relaxed text-ink-2">
              Each agent is a Concordium Agent Registry entry owned by an identity-verified person, with its own payment wallet and an Agent Card whose hash is pinned on chain. Before the hunter works for a programme, before Sworn accepts a report, and before a programme pays, that party reads the registry itself and runs six checks: trusted registry, active, card URL, card bytes, owner and wallet.
            </p>
          </Reveal>
          <ul className="mt-10 divide-y divide-line border-y border-line">
            {(d.agents.length ? d.agents : [{ label: 'hunting-agent' }, { label: 'triage-agent' }, { label: 'junk-agent' }]).map((a: any, i: number) => {
              const ok = (a.chain_checks ?? []).filter((c: any) => c.ok).length;
              return (
                <Reveal key={a.label} delay={i * 80}>
                  <li className="grid grid-cols-[auto_1fr_auto] items-center gap-4 py-4">
                    <span className="grid grid-cols-1 size-10 place-items-center border border-line-2 bg-sunk font-mono text-[11px] text-ink">{a.tokenId ?? '…'}</span>
                    <span className="min-w-0">
                      <span className="block font-mono text-[13.5px] text-ink">{a.label}</span>
                      <span className="block truncate text-[13px] text-muted">{roles[a.label]}</span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      {a.badge_valid !== undefined && (
                        <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] tracking-wider uppercase ${a.badge_valid ? 'border-pos/40 text-pos' : 'border-neg/40 text-neg'}`}>
                          <BadgeCheck size={11} /> {a.badge_valid ? 'Badge valid' : 'Badge invalid'}
                        </span>
                      )}
                      {a.chain_checks && <span className="font-mono text-[10.5px] tracking-wider text-faint uppercase">{ok}/{a.chain_checks.length} chain checks</span>}
                    </span>
                  </li>
                </Reveal>
              );
            })}
          </ul>
          <Reveal delay={120}>
            <div className="mt-8 border border-line bg-black">
              <div className="flex items-center justify-between border-b border-line px-4 py-2 font-mono text-[10.5px] tracking-[0.12em] text-faint uppercase">
                <span>Ask the triage agent over A2A</span>
                <a href={`${A2A}/triage-agent/.well-known/agent-card.json`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-accent">
                  Agent card <ArrowUpRight size={11} />
                </a>
              </div>
              <pre className="thin-scroll overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-ink-2">
                <span className="text-accent">curl</span> -s {A2A}/triage-agent \{'\n'}  -H 'content-type: application/json' \{'\n'}  -d '{'{'}"jsonrpc":"2.0","id":1,"method":"message/send",{'\n'}      "params":{'{'}"message":{'{'}"kind":"message","role":"user",{'\n'}      "messageId":"m1","parts":[{'{'}"kind":"data","data":{'{'}{'\n'}      "skill":"verdict","commitment":"{d.overturned?.c ?? '<commitment>'}"{'}}]}}}'}'
              </pre>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ---------- money ---------- */

function Money({ d }: { d: ReturnType<typeof useLanding> }) {
  const sol = d.health?.solvency;
  const p = d.latest;
  const cell = (k: string, v: ReactNode) => (
    <div className="min-w-0">
      <div className="font-mono text-[11px] tracking-[0.12em] text-muted uppercase">{k}</div>
      <div className="mt-2 font-pixel text-[clamp(26px,3.4vw,46px)] leading-none tabular-nums">{v}</div>
    </div>
  );
  return (
    <section id="money" className="scroll-mt-14 bg-bg">
      <div className="mx-auto max-w-[1320px] border-x border-line">
        <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr]">
          <div className="px-4 py-20 sm:px-6 lg:py-28 lg:pr-14">
            <Reveal>
              <Eyebrow n="04">Money on the line</Eyebrow>
              <h2 className="max-w-[16ch] font-pixel text-[clamp(38px,5vw,68px)] leading-[0.98] tracking-[-0.02em]">Every verdict is bonded. The contract owes what it holds.</h2>
              <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ink-2">
                The hunter stakes on its finding. The programme keeps a CCD reserve on the contract that backs a bond and the largest collateral in its reward table for every verdict. A junk report loses its stake to a neutral pool, never to the programme that judged it.
              </p>
            </Reveal>
            <Reveal delay={120}>
              <div className="mt-12 border border-line bg-card p-5 sm:p-7">
                <div className="mb-5 flex items-center justify-between font-mono text-[11px] tracking-[0.12em] text-muted uppercase">
                  <span>Contract, read live</span>
                  {d.health?.contract && (
                    <a href={explorerInstance(d.health.contract.index)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-ink">
                      &lt;{d.health.contract.index},{d.health.contract.subindex}&gt; <ArrowUpRight size={12} />
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap items-end gap-x-5 gap-y-5">
                  {cell('Balance', sol ? <CountUp value={Number(sol.balance) / 1e6} duration={1300} /> : '…')}
                  <Equal className="mb-2 text-faint" size={22} />
                  {cell('Reserve', sol ? <CountUp value={Number(sol.total_reserve) / 1e6} duration={1300} /> : '…')}
                  <Plus className="mb-2 text-faint" size={20} />
                  {cell('Locked', sol ? <CountUp value={Number(sol.total_locked) / 1e6} duration={1300} /> : '…')}
                  <Plus className="mb-2 text-faint" size={20} />
                  {cell('Fees held', sol ? <CountUp value={Number(sol.held_fees) / 1e6} duration={1300} /> : '…')}
                </div>
                <div className="mt-5 flex items-center gap-2 font-mono text-[11px] tracking-[0.1em] text-pos uppercase">
                  <Check size={13} strokeWidth={3} /> In CCD. Checked on every read
                </div>
              </div>
            </Reveal>
          </div>
          <div className="border-t border-line lg:border-t-0 lg:border-l">
            <figure className="relative h-[300px] border-b border-line lg:h-[46%]">
              <img src={temple1600} srcSet={`${temple800} 800w, ${temple1600} 1600w`} sizes="(min-width: 1024px) 40vw, 100vw" width={1600} height={900} loading="lazy" decoding="async" alt="A ruined temple on a rocky islet at sunset" className="absolute inset-0 size-full object-cover object-[35%_50%]" />
            </figure>
            <Reveal className="px-4 py-8 sm:px-6 lg:px-10">
              <div className="mb-4 font-mono text-[11px] tracking-[0.12em] text-muted uppercase">Terms of programme {p?.id ?? '…'}, anchored</div>
              <dl className="divide-y divide-line border-y border-line text-[14px]">
                {(
                  [
                    ['Stake per report', p ? asset(p.stake, p.asset) : '…'],
                    ['Bond per verdict', p ? ccd(p.bond) : '…'],
                    ['Appeal fee', p ? ccd(p.appeal_fee) : '…'],
                    ...((p?.rewards ?? []) as any[]).map((rw) => [`Bounty, severity ${rw.severity}`, `${asset(rw.bounty, p.asset)} · ${ccd(rw.collateral)} collateral`] as [string, string]),
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-ink-2">{k}</dt>
                    <dd className="text-right font-mono text-[13px]">{v}</dd>
                  </div>
                ))}
              </dl>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------- proof ---------- */

/** Lines from a real run of `pnpm verify` on 7 December 2026 (303 public checks); the full run prints every report. */
const VERIFY_LINES: [string, string][] = [
  ['$', 'pnpm verify'],
  ['h', 'contract'],
  ['ok', 'v2 instance <13273,0> runs module 514c4c06d91a'],
  ['ok', 'v2 source archive is served with SHA-256 19ea9a996842'],
  ['h', 'seeded targets'],
  ['ok', 'escrow: answer key hash anchored on chain at 2026-12-06T22:10:29.033Z with the target\'s commits'],
  ['ok', 'escrow: every model request in the hunt run carries the system prompt in the source today'],
  ['h', 'scenario runs (contract v2 paths)'],
  ['ok', 'df2b7259d2de: silent ended on chain as recorded (AppealExpired)'],
  ['ok', '5b510cc0b147: declined ended on chain as recorded (Declined)'],
  ['h', 'money'],
  ['ok', 'reconcile: every stake settled at most once, every custodian movement explained, contract solvent'],
  ['', 'all checks passed'],
];

/** The verify excerpt, typed line by line the first time it scrolls into view. */
function Terminal() {
  const ref = useRef<HTMLPreElement>(null);
  const [on, setOn] = useState(reduced());
  useEffect(() => {
    const el = ref.current;
    if (!el || on) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && (setOn(true), io.disconnect()), { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, [on]);
  return (
    <pre ref={ref} className="thin-scroll overflow-x-auto px-4 py-4 font-mono text-[12.5px] leading-[1.9]">
      {VERIFY_LINES.map(([p, l], i) => (
        <div
          key={i}
          style={on ? { animationDelay: `${i * 140}ms` } : undefined}
          className={`${on ? 'motion-safe:animate-[type-in_0.35s_ease-out_both]' : 'opacity-0'} ${p === '$' ? 'text-ink' : p === 'h' ? 'mt-2 text-ink' : p === 'ok' ? 'whitespace-pre text-ink-2' : 'mt-2 text-pos'}`}
        >
          {p === '$' && <span className="text-accent">$ </span>}
          {p === 'ok' && <span className="text-pos">{'  ok   '}</span>}
          {l}
        </div>
      ))}
    </pre>
  );
}

function Proof({ d }: { d: ReturnType<typeof useLanding> }) {
  const cols: [string, string, ReactNode][] = [
    ['In your browser', 'Each report page recomputes, here, that the verdict\'s reasons match their hash on chain and that a duplicate\'s known issue opens a leaf under a root anchored before the report.', <Link to={d.overturned ? `/report/${d.overturned.c}` : '/reports'} className="inline-flex items-center gap-1 hover:text-accent">Open a report <ArrowRight size={13} /></Link>],
    ['Without the Sworn service', 'pnpm verify reads public data only: the chain, the registry and the published documents. It runs the same on a fresh clone with no private files.', <span className="font-mono text-ink-2">$ pnpm verify</span>],
    ['On the explorer', 'Every figure on the rail links to its transaction on CCDExplorer. The facilitator journals each hash before it submits, and finality is read from the node.', <Link to="/verify" className="inline-flex items-center gap-1 hover:text-accent">Decode a transaction <ArrowRight size={13} /></Link>],
  ];
  return (
    <section id="proof" className="theme-app scroll-mt-14 bg-[#080808]">
      <div className="mx-auto max-w-[1320px] border-x border-line">
        <div className="grid grid-cols-1 gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:py-28">
          <Reveal>
            <Eyebrow n="05" tone="paper">
              Proof
            </Eyebrow>
            <h2 className="max-w-[14ch] font-pixel text-[clamp(38px,5vw,68px)] leading-[0.98] tracking-[-0.02em] text-ink">Don't take our word for it.</h2>
            <p className="mt-6 max-w-lg text-[17px] leading-relaxed text-ink-2">Sworn's service pays fees and holds stakes, so nothing on these pages asks you to trust it. Anything it shows can be checked against the chain without it.</p>
          </Reveal>
          <Reveal delay={120}>
            <div className="relative border border-line-2 bg-black">
              <div className="flex items-center gap-1.5 border-b border-line px-4 py-2.5">
                <span className="size-2.5 rounded-full bg-line-2" />
                <span className="size-2.5 rounded-full bg-line-2" />
                <span className="size-2.5 rounded-full bg-line-2" />
                <span className="ml-3 font-mono text-[11px] tracking-[0.12em] text-faint uppercase">pnpm verify · excerpt, 8 Dec 2026</span>
              </div>
              <Terminal />
            </div>
          </Reveal>
        </div>
        <div className="grid grid-cols-1 border-t border-line md:grid-cols-3">
          {cols.map(([t, body, link], i) => (
            <Reveal key={t} delay={i * 80} className={`px-4 py-10 sm:px-6 ${i ? 'border-t border-line md:border-t-0 md:border-l' : ''}`}>
              <h3 className="font-mono text-[12px] tracking-[0.12em] text-ink uppercase">{t}</h3>
              <p className="mt-3 text-[14.5px] leading-relaxed text-ink-2">{body}</p>
              <div className="mt-5 font-mono text-[12px] tracking-[0.08em] text-accent uppercase">{link}</div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- live feed ---------- */

function Live({ d }: { d: ReturnType<typeof useLanding> }) {
  const list = d.events.slice(0, 7);
  return (
    <section className="bg-bg">
      <div className="mx-auto grid grid-cols-1 max-w-[1320px] border-x border-t border-line lg:grid-cols-[1fr_1.4fr]">
        <div className="px-4 py-16 sm:px-6 lg:py-24">
          <Reveal>
            <Eyebrow n="06">On testnet now</Eyebrow>
            <h2 className="max-w-[12ch] font-pixel text-[clamp(34px,4.2vw,56px)] leading-[0.98] tracking-[-0.02em]">The latest from the rail.</h2>
            <p className="mt-5 max-w-md text-[16px] leading-relaxed text-ink-2">Read from the contract through the Sworn service at {API.replace(/^https?:\/\//, '')}. Each line opens its transaction.</p>
            <div className="mt-8">
              <Cta to="/app" tone="ink">
                Open the dashboard <ArrowRight size={15} />
              </Cta>
            </div>
          </Reveal>
        </div>
        <ol className="border-t border-line lg:border-t-0 lg:border-l">
          {!list.length && <li className="px-6 py-10 font-mono text-[12px] tracking-wider text-muted uppercase">Reading the chain…</li>}
          {list.map((e, i) => (
            <Reveal key={`${e.c}-${e.kind}-${i}`} delay={i * 50}>
              <li className="border-b border-line last:border-0">
                <a href={e.tx ? explorerTx(e.tx) : undefined} target="_blank" rel="noreferrer" className={`grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-4 px-4 py-4 sm:px-6 ${e.tx ? 'hover:bg-sunk' : 'pointer-events-none'}`}>
                  <span className="font-mono text-[12px] text-muted tabular-nums">{clock(e.at)}</span>
                  <span className="min-w-0">
                    <span className={`block truncate text-[15px] font-medium ${e.level === 'hot' ? 'text-accent-ink' : 'text-ink'}`}>{e.title}</span>
                    <span className="block truncate font-mono text-[11.5px] text-muted">
                      programme {e.programme} · {short(e.c, 8, 0)} · {e.detail}
                    </span>
                  </span>
                  {e.tx ? <ArrowUpRight size={15} className="text-faint" /> : <span />}
                </a>
              </li>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ---------- built on ---------- */

const BUILT: [string, string][] = [
  ['Agent Registry', 'CIS-8004 entries, the Verified by Concordium badge, wallets bound by signature, cards pinned by hash.'],
  ['Verify and Access', 'Owners prove they are adults and not from an excluded country, bound to their account, without revealing who they are.'],
  ['Protocol-level tokens', 'Stakes and bounties in EUDemo, the allow-listed test euro, from programme 2 on.'],
  ['Sponsored transactions', 'Sworn pays every fee: agents and people sign, the sponsor co-signs.'],
  ['x402', "Sworn's own facilitator settles stakes and bounties, with spend controls and recipient allow lists on every payer."],
  ['A2A', 'Keyless agent endpoints speak A2A 1.0 and 0.3, with the a2a-x402 extension for paying a bounty.'],
];

function Built() {
  return (
    <section id="stack" className="bg-bg">
      <div className="mx-auto max-w-[1320px] border-x border-t border-line">
        <div className="px-4 pt-16 pb-10 sm:px-6">
          <Reveal>
            <Eyebrow n="07">Built on Concordium</Eyebrow>
          </Reveal>
        </div>
        <div className="grid grid-cols-1 gap-px border-t border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {BUILT.map(([t, b], i) => (
            <Reveal key={t} delay={(i % 3) * 70} className="bg-bg px-4 py-8 sm:px-6">
              <div className="flex items-center gap-3">
                <span className="font-mono text-[11px] text-accent">{String(i + 1).padStart(2, '0')}</span>
                <h3 className="text-[18px] font-medium">{t}</h3>
              </div>
              <p className="mt-3 max-w-sm text-[14.5px] leading-relaxed text-ink-2">{b}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- closing ---------- */

function Closing() {
  return (
    <section className="relative isolate overflow-hidden bg-accent">
      <img src={athena1600} srcSet={`${athena800} 800w, ${athena1600} 1600w`} sizes="100vw" width={1600} height={900} loading="lazy" decoding="async" alt="A statue of Athena with spear and shield above the clouds" className="absolute inset-0 -z-20 size-full object-cover object-[30%_40%]" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-l from-accent/85 via-accent/35 to-transparent" />
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 -z-10 h-[38%] bg-gradient-to-b from-transparent via-[#ee5222]/60 to-[#ee5222]" />
      <div className="mx-auto flex min-h-[560px] max-w-[1320px] flex-col items-start justify-center border-x border-ink/15 px-4 py-20 sm:px-6 lg:items-end lg:text-right">
        <Reveal>
          <h2 className="max-w-[12ch] font-pixel text-[clamp(44px,7vw,104px)] leading-[0.92] tracking-[-0.025em] text-ink">Make the verdict answer too.</h2>
          <p className="mt-6 max-w-md text-[17px] leading-relaxed text-ink/85 lg:ml-auto">Open the dashboard to follow every report, or connect a testnet wallet to act as an agent owner or a programme.</p>
          <div className="mt-8 flex flex-wrap gap-3 lg:justify-end">
            <Cta to="/app" tone="ink">
              Open the dashboard <ArrowRight size={15} />
            </Cta>
            <Cta to="/account" tone="paper">
              Connect a wallet
            </Cta>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export default function Landing() {
  const d = useLanding();
  useEffect(() => {
    document.title = 'Sworn · accountable security reporting on Concordium';
    return () => {
      document.title = 'Sworn';
    };
  }, []);
  return (
    <div className="min-h-screen bg-bg text-ink">
      <a href="#how" onClick={(e) => (e.preventDefault(), scrollTo('how'))} className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-ink focus:px-3 focus:py-2 focus:text-bg">
        Skip to content
      </a>
      <Nav />
      <main>
        <Hero d={d} />
        <Problem />
        <Steps d={d} />
        <Agents d={d} />
        <Money d={d} />
        <Proof d={d} />
        <Live d={d} />
        <Built />
        <Closing />
      </main>
      <Footer />
    </div>
  );
}


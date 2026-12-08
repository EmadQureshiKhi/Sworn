/**
 * The dashboard's reading of the API: each report's stage on the rail, the events it produced (each one a
 * transaction or a recorded time), and what needs someone's attention. Pure functions over /reports, /programmes
 * and /journal, so every number on the dashboard comes from the same place.
 */
import { asset, ccd, opt, tag } from './api';

export type Stage = 'commit' | 'staked' | 'judged' | 'appealed' | 'final';
export const STAGES: Stage[] = ['commit', 'staked', 'judged', 'appealed', 'final'];
export const STAGE_LABEL: Record<Stage, string> = { commit: 'Committed', staked: 'In triage', judged: 'Appeal window', appealed: 'With arbiter', final: 'Settled' };
const STATUS_STAGE: Record<string, Stage> = { Committed: 'commit', Staked: 'staked', Judged: 'judged', Appealed: 'appealed', Final: 'final' };

export type Level = 'hot' | 'warn' | 'info' | 'ok';
export type EventKind = 'commit' | 'stake' | 'deliver' | 'verdict' | 'appeal' | 'overturn' | 'upheld' | 'expired' | 'refund' | 'forfeit' | 'bounty';
export interface RailEvent {
  at: number;
  kind: EventKind;
  c: string;
  programme: number;
  tx?: string;
  title: string;
  detail: string;
  level: Level;
}

export interface RailReport {
  c: string;
  programme: number;
  agent: number;
  stage: Stage;
  verdict?: string;
  severity?: number;
  finalVerdict?: string;
  overturned: boolean;
  forfeited: boolean;
  bounty?: { amount: string; paid: boolean; collateral: boolean; lapsed?: boolean };
  appealDue?: number;
  resolutionDue?: number;
  committedAt: number;
  finalizedAt?: number;
  record: any;
}

const ms = (t: unknown) => (t === undefined || t === null ? undefined : new Date(String(t)).getTime());

export function verdictLabel(v: any): string {
  const t = tag(v);
  if (!t) return '';
  if (t === 'Valid') return `Valid · S${v.Valid?.severity ?? '?'}`;
  if (t === 'HonestMistake') return 'Honest mistake';
  return t;
}

export function readReport(rec: any): RailReport | undefined {
  const o = rec?.onchain;
  if (!o) return undefined;
  const v = opt<any>(o.verdict);
  const ap = opt<any>(o.appeal);
  const out = opt<any>(o.outcome);
  const b = out && opt<any>(out.bounty);
  const finalV = out ? opt<any>(out.verdict) : undefined;
  return {
    c: rec.commitment,
    programme: Number(rec.programme ?? o.programme),
    agent: Number(rec.agent_token ?? o.agent_token),
    stage: STATUS_STAGE[tag(o.status)] ?? 'commit',
    verdict: v ? verdictLabel(v.verdict) : undefined,
    severity: v?.verdict?.Valid ? Number(v.verdict.Valid.severity) : undefined,
    // A report can end with no verdict at all: declined (its agent changed) or left unjudged past the triage window.
    finalVerdict: finalV ? verdictLabel(finalV) : v ? verdictLabel(v.verdict) : tag(out?.reason) === 'Declined' ? 'Declined' : tag(out?.reason) === 'TriageExpired' ? 'No verdict in time' : undefined,
    overturned: tag(out?.reason) === 'AppealOverturned',
    forfeited: tag(out?.stake) === 'Forfeit',
    bounty: b ? { amount: String(b.amount), paid: !!opt(b.settled_tx), collateral: !!b.collateral_paid, lapsed: !!b.lapsed } : undefined,
    appealDue: ms(v?.appeal_due),
    resolutionDue: ms(ap?.resolution_due),
    committedAt: ms(o.committed_at) ?? ms(rec.submitted_at) ?? 0,
    finalizedAt: ms(out?.finalized_at),
    record: rec,
  };
}

/** Every event a report produced, oldest first. Bounty times come from the facilitator journal. */
export function eventsOf(r: RailReport, programme: any | undefined, journal: any[] = []): RailEvent[] {
  const rec = r.record;
  const o = rec.onchain;
  const sym = programme?.asset ?? 'CCD';
  const base = { c: r.c, programme: r.programme };
  const out: RailEvent[] = [];
  const push = (e: Omit<RailEvent, 'c' | 'programme' | 'at'> & { at: number | undefined }) => {
    if (e.at && Number.isFinite(e.at)) out.push({ ...base, ...e, at: e.at });
  };
  push({ at: r.committedAt, kind: 'commit', tx: rec.commit_tx, title: 'Commit', detail: `agent ${r.agent} · programme ${r.programme}`, level: 'info' });
  if (opt(o.stake_tx) || rec.stake)
    push({ at: ms(rec.stake?.at) ?? r.committedAt, kind: 'stake', tx: opt<string>(o.stake_tx) ?? rec.stake?.tx, title: 'Stake', detail: `${programme ? asset(programme.stake, sym) : 'stake'} over x402, fee sponsored`, level: 'info' });
  const d = opt<any>(o.delivery);
  if (d) push({ at: ms(d.acked_at), kind: 'deliver', title: 'Delivered', detail: 'sealed report acknowledged by triage', level: 'info' });
  const v = opt<any>(o.verdict);
  if (v)
    push({
      at: ms(v.posted_at),
      kind: 'verdict',
      tx: rec.reasons_tx,
      title: `Verdict · ${verdictLabel(v.verdict)}`,
      detail: `bond ${ccd(v.bond)} locked`,
      level: tag(v.verdict) === 'Junk' ? 'warn' : 'info',
    });
  const ap = opt<any>(o.appeal);
  if (ap) push({ at: ms(ap.filed_at), kind: 'appeal', tx: rec.evidence_tx, title: 'Appeal', detail: `fee ${ccd(ap.fee)}, evidence sealed to the arbiter`, level: 'warn' });
  const fin = opt<any>(o.outcome);
  if (fin) {
    const reason = tag(fin.reason);
    if (reason === 'AppealOverturned') push({ at: r.finalizedAt, kind: 'overturn', tx: rec.resolution_tx, title: 'Overturned', detail: `bond ${ccd(v?.bond)} paid to the agent wallet`, level: 'hot' });
    else if (reason === 'AppealUpheld') push({ at: r.finalizedAt, kind: 'upheld', tx: rec.resolution_tx, title: 'Upheld', detail: 'arbiter kept the verdict', level: 'info' });
    else if (reason === 'AppealExpired') push({ at: r.finalizedAt, kind: 'expired', title: 'Arbiter silent', detail: o.finding_key ? `bond ${ccd(v?.bond)} paid to the agent wallet` : 'arbiter did not decide in time', level: o.finding_key ? 'hot' : 'warn' });
    else if (reason === 'TriageExpired') push({ at: r.finalizedAt, kind: 'expired', title: 'No verdict in time', detail: BigInt(o.bond_locked ?? 0) > 0n ? `programme read it; bond ${ccd(o.bond_locked)} paid to the agent` : 'stake refunded, missed triage counted', level: 'warn' });
    else if (reason === 'Declined') push({ at: r.finalizedAt, kind: 'expired', title: 'Declined', detail: 'agent changed in the registry after committing; stake refunded', level: 'info' });
    const settledTx = opt<string>(fin.stake_settled_tx);
    if (tag(fin.stake) === 'Forfeit') push({ at: (r.finalizedAt ?? 0) + 1, kind: 'forfeit', tx: settledTx, title: 'Forfeit', detail: `stake to the neutral pool`, level: 'hot' });
    else push({ at: (r.finalizedAt ?? 0) + 1, kind: 'refund', tx: settledTx, title: 'Settled', detail: 'stake refunded to the agent', level: 'ok' });
    const b = opt<any>(fin.bounty);
    const paid = b && opt<string>(b.settled_tx);
    if (paid) {
      const j = journal.find((p) => p.kind === 'bounty' && p.ref === r.c);
      push({ at: ms(j?.at) ?? (r.finalizedAt ?? 0) + 2, kind: 'bounty', tx: paid, title: 'Bounty paid', detail: `${asset(b.amount, sym)} to the agent over A2A`, level: 'ok' });
    } else if (b?.lapsed) push({ at: (r.finalizedAt ?? 0) + 2, kind: 'expired', title: 'Bounty lapsed', detail: 'no eligibility proof by the deadline; collateral back to the reserve', level: 'info' });
  }
  return out;
}

export interface Alert {
  c: string;
  programme: number;
  title: string;
  detail: string;
  due?: number;
  level: Level;
}

/** What is open and waiting on someone, soonest deadline first. */
export function alertsOf(reports: RailReport[], now = Date.now()): Alert[] {
  const out: Alert[] = [];
  for (const r of reports) {
    if (r.stage === 'judged' && r.appealDue && r.appealDue > now) out.push({ c: r.c, programme: r.programme, title: 'Appeal window open', detail: `${r.verdict ?? 'verdict'} · the owner may appeal`, due: r.appealDue, level: 'warn' });
    if (r.stage === 'appealed') out.push({ c: r.c, programme: r.programme, title: 'With the arbiter', detail: 'decision due', due: r.resolutionDue, level: 'hot' });
    if (r.stage === 'staked') out.push({ c: r.c, programme: r.programme, title: 'Awaiting a verdict', detail: 'triage has not posted yet', level: 'info' });
    if (r.bounty && !r.bounty.paid && !r.bounty.collateral && !r.bounty.lapsed) out.push({ c: r.c, programme: r.programme, title: 'Bounty owed', detail: 'collateral stays locked until paid', level: 'hot' });
  }
  return out.sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));
}

/** Counts of events in equal buckets between two times, for the activity sparkline. */
export function buckets(events: RailEvent[], from: number, to: number, n: number): number[] {
  const out = new Array(n).fill(0);
  const span = Math.max(1, to - from);
  for (const e of events) {
    if (e.at < from || e.at > to) continue;
    out[Math.min(n - 1, Math.floor(((e.at - from) / span) * n))]++;
  }
  return out;
}

export const short = (h: string | undefined, a = 6, b = 4) => (!h ? '' : h.length <= a + b + 1 ? h : b > 0 ? `${h.slice(0, a)}…${h.slice(-b)}` : h.slice(0, a));

export function clock(t: number | undefined, withDate = false) {
  if (!t) return '';
  const d = new Date(t);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return withDate ? `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })} ${time}` : time;
}

export function span(msDur: number | undefined) {
  if (msDur === undefined || !Number.isFinite(msDur)) return '';
  const s = Math.max(0, Math.round(msDur / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Schema durations arrive as "0d 1h 0m 0s 0ms". */
export function durationMs(d: string | undefined) {
  if (!d) return undefined;
  const m = String(d).match(/(\d+)d (\d+)h (\d+)m (\d+)s (\d+)ms/);
  if (!m) return undefined;
  const [, dd = 0, hh = 0, mi = 0, se = 0, ml = 0] = m.map(Number);
  return (((dd * 24 + hh) * 60 + mi) * 60 + se) * 1000 + ml;
}

/** One line on how a settled report ended. */
export function outcomeLine(r: any, p?: any) {
  const o = opt<any>(r?.outcome);
  if (!o) return null;
  const b = opt<any>(o.bounty);
  const parts = [tag(o.stake) === 'Refund' ? 'stake refunded' : 'stake forfeited to the pool'];
  if (b) parts.push(opt(b.settled_tx) ? `bounty paid (${p ? asset(b.amount, p.asset) : b.amount})` : b.collateral_paid ? 'paid from collateral' : b.lapsed ? 'bounty lapsed' : 'bounty owed');
  if (tag(o.reason) === 'AppealOverturned') parts.unshift('overturned on appeal');
  if (tag(o.reason) === 'Declined') parts.unshift('declined');
  return parts.join(' · ');
}

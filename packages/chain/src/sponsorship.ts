/**
 * What a sponsored transaction is, for the two sides that must agree on it, and how the sponsor meters it.
 * Kept free of keys and network access so the rules can be tested on their own.
 */
import { createHash } from 'node:crypto';
import { Transaction } from '@concordium/web-sdk';

/** The header and payload of a transaction as JSON, without signatures: what the sender built and the sponsor co-signs. */
export function txShape(tx: unknown): string {
  const { header, payload } = Transaction.toJSON(tx as any) as any;
  return JSON.stringify({ header, payload }, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
}

/**
 * The message a sender signs with its account keys to ask Sworn to sponsor a transaction. Anyone can post a
 * transaction naming any sender, so the sponsor acts only for the sender who signed this.
 */
export function sponsorRequestMessage(tx: unknown): string {
  return `Sworn sponsorship request v1\n${createHash('sha256').update(txShape(tx)).digest('hex')}`;
}

/**
 * Sponsorship allowance charged once per (sender, nonce). Only one transaction per nonce can ever land, so
 * asking again for the same nonce (a retry, or anyone else posting the same sender's call) costs nothing more;
 * the caller also requires the nonce to be the sender's next one on chain.
 */
export class NonceAllowance {
  private readonly charged = new Map<string, number[]>();
  private readonly seen = new Map<string, number>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** True if the sender may be sponsored for this nonce; charges the allowance only the first time a nonce is seen. */
  charge(sender: string, nonce: bigint | number, now = Date.now()): boolean {
    const key = `${sender}:${nonce}`;
    const at = this.seen.get(key);
    if (at !== undefined && now - at < this.windowMs) return true;
    const times = (this.charged.get(sender) ?? []).filter((t) => now - t < this.windowMs);
    if (times.length >= this.max) return false;
    times.push(now);
    this.charged.set(sender, times);
    this.seen.set(key, now);
    return true;
  }

  /** True if the sender could still be charged for this nonce, without charging. */
  room(sender: string, nonce: bigint | number, now = Date.now()): boolean {
    const at = this.seen.get(`${sender}:${nonce}`);
    if (at !== undefined && now - at < this.windowMs) return true;
    return (this.charged.get(sender) ?? []).filter((t) => now - t < this.windowMs).length < this.max;
  }
}

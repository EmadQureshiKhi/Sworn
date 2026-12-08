/**
 * Report records the Sworn service keeps off chain (the chain holds the authoritative state):
 * the sealed bundle, the delivery receipt, the triage reasons, appeal evidence sealed to the arbiter,
 * and the arbiter's reasons. Only hashes go on chain; the documents are public here but sealed where
 * they reveal a finding.
 */
import { Collection } from './store.js';

export interface ReportRecord {
  commitment: string;
  programme: number;
  agent_token: number;
  agent_wallet: string;
  agent_owner: string;
  /** Sealed (encrypted) report bundle and salt, to the programme's key. */
  sealed: unknown;
  sealed_hash: string;
  /** Where the hunter's agent serves its bounty claim (HTTP 402). */
  claims_url?: string;
  commit_tx?: string;
  reasons_tx?: string;
  evidence_tx?: string;
  resolution_tx?: string;
  submitted_at: string;
  receipt?: unknown;
  stake?: { tx: string; recorded_tx: string; at: string };
  stake_settlement?: { tx: string; marked_tx: string; leg: string };
  bounty_settlement?: { tx: string; marked_tx: string; by: string };
  reasons?: unknown;
  evidence?: unknown;
  resolution?: unknown;
  keeper?: Record<string, string>;
  state: 'awaiting_stake' | 'staked' | 'rejected';
  error?: string;
}

export const reports = new Collection<ReportRecord>('reports');

export interface Challenge {
  nonce: string;
  programme: number;
  agent_token: number;
  message: string;
  expires_at: number;
  used: boolean;
}

export const challenges = new Collection<Challenge>('challenges');

export const challengeMessage = (programme: number, agentToken: number, nonce: string, expires: number) =>
  `sworn/v1/challenge|programme=${programme}|agent=${agentToken}|nonce=${nonce}|expires=${expires}`;

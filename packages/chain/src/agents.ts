/**
 * Check another agent before dealing with it, from finalized chain reads, not a hosted verdict. These are the
 * checks Concordium's badge reference lists, plus the payment wallet, which the badge check does not cover:
 *   1. trusted registry: the card's badge names the CIS-8004 contract this code trusts, and the token resolves there
 *   2. active: the registry entry is Active, not revoked
 *   3. same URL: the card was fetched from the agent_uri on chain
 *   4. same bytes: SHA-256 of the served card equals the metadata hash on chain
 *   5. same owner: the owner in the card's badge is the owner on chain
 *   6. same wallet (when a payment is involved): the wallet about to be paid or trusted is the registry's agent wallet
 * Any failed check refuses the counterparty.
 */
import { createHash } from 'node:crypto';
import { ContractAddress, Parameter, ReceiveName } from '@concordium/web-sdk';
import { grpc } from './client.js';
import { agentTokenId, decodeAgentOf, toArrayBuffer, Writer, type AgentInfo } from './codec.js';
import { TESTNET } from './network.js';

export const BADGE_EXTENSION = 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1';
const caip10 = (account: string) => `${TESTNET.caip2}:${account}`;
const registryCaip10 = `${TESTNET.caip2}:${TESTNET.registry.cis8004.index}.${TESTNET.registry.cis8004.subindex}`;

/** The registry entry for `tokenId`, read from the node (not from an indexer or a hosted service). */
export async function agentOnChain(tokenId: number | bigint): Promise<AgentInfo | undefined> {
  const res: any = await grpc().invokeContract({
    contract: ContractAddress.create(TESTNET.registry.cis8004.index, TESTNET.registry.cis8004.subindex),
    method: ReceiveName.fromString('CIS-8004.agentOf'),
    parameter: Parameter.fromBuffer(toArrayBuffer(new Writer().tokenId(agentTokenId(tokenId)).done())),
  });
  if (res.tag !== 'success') throw new Error(`registry agentOf(${tokenId}) failed`);
  return decodeAgentOf(Buffer.from(res.returnValue.buffer ?? res.returnValue));
}

export interface AgentCheck {
  name: 'trusted registry' | 'active' | 'same URL' | 'same bytes' | 'same owner' | 'same wallet';
  ok: boolean;
  detail: string;
}

export interface VerifiedAgent {
  ok: boolean;
  tokenId: number;
  checks: AgentCheck[];
  onchain?: AgentInfo;
  card?: any;
  cardBytes?: Buffer;
}

/** The badge extension of an A2A card, or the legacy top-level `concordium` block. */
export function badgeOf(card: any): any {
  return card?.capabilities?.extensions?.find((e: any) => e?.uri === BADGE_EXTENSION)?.params ?? card?.concordium;
}

/**
 * Run the checks on agent `tokenId`. `cardUrl` is where the caller got the card (defaults to the on-chain URI);
 * `cardBytes` lets a caller that already holds the served bytes check exactly those. `wallet` is the account the
 * caller is about to pay or trust as this agent's wallet.
 */
export async function verifyAgent(tokenId: number, opts: { cardUrl?: string; cardBytes?: Buffer; wallet?: string } = {}): Promise<VerifiedAgent> {
  const checks: AgentCheck[] = [];
  const add = (name: AgentCheck['name'], ok: boolean, detail: string) => checks.push({ name, ok, detail });
  const onchain = await agentOnChain(tokenId);
  if (!onchain) {
    add('trusted registry', false, `token ${tokenId} is not in the trusted registry ${registryCaip10}`);
    return { ok: false, tokenId, checks };
  }
  const url = opts.cardUrl ?? onchain.agentUri;
  let bytes = opts.cardBytes;
  if (!bytes && url) {
    const res = await fetch(url, { cache: 'no-store' } as RequestInit);
    if (res.ok) bytes = Buffer.from(await res.arrayBuffer());
  }
  let card: any;
  try {
    card = bytes ? JSON.parse(bytes.toString('utf8')) : undefined;
  } catch {
    card = undefined;
  }
  const badge = badgeOf(card);
  const cis8004 = badge?.contracts?.cis8004;
  add('trusted registry', cis8004 === registryCaip10, cis8004 === registryCaip10 ? `token ${tokenId} in ${registryCaip10}` : `the card names registry ${cis8004 ?? '(none)'}, not ${registryCaip10}`);
  add('active', onchain.status === 'Active', `status ${onchain.status}`);
  add('same URL', !!url && url === onchain.agentUri, url === onchain.agentUri ? `card served at the on-chain URI ${url}` : `card from ${url ?? '(none)'}, on chain ${onchain.agentUri ?? '(none)'}`);
  const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : undefined;
  add('same bytes', !!hash && hash === onchain.metadataHash, hash === onchain.metadataHash ? `SHA-256 ${hash}` : `served ${hash ?? '(nothing)'}, on chain ${onchain.metadataHash ?? '(none)'}`);
  const owner = badge?.owner?.account;
  add('same owner', owner === caip10(onchain.owner), owner === caip10(onchain.owner) ? `owner ${onchain.owner}` : `the card says ${owner ?? '(none)'}, on chain ${onchain.owner}`);
  if (opts.wallet !== undefined) add('same wallet', opts.wallet === onchain.agentWallet, opts.wallet === onchain.agentWallet ? `wallet ${opts.wallet}` : `expected ${opts.wallet}, the registry binds ${onchain.agentWallet ?? '(none)'}`);
  return { ok: checks.every((c) => c.ok), tokenId, checks, onchain, card, cardBytes: bytes };
}

/** Throw unless every check passed; the message lists the failed ones. */
export async function requireAgent(tokenId: number, opts: Parameters<typeof verifyAgent>[1] = {}): Promise<VerifiedAgent> {
  const v = await verifyAgent(tokenId, opts);
  if (!v.ok) throw new Error(`agent ${tokenId} refused: ${v.checks.filter((c) => !c.ok).map((c) => `${c.name} (${c.detail})`).join('; ')}`);
  return v;
}
